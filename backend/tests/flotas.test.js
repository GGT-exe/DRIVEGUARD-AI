// US-34 / US-33 — varias flotas: salas de Socket.io y rutas de flotas.
const test = require('node:test');
const assert = require('node:assert/strict');
const { crearFakePrisma } = require('./fakePrisma');
const { levantar, crearApp, tokenDe, pedir } = require('./helpers');
const { verificarToken } = require('../src/middlewareAuth');
const { verificarRol } = require('../src/middlewareRol');
const { salasSupervision, salaParaUsuario } = require('../src/sockets');
const { crearRutasFlotas } = require('../src/rutasFlotas');

const F1 = 'f1111111-1111-4111-8111-111111111111';

test('una alerta de la flota 1 va solo a flota:1 y a flota:todas', () => {
  assert.deepEqual(salasSupervision(F1), ['flota:todas', `flota:${F1}`]);
  assert.deepEqual(salasSupervision(null), ['flota:todas']);
});

test('cada usuario entra a la sala de su flota; el administrador ve todas', () => {
  assert.equal(salaParaUsuario({ rol: 'supervisor', flota_id: F1 }), `flota:${F1}`);
  assert.equal(salaParaUsuario({ rol: 'gerente', flota_id: F1 }), `flota:${F1}`);
  assert.equal(salaParaUsuario({ rol: 'administrador', flota_id: F1 }), 'flota:todas');
  assert.equal(salaParaUsuario({ rol: 'supervisor', flota_id: null }), 'flota:todas');
});

test('el administrador crea flotas y asigna conductores; otros roles no', async () => {
  const prisma = crearFakePrisma();
  const COND = 'c2222222-2222-4222-8222-222222222222';
  prisma.tablas.conductores.push({ id: COND, nombre: 'Carlos', flota_id: null });
  const { url, cerrar } = await levantar(crearApp(crearRutasFlotas({ prisma, verificarToken, verificarRol })));
  try {
    const admin = tokenDe('administrador');
    assert.equal((await pedir(url, '/flotas', { metodo: 'POST', token: tokenDe('supervisor'), cuerpo: { nombre: 'Norte' } })).status, 403);

    const creada = await pedir(url, '/flotas', { metodo: 'POST', token: admin, cuerpo: { nombre: 'Norte' } });
    assert.equal(creada.status, 201);
    assert.equal((await pedir(url, '/flotas', { metodo: 'POST', token: admin, cuerpo: { nombre: 'Norte' } })).status, 409);

    const asignar = await pedir(url, '/flotas/asignar', { metodo: 'PUT', token: admin, cuerpo: { tipo: 'conductor', id: COND, flota_id: creada.json.id } });
    assert.equal(asignar.status, 200);
    assert.equal(prisma.tablas.conductores[0].flota_id, creada.json.id);
    assert.ok(prisma.tablas.auditoria.some((a) => a.accion === 'asignar_flota'));

    const lista = await pedir(url, '/flotas', { token: admin });
    assert.equal(lista.json[0].conductores, 1);

    assert.equal((await pedir(url, '/flotas/asignar', { metodo: 'PUT', token: admin, cuerpo: { tipo: 'avion', id: COND } })).status, 400);
  } finally {
    await cerrar();
  }
});
