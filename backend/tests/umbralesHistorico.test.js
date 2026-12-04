// Regla de datos: un cambio de umbral no altera el pasado y siempre queda auditado.

process.env.JWT_SECRET = 'secreto-de-prueba';
process.env.PORT = '0';
process.env.RATE_LIMIT_DISABLED = '1';
process.env.SIMULATOR_API_KEY = 'clave-simulador-de-prueba';
delete process.env.NODE_ENV;
delete process.env.SMTP_HOST;
delete process.env.CORS_ORIGIN;
process.env.IA_PROVEEDOR = 'formula';
process.env.REPORTE_AUTOMATICO_CRON = 'off';

const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const jwt = require('jsonwebtoken');
const { crearFakePrisma } = require('./fakePrisma');
const { pedir } = require('./helpers');

const fake = crearFakePrisma();
const ruta = require.resolve('@prisma/client');
require.cache[ruta] = {
  id: ruta, filename: ruta, loaded: true,
  exports: { PrismaClient: function PrismaClient() { return fake; } },
};

const { server } = require('../src/server');

const ADMIN_ID = 'a0000001-0000-4000-8000-000000000001';
const SUP_ID = 'a0000002-0000-4000-8000-000000000002';
const COND = 'c0000001-0000-4000-8000-000000000001';
const VIAJE = 'b0000001-0000-4000-8000-000000000001';
const ADMIN = jwt.sign({ id: ADMIN_ID, correo: 'ana@prueba.test', rol: 'admin' }, process.env.JWT_SECRET);
const SUP = jwt.sign({ id: SUP_ID, correo: 'sara@prueba.test', rol: 'supervisor' }, process.env.JWT_SECRET);
const MOTIVO = 'Ajuste tras la prueba con el celular';

let url;
const umbral = (clave) => fake.tablas.configuraciones_umbral.find((u) => u.clave === clave).valor;
const cambiar = (clave, cuerpo, token = ADMIN) => pedir(url, `/configuracion/${clave}`, { metodo: 'PUT', token, cuerpo });
const lectura = (aceleracion) => pedir(url, '/lecturas', {
  metodo: 'POST',
  headers: { 'x-api-key': process.env.SIMULATOR_API_KEY },
  cuerpo: { recorrido_id: VIAJE, conductor_id: COND, velocidad: 40, aceleracion },
});
const copia = (filas) => JSON.parse(JSON.stringify(filas));

test.before(async () => {
  if (!server.listening) await once(server, 'listening');
  url = `http://127.0.0.1:${server.address().port}`;
  fake.tablas.usuarios.push(
    { id: ADMIN_ID, nombre: 'Ana Admin', correo: 'ana@prueba.test', rol: 'admin', activo: true },
    { id: SUP_ID, nombre: 'Sara Supervisora', correo: 'sara@prueba.test', rol: 'supervisor', activo: true },
  );
  for (const [clave, valor] of Object.entries({
    UMBRAL_FRENADA_BRUSCA: -3, UMBRAL_FRENADA_MEDIO: -4.5, UMBRAL_FRENADA_ALTO: -6, LIMITE_VELOCIDAD: 80,
    NIVEL_SEGURIDAD_BAJO: 50, INCIDENTES_REPETIDOS: 3, MINUTOS_ENTRE_NOTIFICACIONES: 30,
  })) await fake.configuraciones_umbral.create({ data: { clave, valor } });
  fake.tablas.conductores.push({ id: COND, nombre: 'Carlos', flota_id: null });
  fake.tablas.recorridos.push({ id: VIAJE, conductor_id: COND, fecha_inicio: new Date(), fecha_fin: null });
  // Un incidente de antes de esta regla: no tiene umbral registrado y así debe quedar.
  await fake.incidentes.create({ data: { recorrido_id: VIAJE, tipo: 'frenada_brusca', nivel_riesgo: 'bajo' } });
  // Un registro del formato anterior (sin motivo) para el historial.
  await fake.auditoria.create({ data: { usuario_id: ADMIN_ID, accion: 'cambio_configuracion', detalle: 'LIMITE_VELOCIDAD: 90 -> 80' } });
});

test.after(() => { server.close(); });

test('cada cambio de umbral queda auditado con cuenta, fecha, valor anterior y nuevo, motivo e IP', async () => {
  const r = await cambiar('LIMITE_VELOCIDAD', { valor: '85', motivo: MOTIVO });
  assert.equal(r.status, 200);
  assert.equal(r.json.valor, 85);
  assert.ok(r.json.auditoria_id);
  const a = fake.tablas.auditoria.find((x) => x.id === r.json.auditoria_id);
  assert.equal(a.accion, 'umbral_modificado');
  assert.equal(a.usuario_id, ADMIN_ID);
  assert.equal(a.rol, 'admin');
  assert.ok(a.ip);
  assert.ok(a.fecha instanceof Date);
  assert.equal(a.motivo, MOTIVO);
  assert.deepEqual(a.antes, { clave: 'LIMITE_VELOCIDAD', valor: 80 });
  assert.deepEqual(a.despues, { clave: 'LIMITE_VELOCIDAD', valor: 85 });
  assert.deepEqual(a.impacto.cuenta, { id: ADMIN_ID, nombre: 'Ana Admin', correo: 'ana@prueba.test', rol: 'administrador' });
  assert.match(a.impacto.fecha_utc, /Z$/);
});

test('si el valor no cambia, no se toca nada ni se audita', async () => {
  const antes = fake.tablas.auditoria.length;
  const r = await cambiar('LIMITE_VELOCIDAD', { valor: 85, motivo: MOTIVO });
  assert.equal(r.status, 200);
  assert.equal(r.json.sin_cambios, true);
  assert.equal(fake.tablas.auditoria.length, antes);
});

test('sin motivo, con valor inválido o sin permiso: 400/403, el umbral no cambia y el intento queda registrado', async () => {
  const casos = [
    [{ valor: -3.5 }, ADMIN, 400, /motivo/],
    [{ valor: -3.5, motivo: 'corto' }, ADMIN, 400, /10 caracteres/],
    [{ valor: 'abc', motivo: MOTIVO }, ADMIN, 400, /numérico/],
    [{ valor: 2, motivo: MOTIVO }, ADMIN, 400, /entre -10 y -0.5/], // una frenada debe ser negativa
    [{ valor: -5, motivo: MOTIVO }, ADMIN, 400, /orden/],            // brusca no puede ser más grave que la de riesgo medio
    [{ valor: -3.5, motivo: MOTIVO }, SUP, 403, /permisos/],
  ];
  for (const [cuerpo, token, status, mensaje] of casos) {
    const antes = fake.tablas.auditoria.filter((a) => a.accion === 'umbral_intento_denegado').length;
    const r = await cambiar('UMBRAL_FRENADA_BRUSCA', cuerpo, token);
    assert.equal(r.status, status, JSON.stringify(cuerpo));
    assert.match(r.json.error, mensaje);
    assert.equal(umbral('UMBRAL_FRENADA_BRUSCA'), -3, 'el umbral no cambió');
    assert.equal(fake.tablas.auditoria.filter((a) => a.accion === 'umbral_intento_denegado').length, antes + 1);
  }
  const ultimo = [...fake.tablas.auditoria].reverse().find((a) => a.accion === 'umbral_intento_denegado');
  assert.equal(ultimo.usuario_id, SUP_ID);
  assert.equal(ultimo.impacto.cuenta.rol, 'supervisor');
  assert.equal(ultimo.impacto.codigo_http, 403);
  assert.deepEqual(ultimo.despues, { clave: 'UMBRAL_FRENADA_BRUSCA', valor_intentado: -3.5 });
  assert.equal((await cambiar('NO_EXISTE', { valor: 1, motivo: MOTIVO })).status, 404);
});

test('si la base no tenía guardado un umbral conocido, el primer cambio lo crea desde su valor por defecto y lo audita', async () => {
  const i = fake.tablas.configuraciones_umbral.findIndex((u) => u.clave === 'MINUTOS_ENTRE_NOTIFICACIONES');
  fake.tablas.configuraciones_umbral.splice(i, 1);
  const r = await cambiar('MINUTOS_ENTRE_NOTIFICACIONES', { valor: 45, motivo: MOTIVO });
  assert.equal(r.status, 200);
  assert.equal(umbral('MINUTOS_ENTRE_NOTIFICACIONES'), 45);
  const a = fake.tablas.auditoria.find((x) => x.id === r.json.auditoria_id);
  assert.deepEqual(a.antes, { clave: 'MINUTOS_ENTRE_NOTIFICACIONES', valor: 30, origen: 'valor por defecto (no estaba guardado)' });
});

test('cambiar un umbral no altera lecturas, incidentes, notificaciones ni el nivel de seguridad ya guardados', async () => {
  // Cuatro frenadas de -5 m/s²: con el umbral medio en -4,5 son de riesgo medio y generan notificaciones.
  for (let i = 0; i < 4; i++) assert.equal((await lectura(-5)).status, 201);
  const nuevos = fake.tablas.incidentes.filter((x) => x.umbral_aplicado);
  assert.equal(nuevos.length, 4);
  assert.equal(nuevos[0].nivel_riesgo, 'medio');
  assert.deepEqual(nuevos[0].umbral_aplicado.valores, { UMBRAL_FRENADA_BRUSCA: -3, UMBRAL_FRENADA_MEDIO: -4.5, UMBRAL_FRENADA_ALTO: -6 });
  assert.equal(nuevos[0].umbral_aplicado.medido, -5);
  assert.equal(nuevos[0].umbral_aplicado.clasificacion, 'medio');
  assert.ok(fake.tablas.notificaciones.length >= 1);
  assert.equal(fake.tablas.notificaciones[0].umbral_aplicado.valores.INCIDENTES_REPETIDOS, 3);

  const foto = {
    lecturas: copia(fake.tablas.lecturas_sensor),
    incidentes: copia(fake.tablas.incidentes),
    notificaciones: copia(fake.tablas.notificaciones),
    nivel: (await pedir(url, `/recorridos/${VIAJE}/nivel-seguridad`, { token: ADMIN })).json,
  };

  // Se endurece la regla: ahora riesgo medio desde -5,5, y más sensibilidad en las notificaciones.
  assert.equal((await cambiar('UMBRAL_FRENADA_MEDIO', { valor: -5.5, motivo: MOTIVO })).status, 200);
  assert.equal((await cambiar('INCIDENTES_REPETIDOS', { valor: 2, motivo: MOTIVO })).status, 200);
  assert.equal((await cambiar('NIVEL_SEGURIDAD_BAJO', { valor: 90, motivo: MOTIVO })).status, 200);

  assert.deepEqual(copia(fake.tablas.lecturas_sensor), foto.lecturas, 'las lecturas siguen iguales');
  assert.deepEqual(copia(fake.tablas.incidentes), foto.incidentes, 'los incidentes conservan su clasificación y su umbral');
  assert.deepEqual(copia(fake.tablas.notificaciones), foto.notificaciones, 'las notificaciones siguen iguales');
  assert.deepEqual((await pedir(url, `/recorridos/${VIAJE}/nivel-seguridad`, { token: ADMIN })).json, foto.nivel, 'el nivel de seguridad no cambia');
  assert.equal(fake.tablas.incidentes[0].umbral_aplicado ?? null, null, 'el incidente anterior sigue sin umbral registrado');
});

test('una lectura nueva se clasifica con el umbral nuevo y guarda el umbral aplicado', async () => {
  assert.equal((await lectura(-5)).status, 201);
  const ultimo = fake.tablas.incidentes.at(-1);
  assert.equal(ultimo.nivel_riesgo, 'bajo', '-5 ya no llega al nuevo umbral de riesgo medio (-5,5)');
  assert.equal(ultimo.umbral_aplicado.valores.UMBRAL_FRENADA_MEDIO, -5.5);
  assert.equal(ultimo.umbral_aplicado.clasificacion, 'bajo');
  assert.equal(fake.tablas.incidentes.filter((x) => x.umbral_aplicado?.valores?.UMBRAL_FRENADA_MEDIO === -4.5 && x.nivel_riesgo === 'medio').length, 4,
    'las cuatro frenadas anteriores siguen de riesgo medio con su umbral de -4,5');
});

test('historial de cambios de umbrales: solo administrador, filtros por umbral y usuario, registros anteriores sin motivo', async () => {
  assert.equal((await pedir(url, '/configuracion/historial', { token: SUP })).status, 403);
  const todo = await pedir(url, '/configuracion/historial', { token: ADMIN });
  assert.equal(todo.status, 200);
  assert.equal(todo.json.zona_horaria, 'America/Bogota');
  assert.ok(todo.json.resultados.every((r) => r.accion !== 'umbral_intento_denegado'));
  const legado = todo.json.resultados.find((r) => r.accion === 'cambio_configuracion');
  assert.deepEqual([legado.clave, legado.anterior, legado.nuevo, legado.motivo, legado.motivo_registrado], ['LIMITE_VELOCIDAD', 90, 80, null, false]);

  const medio = await pedir(url, '/configuracion/historial?clave=UMBRAL_FRENADA_MEDIO', { token: ADMIN });
  assert.equal(medio.json.resultados.length, 1);
  const c = medio.json.resultados[0];
  assert.deepEqual([c.anterior, c.nuevo, c.motivo, c.cuenta.nombre, c.cuenta.correo], [-4.5, -5.5, MOTIVO, 'Ana Admin', 'ana@prueba.test']);
  assert.ok(c.fecha_colombia);

  const deSara = await pedir(url, `/configuracion/historial?usuario_id=${SUP_ID}&incluir_denegados=1`, { token: ADMIN });
  assert.ok(deSara.json.resultados.length >= 1);
  assert.ok(deSara.json.resultados.every((r) => r.accion === 'umbral_intento_denegado' && r.cuenta.nombre === 'Sara Supervisora'));
});
