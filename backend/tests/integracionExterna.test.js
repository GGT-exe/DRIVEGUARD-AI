// US-35 — API para sistemas externos: clave por cliente, solo su flota, límite de uso y webhooks.
const test = require('node:test');
const assert = require('node:assert/strict');
const { crearFakePrisma } = require('./fakePrisma');
const { levantar, crearApp, tokenDe, pedir } = require('./helpers');
const { verificarToken } = require('../src/middlewareAuth');
const { verificarRol } = require('../src/middlewareRol');
const {
  crearRutasIntegracion, crearLimitador, notificarWebhooks, firmar, nivelDeRiesgo, urlWebhookValida,
} = require('../src/integracionExterna');
const { evaluarRecorrido } = require('../src/notificaciones');

const F1 = 'f1111111-1111-4111-8111-111111111111';
const F2 = 'f2222222-2222-4222-8222-222222222222';
const C1 = 'c1111111-1111-4111-8111-111111111111';
const C2 = 'c2222222-2222-4222-8222-222222222222';
const R1 = 'a1111111-1111-4111-8111-111111111111';
const R2 = 'a2222222-2222-4222-8222-222222222222';

function sembrar() {
  const prisma = crearFakePrisma();
  const t = prisma.tablas;
  t.flotas.push({ id: F1, nombre: 'Norte' }, { id: F2, nombre: 'Sur' });
  t.conductores.push({ id: C1, nombre: 'Ana', flota_id: F1 }, { id: C2, nombre: 'Beto', flota_id: F2 });
  t.recorridos.push(
    { id: R1, conductor_id: C1, fecha_inicio: new Date('2026-11-20T10:00:00Z') },
    { id: R2, conductor_id: C2, fecha_inicio: new Date('2026-11-21T10:00:00Z') },
  );
  t.incidentes.push(
    { id: 'i1', recorrido_id: R1, tipo: 'frenada_brusca', nivel_riesgo: 'alto', fecha: new Date('2026-11-20T10:05:00Z') },
    { id: 'i2', recorrido_id: R1, tipo: 'exceso_velocidad', nivel_riesgo: 'medio', fecha: new Date('2026-11-25T10:05:00Z') },
    { id: 'i3', recorrido_id: R2, tipo: 'frenada_brusca', nivel_riesgo: 'alto', fecha: new Date('2026-11-21T10:05:00Z') },
  );
  t.clasificaciones_ia.push({ recorrido_id: R1, nivel_seguridad: 40, fecha: new Date() });
  return prisma;
}

async function conServidor(prisma, fn, limitador = crearLimitador()) {
  const { url, cerrar } = await levantar(crearApp(crearRutasIntegracion({ prisma, verificarToken, verificarRol, limitador })));
  try {
    await fn(url);
  } finally {
    await cerrar();
  }
}

async function crearCliente(url, cuerpo) {
  return pedir(url, '/integraciones/clientes', { metodo: 'POST', token: tokenDe('administrador'), cuerpo });
}

test('solo el administrador crea clientes; la clave se muestra una vez y no se guarda en claro', async () => {
  const prisma = sembrar();
  await conServidor(prisma, async (url) => {
    assert.equal((await pedir(url, '/integraciones/clientes', { metodo: 'POST', token: tokenDe('gerente'), cuerpo: { nombre: 'ERP', flota_id: F1 } })).status, 403);
    assert.equal((await crearCliente(url, { nombre: 'ERP' })).status, 400);
    assert.equal((await crearCliente(url, { nombre: 'ERP', flota_id: 'f9999999-9999-4999-8999-999999999999' })).status, 404);
    assert.equal((await crearCliente(url, { nombre: 'ERP', flota_id: F1, webhook_url: 'no-es-url' })).status, 400);

    const r = await crearCliente(url, { nombre: 'ERP', flota_id: F1, webhook_url: 'https://erp.ejemplo.test/hook' });
    assert.equal(r.status, 201);
    assert.match(r.json.clave, /^dg_/);
    assert.ok(r.json.webhook_secreto);
    const guardado = prisma.tablas.clientes_api[0];
    assert.notEqual(guardado.clave_hash, r.json.clave);
    assert.ok(!JSON.stringify(guardado).includes(r.json.clave));

    const lista = await pedir(url, '/integraciones/clientes', { token: tokenDe('administrador') });
    assert.equal(lista.json.length, 1);
    assert.equal(lista.json[0].clave, undefined);
    assert.equal(lista.json[0].webhook_secreto, undefined);
    assert.ok(prisma.tablas.auditoria.some((a) => a.accion === 'crear_cliente_api'));
  });
});

test('un sistema externo con clave válida ve solo los incidentes de su flota', async () => {
  const prisma = sembrar();
  await conServidor(prisma, async (url) => {
    const { clave } = (await crearCliente(url, { nombre: 'ERP', flota_id: F1 })).json;

    assert.equal((await pedir(url, '/api/externa/v1/incidentes')).status, 401);
    assert.equal((await pedir(url, '/api/externa/v1/incidentes', { headers: { 'x-api-key': 'dg_falsa' } })).status, 401);

    const r = await pedir(url, '/api/externa/v1/incidentes', { headers: { 'x-api-key': clave } });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.incidentes.map((i) => i.id).sort(), ['i1', 'i2']);
    assert.ok(r.json.incidentes.every((i) => i.conductor === 'Ana'));

    const filtrado = await pedir(url, '/api/externa/v1/incidentes?desde=2026-11-24', { headers: { 'x-api-key': clave } });
    assert.deepEqual(filtrado.json.incidentes.map((i) => i.id), ['i2']);
    assert.equal((await pedir(url, '/api/externa/v1/incidentes?desde=ayer', { headers: { 'x-api-key': clave } })).status, 400);
  });
});

test('niveles de riesgo por conductor, solo de la flota del cliente', async () => {
  const prisma = sembrar();
  await conServidor(prisma, async (url) => {
    const { clave } = (await crearCliente(url, { nombre: 'ERP', flota_id: F1 })).json;
    const r = await pedir(url, '/api/externa/v1/niveles-riesgo', { headers: { 'x-api-key': clave } });
    assert.equal(r.status, 200);
    assert.equal(r.json.conductores.length, 1);
    assert.equal(r.json.conductores[0].conductor, 'Ana');
    assert.equal(r.json.conductores[0].nivel_seguridad_promedio, 40);
    assert.equal(r.json.conductores[0].nivel_riesgo, 'alto');
  });
});

test('al superar el límite por minuto responde 429 y la ventana se reinicia al minuto', async () => {
  const prisma = sembrar();
  let reloj = 0;
  const limitador = crearLimitador(() => reloj);
  await conServidor(prisma, async (url) => {
    const { clave } = (await crearCliente(url, { nombre: 'ERP', flota_id: F1, limite_por_minuto: 2 })).json;
    const h = { 'x-api-key': clave };
    assert.equal((await pedir(url, '/api/externa/v1/incidentes', { headers: h })).status, 200);
    assert.equal((await pedir(url, '/api/externa/v1/incidentes', { headers: h })).status, 200);
    assert.equal((await pedir(url, '/api/externa/v1/incidentes', { headers: h })).status, 429);
    reloj = 61_000;
    assert.equal((await pedir(url, '/api/externa/v1/incidentes', { headers: h })).status, 200);
  }, limitador);
});

test('rotar la clave invalida la anterior y desactivar bloquea al cliente', async () => {
  const prisma = sembrar();
  await conServidor(prisma, async (url) => {
    const creado = (await crearCliente(url, { nombre: 'ERP', flota_id: F1 })).json;
    const admin = tokenDe('administrador');
    const rotada = await pedir(url, `/integraciones/clientes/${creado.id}/rotar-clave`, { metodo: 'POST', token: admin });
    assert.equal(rotada.status, 200);
    assert.equal((await pedir(url, '/api/externa/v1/incidentes', { headers: { 'x-api-key': creado.clave } })).status, 401);
    assert.equal((await pedir(url, '/api/externa/v1/incidentes', { headers: { 'x-api-key': rotada.json.clave } })).status, 200);

    assert.equal((await pedir(url, `/integraciones/clientes/${creado.id}/desactivar`, { metodo: 'PUT', token: admin })).status, 200);
    assert.equal((await pedir(url, '/api/externa/v1/incidentes', { headers: { 'x-api-key': rotada.json.clave } })).status, 401);
  });
});

test('el webhook va firmado solo a los clientes activos de la flota del conductor', async () => {
  const prisma = sembrar();
  prisma.tablas.clientes_api.push(
    { id: 'k1', nombre: 'ERP Norte', flota_id: F1, activo: true, webhook_url: 'https://norte.test/hook', webhook_secreto: 's1' },
    { id: 'k2', nombre: 'ERP Sur', flota_id: F2, activo: true, webhook_url: 'https://sur.test/hook', webhook_secreto: 's2' },
    { id: 'k3', nombre: 'ERP viejo', flota_id: F1, activo: false, webhook_url: 'https://viejo.test/hook', webhook_secreto: 's3' },
  );
  const llamadas = [];
  const fetchFn = async (u, op) => { llamadas.push({ u, op }); return { ok: true, status: 200 }; };

  const registros = await notificarWebhooks(prisma, { id: 'n1', tipo: 'nivel_seguridad_bajo', severidad: 'grave', conductor_id: C1, recorrido_id: R1 }, { fetchFn });
  assert.equal(llamadas.length, 1);
  assert.equal(llamadas[0].u, 'https://norte.test/hook');
  assert.equal(llamadas[0].op.headers['X-DriveGuard-Firma'], firmar('s1', llamadas[0].op.body));
  assert.equal(JSON.parse(llamadas[0].op.body).flota_id, F1);
  assert.equal(registros[0].estado, 'entregado');
});

test('si el sistema externo falla se reintenta 3 veces y queda registrado como fallido', async () => {
  const prisma = sembrar();
  prisma.tablas.clientes_api.push({ id: 'k1', nombre: 'ERP', flota_id: F1, activo: true, webhook_url: 'https://norte.test/hook', webhook_secreto: 's1' });
  let intentos = 0;
  const fetchFn = async () => { intentos += 1; return { ok: false, status: 503 }; };
  const registros = await notificarWebhooks(prisma, { id: 'n1', tipo: 'incidentes_repetidos', conductor_id: C1 }, { fetchFn, esperarFn: async () => {} });
  assert.equal(intentos, 3);
  assert.equal(registros[0].estado, 'fallido');
  assert.equal(registros[0].codigo_http, 503);
  assert.equal(prisma.tablas.webhook_envios.length, 1);
});

test('un evento crítico de Historia 21 dispara el aviso a sistemas externos', async () => {
  const prisma = sembrar();
  for (let i = 0; i < 5; i++) prisma.tablas.incidentes.push({ recorrido_id: R1, fecha: new Date() });
  const avisadas = [];
  await evaluarRecorrido(prisma, { recorrido_id: R1, conductor_id: C1 }, { avisarExternos: async (n) => avisadas.push(n) });
  assert.ok(avisadas.some((n) => n.tipo === 'incidentes_repetidos'));
});

test('niveles de riesgo y validación de la URL del webhook', () => {
  assert.equal(nivelDeRiesgo(85), 'bajo');
  assert.equal(nivelDeRiesgo(60), 'medio');
  assert.equal(nivelDeRiesgo(20), 'alto');
  assert.equal(nivelDeRiesgo(null), 'sin_datos');
  assert.ok(urlWebhookValida('https://a.test/x'));
  assert.ok(!urlWebhookValida('ftp://a.test/x'));
});
