// Edición y eliminación de viajes con auditoría: permisos, validaciones, borrado lógico,
// restauración, borrado definitivo, alcance por flota, historial y exportación.

process.env.JWT_SECRET = 'secreto-de-prueba';
process.env.PORT = '0';
process.env.RATE_LIMIT_DISABLED = '1';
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
const { codigoViaje } = require('../src/rutasEdicionViajes');

const F1 = 'f1111111-1111-4111-8111-111111111111';
const F2 = 'f2222222-2222-4222-8222-222222222222';
const C1 = 'c1111111-1111-4111-8111-111111111111';
const C2 = 'c2222222-2222-4222-8222-222222222222';
const VIAJE = 'a1111111-1111-4111-8111-111111111111';     // flota F1, terminado, con incidentes e imagen
const EN_CURSO = 'a2222222-2222-4222-8222-222222222222';  // flota F1, en curso
const AJENO = 'a3333333-3333-4333-8333-333333333333';     // flota F2
const FOTO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const token = (id, rol, flota_id = null) => jwt.sign({ id, correo: `${rol}@prueba.test`, rol, flota_id }, process.env.JWT_SECRET);
const ADMIN = token('u0000001-0000-4000-8000-000000000001', 'administrador');
const GERENTE = token('u0000002-0000-4000-8000-000000000002', 'gerente', F1);
const SUPERVISOR = token('u0000003-0000-4000-8000-000000000003', 'supervisor', F1);
const CONDUCTOR = token('u0000004-0000-4000-8000-000000000004', 'conductor');
const MOTIVO = 'Corrección pedida por la gerencia';

let url;

test.before(async () => {
  if (!server.listening) await once(server, 'listening');
  url = `http://127.0.0.1:${server.address().port}`;
  fake.tablas.usuarios.push(
    { id: 'u0000001-0000-4000-8000-000000000001', nombre: 'Ana Admin', correo: 'administrador@prueba.test', rol: 'administrador', activo: true },
    { id: 'u0000002-0000-4000-8000-000000000002', nombre: 'Gina Gerente', correo: 'gerente@prueba.test', rol: 'gerente', activo: true, flota_id: F1 },
  );
  fake.tablas.conductores.push({ id: C1, nombre: 'Carlos', flota_id: F1 }, { id: C2, nombre: 'Diana', flota_id: F2 });
  const inicio = new Date(Date.now() - 3600e3);
  fake.tablas.recorridos.push(
    { id: VIAJE, conductor_id: C1, vehiculo_id: null, fecha_inicio: inicio, fecha_fin: new Date(inicio.getTime() + 1800e3) },
    { id: EN_CURSO, conductor_id: C1, vehiculo_id: null, fecha_inicio: new Date(), fecha_fin: null },
    { id: AJENO, conductor_id: C2, vehiculo_id: null, fecha_inicio: inicio, fecha_fin: new Date() },
  );
  for (let i = 0; i < 5; i++) {
    await fake.lecturas_sensor.create({ data: { recorrido_id: VIAJE, velocidad: 40, aceleracion: i === 0 ? -6 : 0, timestamp: new Date(inicio.getTime() + i * 60e3) } });
  }
  const inc = await fake.incidentes.create({ data: { recorrido_id: VIAJE, tipo: 'frenada_brusca', nivel_riesgo: 'alto', imagen_url: FOTO } });
  await fake.incidentes.create({ data: { recorrido_id: VIAJE, tipo: 'exceso_velocidad', nivel_riesgo: 'bajo' } });
  await fake.alertas_enviadas.create({ data: { incidente_id: inc.id, conductor_id: C1 } });
});

test.after(() => { server.close(); });

const ultimaAuditoria = (accion) => [...fake.tablas.auditoria].reverse().find((a) => a.accion === accion);

test('permisos: solo el administrador elimina y ve el historial; el gerente edita; los demás reciben 401/403', async () => {
  assert.equal((await pedir(url, `/recorridos/${VIAJE}`, { metodo: 'PATCH', cuerpo: { motivo: MOTIVO, notas: 'x' } })).status, 401);
  assert.equal((await pedir(url, `/recorridos/${VIAJE}`, { metodo: 'PATCH', token: CONDUCTOR, cuerpo: { motivo: MOTIVO, notas: 'x' } })).status, 403);
  assert.equal((await pedir(url, `/recorridos/${VIAJE}`, { metodo: 'PATCH', token: SUPERVISOR, cuerpo: { motivo: MOTIVO, notas: 'x' } })).status, 403);
  // Eliminar: sin token 401; conductor, supervisor y gerente 403 (el administrador, 200, en la prueba de eliminar).
  const eliminar = (token) => pedir(url, `/recorridos/${VIAJE}`, { metodo: 'DELETE', token, cuerpo: { motivo: MOTIVO } });
  assert.equal((await eliminar()).status, 401);
  for (const tok of [CONDUCTOR, SUPERVISOR, GERENTE]) assert.equal((await eliminar(tok)).status, 403);
  assert.equal((await pedir(url, `/recorridos/${VIAJE}/impacto`, { token: GERENTE })).status, 403);
  assert.equal((await pedir(url, `/recorridos/${VIAJE}/restaurar`, { metodo: 'POST', token: GERENTE, cuerpo: { motivo: MOTIVO } })).status, 403);
  // Historial de cambios: solo administrador.
  for (const tok of [CONDUCTOR, SUPERVISOR, GERENTE]) {
    assert.equal((await pedir(url, `/recorridos/${VIAJE}/historial-auditoria`, { token: tok })).status, 403);
    assert.equal((await pedir(url, `/recorridos/${VIAJE}/historial-auditoria/exportar?formato=pdf`, { token: tok })).status, 403);
  }
  assert.equal((await pedir(url, `/recorridos/${VIAJE}/historial-auditoria`, { token: ADMIN })).status, 200);
});

test('validaciones: id, existencia, motivo, campos no editables, fechas y «sin cambios»', async () => {
  const editar = (id, cuerpo) => pedir(url, `/recorridos/${id}`, { metodo: 'PATCH', token: GERENTE, cuerpo });
  assert.equal((await editar('no-es-uuid', { motivo: MOTIVO, notas: 'x' })).status, 400);
  assert.equal((await editar('b9999999-9999-4999-8999-999999999999', { motivo: MOTIVO, notas: 'x' })).status, 404);
  const corto = await editar(VIAJE, { motivo: 'corto', notas: 'x' });
  assert.equal(corto.status, 400);
  assert.match(corto.json.error, /10 caracteres/);
  const ajeno = await editar(VIAJE, { motivo: MOTIVO, nivel_seguridad: 100 });
  assert.equal(ajeno.status, 400, 'el nivel de seguridad no se edita a mano');
  assert.match(ajeno.json.error, /no editables/);
  const fechas = await editar(VIAJE, { motivo: MOTIVO, fecha_fin: '2000-01-01T00:00:00Z' });
  assert.equal(fechas.status, 400);
  assert.match(fechas.json.error, /anterior/);
  assert.equal((await editar(VIAJE, { motivo: MOTIVO, conductor_id: 'b9999999-9999-4999-8999-999999999999' })).status, 400);
  const igual = await editar(VIAJE, { motivo: MOTIVO, conductor_id: C1 });
  assert.equal(igual.status, 400);
  assert.match(igual.json.error, /No hay cambios/);
});

test('alcance por flota: el gerente de F1 no ve ni cambia un viaje de F2; el administrador sí lo ve', async () => {
  assert.equal((await pedir(url, `/recorridos/${AJENO}`, { metodo: 'PATCH', token: GERENTE, cuerpo: { motivo: MOTIVO, notas: 'x' } })).status, 403);
  assert.equal((await pedir(url, `/recorridos/${AJENO}/detalle`, { token: SUPERVISOR })).status, 403);
  assert.equal((await pedir(url, `/recorridos/${AJENO}/detalle`, { token: ADMIN })).status, 200);
  assert.equal((await pedir(url, `/recorridos/${VIAJE}`, { metodo: 'PATCH', token: GERENTE, cuerpo: { motivo: MOTIVO, conductor_id: C2 } })).status, 400,
    'tampoco puede pasar el viaje a un conductor de otra flota');
});

test('editar: guarda solo lo que cambió, con antes/después, motivo, rol, IP e impacto con el nivel de seguridad', async () => {
  const r = await pedir(url, `/recorridos/${VIAJE}`, { metodo: 'PATCH', token: GERENTE, cuerpo: { motivo: MOTIVO, notas: 'Viaje de prueba en Ocaña', conductor_id: C1 } });
  assert.equal(r.status, 200);
  assert.equal(r.json.notas, 'Viaje de prueba en Ocaña');
  assert.deepEqual(r.json.cambios, { antes: { notas: null }, despues: { notas: 'Viaje de prueba en Ocaña' } });

  const a = ultimaAuditoria('viaje_editado');
  assert.equal(a.entidad, 'recorrido');
  assert.equal(a.entidad_id, VIAJE);
  assert.equal(a.rol, 'gerente');
  assert.deepEqual(a.impacto.cuenta, { id: 'u0000002-0000-4000-8000-000000000002', nombre: 'Gina Gerente', correo: 'gerente@prueba.test', rol: 'gerente' }, 'la cuenta queda copiada en el registro');
  assert.ok(a.fecha instanceof Date, 'fecha y hora');
  assert.equal(a.motivo, MOTIVO);
  assert.ok(a.ip);
  assert.deepEqual(a.antes, { notas: null });
  assert.deepEqual(a.despues, { notas: 'Viaje de prueba en Ocaña' });
  assert.equal(a.impacto.lecturas, 5);
  assert.equal(a.impacto.incidentes, 2);
  assert.equal(a.impacto.imagenes, 1);
  // Nivel calculado (no escrito a mano): 100 − 10 por la frenada brusca de la lectura.
  assert.equal(a.impacto.nivel_seguridad_antes, 90);
  assert.equal(a.impacto.nivel_seguridad_despues, 90);
});

test('eliminar (administrador): borrado lógico con motivo; el viaje sale de los listados y de las fotos, pero no se borra nada', async () => {
  assert.equal((await pedir(url, `/recorridos/${EN_CURSO}`, { metodo: 'DELETE', token: ADMIN, cuerpo: { motivo: MOTIVO } })).status, 409);
  assert.equal((await pedir(url, `/recorridos/${VIAJE}`, { metodo: 'DELETE', token: ADMIN, cuerpo: {} })).status, 400);

  const impacto = await pedir(url, `/recorridos/${VIAJE}/impacto`, { token: ADMIN });
  assert.equal(impacto.json.codigo, codigoViaje(VIAJE));
  assert.equal(impacto.json.lecturas, 5);

  const r = await pedir(url, `/recorridos/${VIAJE}`, { metodo: 'DELETE', token: ADMIN, cuerpo: { motivo: MOTIVO } });
  assert.equal(r.status, 200);
  assert.equal(r.json.eliminado, true);
  const v = fake.tablas.recorridos.find((x) => x.id === VIAJE);
  assert.ok(v.eliminado_en instanceof Date);
  assert.equal(v.motivo_eliminacion, MOTIVO);
  assert.equal(fake.tablas.lecturas_sensor.filter((l) => l.recorrido_id === VIAJE).length, 5, 'las lecturas se conservan');

  const lista = await pedir(url, '/recorridos', { token: ADMIN });
  assert.ok(lista.json.every((x) => x.id !== VIAJE), 'no aparece en el listado ni en el mapa');
  const fotos = await pedir(url, '/incidentes/fotos', { token: ADMIN });
  assert.ok(fotos.json.every((f) => f.recorrido_id !== VIAJE), 'sus fotos no se listan');

  const a = ultimaAuditoria('viaje_eliminado');
  assert.equal(a.motivo, MOTIVO);
  assert.equal(a.impacto.cuenta.nombre, 'Ana Admin');
  assert.equal(a.impacto.cuenta.correo, 'administrador@prueba.test');
  assert.equal(a.impacto.cuenta.rol, 'administrador');
  assert.equal(a.entidad_id, VIAJE);
  assert.ok(a.ip);
  assert.equal(a.impacto.imagenes, 1);
  assert.equal(a.impacto.nivel_seguridad_antes, 90);
  assert.equal(a.impacto.nivel_seguridad_despues, null);

  assert.equal((await pedir(url, `/recorridos/${VIAJE}`, { metodo: 'DELETE', token: ADMIN, cuerpo: { motivo: MOTIVO } })).status, 404, 'ya eliminado');
  assert.equal((await pedir(url, `/recorridos/${VIAJE}`, { metodo: 'PATCH', token: GERENTE, cuerpo: { motivo: MOTIVO, notas: 'y' } })).status, 409);
  const eliminados = await pedir(url, '/recorridos/eliminados', { token: ADMIN });
  assert.ok(eliminados.json.some((x) => x.id === VIAJE && x.codigo === codigoViaje(VIAJE)));
});

test('restaurar: solo el administrador, con motivo; el viaje vuelve a los listados', async () => {
  assert.equal((await pedir(url, `/recorridos/${VIAJE}/restaurar`, { metodo: 'POST', token: ADMIN, cuerpo: {} })).status, 400);
  const r = await pedir(url, `/recorridos/${VIAJE}/restaurar`, { metodo: 'POST', token: ADMIN, cuerpo: { motivo: 'Se eliminó por error, se restaura' } });
  assert.equal(r.status, 200);
  assert.equal(fake.tablas.recorridos.find((x) => x.id === VIAJE).eliminado_en, null);
  assert.ok((await pedir(url, '/recorridos', { token: ADMIN })).json.some((x) => x.id === VIAJE));
  const a = ultimaAuditoria('viaje_restaurado');
  assert.equal(a.rol, 'administrador');
  assert.equal(a.antes.motivo_eliminacion, MOTIVO);
  assert.equal(a.impacto.nivel_seguridad_despues, 90);
  assert.equal((await pedir(url, `/recorridos/${VIAJE}/restaurar`, { metodo: 'POST', token: ADMIN, cuerpo: { motivo: MOTIVO } })).status, 404);
});

test('historial del viaje: línea de tiempo con responsable, motivo y antes/después; exportación a Excel y PDF', async () => {
  const h = await pedir(url, `/recorridos/${VIAJE}/historial-auditoria`, { token: ADMIN });
  assert.equal(h.status, 200);
  assert.equal(h.json.codigo, codigoViaje(VIAJE));
  assert.deepEqual(h.json.eventos.map((e) => e.accion), ['viaje_editado', 'viaje_eliminado', 'viaje_restaurado']);
  assert.equal(h.json.eventos[0].responsable.nombre, 'Gina Gerente');
  assert.equal(h.json.eventos[0].etiqueta, 'Viaje editado');

  for (const [formato, tipo] of [['xlsx', 'spreadsheetml'], ['pdf', 'application/pdf']]) {
    const r = await fetch(`${url}/recorridos/${VIAJE}/historial-auditoria/exportar?formato=${formato}`, { headers: { Authorization: `Bearer ${ADMIN}` } });
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), new RegExp(tipo));
    assert.match(r.headers.get('content-disposition'), new RegExp(`historial-${codigoViaje(VIAJE)}\\.${formato}`));
    assert.ok((await r.arrayBuffer()).byteLength > 500);
  }
  assert.equal((await pedir(url, `/recorridos/${VIAJE}/historial-auditoria/exportar?formato=doc`, { token: ADMIN })).status, 400);
});

test('borrado definitivo: solo de un viaje ya eliminado, con el código; borra en orden y deja la referencia de las imágenes', async () => {
  const definitivo = (cuerpo, tok = ADMIN) => pedir(url, `/recorridos/${VIAJE}/definitivo`, { metodo: 'DELETE', token: tok, cuerpo });
  assert.equal((await definitivo({ motivo: MOTIVO, confirmacion: codigoViaje(VIAJE) })).status, 409, 'primero va el borrado lógico');
  await pedir(url, `/recorridos/${VIAJE}`, { metodo: 'DELETE', token: ADMIN, cuerpo: { motivo: MOTIVO } });
  assert.equal((await definitivo({ motivo: MOTIVO, confirmacion: codigoViaje(VIAJE) }, GERENTE)).status, 403);
  const mal = await definitivo({ motivo: MOTIVO, confirmacion: 'VJ-OTRO' });
  assert.equal(mal.status, 400);
  assert.match(mal.json.error, new RegExp(codigoViaje(VIAJE)));

  const r = await definitivo({ motivo: 'Datos de prueba que no deben conservarse', confirmacion: codigoViaje(VIAJE).toLowerCase() });
  assert.equal(r.status, 200);
  assert.equal(r.json.impacto.imagenes_eliminadas, 1);
  assert.ok(!fake.tablas.recorridos.some((x) => x.id === VIAJE));
  assert.equal(fake.tablas.lecturas_sensor.filter((l) => l.recorrido_id === VIAJE).length, 0);
  assert.equal(fake.tablas.incidentes.filter((i) => i.recorrido_id === VIAJE).length, 0);
  assert.equal(fake.tablas.alertas_enviadas.length, 0);

  const a = ultimaAuditoria('viaje_eliminado_definitivo');
  assert.equal(a.impacto.cuenta.nombre, 'Ana Admin');
  assert.equal(a.impacto.lecturas_borradas, 5);
  assert.equal(a.impacto.imagenes_eliminadas.length, 1);
  assert.equal(JSON.stringify(a).includes('base64'), false, 'la auditoría no guarda la imagen, solo su referencia');

  // El historial sigue disponible para el administrador; los demás ya no ven el viaje.
  const h = await pedir(url, `/recorridos/${VIAJE}/historial-auditoria`, { token: ADMIN });
  assert.equal(h.status, 200);
  assert.equal(h.json.borrado, true);
  assert.equal(h.json.eventos.at(-1).accion, 'viaje_eliminado_definitivo');
  assert.equal((await pedir(url, `/recorridos/${VIAJE}/historial-auditoria`, { token: GERENTE })).status, 403);
});
