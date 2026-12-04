// Mapa en vivo: conductores con viaje abierto, su última ubicación y el alcance por rol y flota.

const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { crearFakePrisma } = require('./fakePrisma');
const { levantar, crearApp, pedir } = require('./helpers');
const { verificarToken } = require('../src/middlewareAuth');
const { verificarRol } = require('../src/middlewareRol');
const { crearRutasEnVivo } = require('../src/rutasEnVivo');

const NORTE = 'f1111111-1111-4111-8111-111111111111';
const SUR = 'f2222222-2222-4222-8222-222222222222';
const AHORA = new Date('2026-12-04T15:00:00Z');
const hace = (min) => new Date(AHORA.getTime() - min * 60000);
const token = (rol, flota_id = null) => jwt.sign({ id: 'a0000001-0000-4000-8000-000000000001', correo: `${rol}@prueba.test`, rol, flota_id }, process.env.JWT_SECRET || 'secreto-de-prueba');
const flotaDelUsuario = (u) => (['admin', 'administrador'].includes(String(u?.rol).toLowerCase()) ? null : u?.flota_id || null);

function preparar() {
  const p = crearFakePrisma();
  p.tablas.conductores.push(
    { id: 'c1', nombre: 'Carla', flota_id: NORTE },
    { id: 'c2', nombre: 'Diego', flota_id: SUR },
    { id: 'c3', nombre: 'Elena', flota_id: NORTE },
  );
  p.tablas.vehiculos.push({ id: 'v1', conductor_id: 'c1', tipo: 'moto', placa: 'ABC12D' });
  p.tablas.recorridos.push(
    { id: 'r1', conductor_id: 'c1', vehiculo_id: 'v1', fecha_inicio: hace(30), fecha_fin: null, eliminado_en: null },
    { id: 'r2', conductor_id: 'c2', vehiculo_id: null, fecha_inicio: hace(20), fecha_fin: null, eliminado_en: null },
    { id: 'r3', conductor_id: 'c3', vehiculo_id: null, fecha_inicio: hace(60), fecha_fin: hace(10), eliminado_en: null }, // terminado
    { id: 'r4', conductor_id: 'c3', vehiculo_id: null, fecha_inicio: hace(60 * 20), fecha_fin: null, eliminado_en: null }, // abandonado
  );
  p.tablas.incidentes.push({ id: 'i1', recorrido_id: 'r1', tipo: 'frenada_brusca' });
  return p;
}

const PUNTOS = [
  { recorrido_id: 'r1', lat: 8.23, lng: -73.35, velocidad: 30, timestamp: hace(5) },
  { recorrido_id: 'r1', lat: 8.24, lng: -73.36, velocidad: 42, timestamp: hace(0.5) },
  { recorrido_id: 'r2', lat: 8.25, lng: -73.37, velocidad: 0, timestamp: hace(6) },
];

test('mapa en vivo: permisos, viajes abiertos, última ubicación y alcance por flota', async () => {
  const p = preparar();
  let pedidos = null;
  const puntosRecientes = async (_prisma, ids) => { pedidos = ids; return PUNTOS.filter((x) => ids.includes(x.recorrido_id)); };
  const app = crearApp(crearRutasEnVivo({ prisma: p, verificarToken, verificarRol, flotaDelUsuario, puntosRecientes, ahora: () => AHORA }));
  const { url, cerrar } = await levantar(app);
  try {
    assert.equal((await pedir(url, '/flota/en-vivo')).status, 401);
    assert.equal((await pedir(url, '/flota/en-vivo', { token: token('conductor') })).status, 403);

    const r = await pedir(url, '/flota/en-vivo', { token: token('administrador') });
    assert.equal(r.status, 200);
    const nombres = r.json.conductores.map((c) => c.conductor).sort();
    assert.deepEqual(nombres, ['Carla', 'Diego'], 'solo viajes abiertos y recientes');
    assert.deepEqual(pedidos.sort(), ['r1', 'r2']);
    const carla = r.json.conductores.find((c) => c.conductor === 'Carla');
    assert.equal(carla.vehiculo, 'moto ABC12D');
    assert.deepEqual([carla.ultima.lat, carla.ultima.lng, carla.ultima.velocidad], [8.24, -73.36, 42]);
    assert.equal(carla.estado, 'en_movimiento');
    assert.equal(carla.incidentes, 1);
    assert.equal(carla.ruta.length, 2);
    const diego = r.json.conductores.find((c) => c.conductor === 'Diego');
    assert.equal(diego.estado, 'sin_senal', 'más de 2 minutos sin datos');

    for (const rol of ['gerente', 'supervisor']) {
      const f = await pedir(url, '/flota/en-vivo', { token: token(rol, NORTE) });
      assert.equal(f.status, 200);
      assert.deepEqual(f.json.conductores.map((c) => c.conductor), ['Carla'], `${rol} con flota solo ve la suya`);
    }
  } finally {
    await cerrar();
  }
});
