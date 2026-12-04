// US-48: el conductor registra su vehículo; queda en su flota y se usa al iniciar el viaje.

const test = require('node:test');
const assert = require('node:assert/strict');
const { crearFakePrisma } = require('./fakePrisma');
const { levantar, crearApp, tokenDe, pedir } = require('./helpers');
const { verificarToken } = require('../src/middlewareAuth');
const { crearRutasVehiculos } = require('../src/rutasVehiculos');
const { crearRutasViaje } = require('../src/rutasViaje');

const FLOTA = 'f1111111-1111-4111-8111-111111111111';

function preparar() {
  const p = crearFakePrisma();
  p.tablas.flotas.push({ id: FLOTA, nombre: 'Norte' });
  p.tablas.conductores.push(
    { id: 'c0000001-0000-4000-8000-000000000001', nombre: 'Carla', correo: 'conductor@prueba.test', flota_id: FLOTA },
    { id: 'c0000002-0000-4000-8000-000000000002', nombre: 'Otro', correo: 'otro@prueba.test', flota_id: null },
  );
  p.tablas.vehiculos.push({ id: 'b0000002-0000-4000-8000-000000000002', conductor_id: 'c0000002-0000-4000-8000-000000000002', tipo: 'bus', placa: 'XYZ987' });
  return p;
}

test('vehículo del conductor: registrar, validar, corregir y auditar', async () => {
  const p = preparar();
  const { url, cerrar } = await levantar(crearApp(crearRutasVehiculos({ prisma: p, verificarToken })));
  const yo = tokenDe('conductor');
  try {
    assert.equal((await pedir(url, '/mis-vehiculos')).status, 401);
    assert.equal((await pedir(url, '/mis-vehiculos', { token: tokenDe('supervisor') })).status, 403);

    const vacio = await pedir(url, '/mis-vehiculos', { token: yo });
    assert.equal(vacio.status, 200);
    assert.deepEqual(vacio.json.vehiculos, []);
    assert.ok(vacio.json.tipos.includes('carro'));

    const crear = (cuerpo) => pedir(url, '/mis-vehiculos', { metodo: 'POST', token: yo, cuerpo });
    assert.equal((await crear({ tipo: 'avión', placa: 'ABC123' })).status, 400, 'tipo no permitido');
    assert.equal((await crear({ tipo: 'carro', placa: 'A1' })).status, 400, 'placa corta');
    assert.equal((await crear({ tipo: 'carro', placa: 'xyz-987' })).status, 409, 'placa repetida (normalizada)');
    assert.equal((await crear({ tipo: 'carro', placa: 'ABC123', flota_id: FLOTA })).status, 400, 'campos extra');

    const r = await crear({ tipo: 'carro', placa: 'abc 123', marca: 'Chevrolet', modelo: 'Spark' });
    assert.equal(r.status, 201);
    assert.equal(r.json.placa, 'ABC123');
    assert.equal(r.json.flota_id, FLOTA, 'queda en la flota del conductor');
    const a = p.tablas.auditoria.find((x) => x.accion === 'vehiculo_registrado');
    assert.equal(a.entidad_id, r.json.id);
    assert.equal(a.rol, 'conductor');

    const editar = (id, cuerpo) => pedir(url, `/mis-vehiculos/${id}`, { metodo: 'PATCH', token: yo, cuerpo });
    assert.equal((await editar('b0000002-0000-4000-8000-000000000002', { modelo: 'X' })).status, 403, 'vehículo de otro');
    assert.equal((await editar(r.json.id, { modelo: 'Spark' })).status, 400, 'sin cambios');
    const e = await editar(r.json.id, { tipo: 'camioneta', modelo: 'Captiva' });
    assert.equal(e.status, 200);
    assert.equal(e.json.tipo, 'camioneta');
    const ae = p.tablas.auditoria.find((x) => x.accion === 'vehiculo_editado');
    assert.deepEqual(ae.antes, { tipo: 'carro', modelo: 'Spark' });

    const lista = await pedir(url, '/mis-vehiculos', { token: yo });
    assert.equal(lista.json.vehiculos.length, 1);
  } finally {
    await cerrar();
  }
});

test('iniciar viaje usa el vehículo del conductor (el pedido o el último registrado)', async () => {
  const p = preparar();
  p.tablas.vehiculos.push({ id: 'b0000001-0000-4000-8000-000000000001', conductor_id: 'c0000001-0000-4000-8000-000000000001', tipo: 'carro', placa: 'ABC123' });
  const { url, cerrar } = await levantar(crearApp(crearRutasViaje({ prisma: p, verificarToken })));
  const yo = tokenDe('conductor');
  try {
    const r = await pedir(url, '/viajes/iniciar', { metodo: 'POST', token: yo, cuerpo: { vehiculo_id: 'b0000002-0000-4000-8000-000000000002' } });
    assert.equal(r.status, 201);
    assert.equal(r.json.recorrido.vehiculo_id, 'b0000001-0000-4000-8000-000000000001', 'no puede usar el vehículo de otro conductor');
  } finally {
    await cerrar();
  }
});
