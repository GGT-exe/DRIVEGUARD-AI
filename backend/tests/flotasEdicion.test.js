// Editar y eliminar flotas: administrador y gerente, con motivo, confirmación y auditoría.

const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { crearFakePrisma } = require('./fakePrisma');
const { levantar, crearApp, pedir } = require('./helpers');
const { verificarToken } = require('../src/middlewareAuth');
const { verificarRol } = require('../src/middlewareRol');
const { crearRutasFlotas } = require('../src/rutasFlotas');

const NORTE = 'f1111111-1111-4111-8111-111111111111';
const SUR = 'f2222222-2222-4222-8222-222222222222';
const VACIA = 'f3333333-3333-4333-8333-333333333333';
const token = (id, rol, flota_id = null) => jwt.sign({ id, correo: `${rol}@prueba.test`, rol, flota_id }, process.env.JWT_SECRET || 'secreto-de-prueba');
const ADMIN = token('a0000001-0000-4000-8000-000000000001', 'administrador');
const GERENTE_NORTE = token('a0000002-0000-4000-8000-000000000002', 'gerente', NORTE);
const GERENTE_LIBRE = token('a0000003-0000-4000-8000-000000000003', 'gerente');
const SUPERVISOR = token('a0000004-0000-4000-8000-000000000004', 'supervisor');
const MOTIVO = 'Reorganización de la operación';

function preparar() {
  const p = crearFakePrisma();
  p.tablas.flotas.push(
    { id: NORTE, nombre: 'Norte', descripcion: null },
    { id: SUR, nombre: 'Sur', descripcion: 'Ruta Ocaña–Cúcuta' },
    { id: VACIA, nombre: 'Temporal', descripcion: null },
  );
  p.tablas.usuarios.push(
    { id: 'a0000001-0000-4000-8000-000000000001', nombre: 'Ana Admin', correo: 'administrador@prueba.test', rol: 'administrador', activo: true },
    { id: 'a0000002-0000-4000-8000-000000000002', nombre: 'Gina Gerente', correo: 'gerente@prueba.test', rol: 'gerente', activo: true, flota_id: NORTE },
  );
  p.tablas.conductores.push({ id: 'c1', nombre: 'Carlos', flota_id: SUR });
  return p;
}

test('editar flota: administrador y gerente (el gerente con flota solo la suya), con motivo y auditoría', async () => {
  const p = preparar();
  const { url, cerrar } = await levantar(crearApp(crearRutasFlotas({ prisma: p, verificarToken, verificarRol })));
  try {
    const editar = (id, cuerpo, tok) => pedir(url, `/flotas/${id}`, { metodo: 'PATCH', token: tok, cuerpo });
    assert.equal((await editar(NORTE, { motivo: MOTIVO, nombre: 'Norte 2' })).status, 401);
    assert.equal((await editar(NORTE, { motivo: MOTIVO, nombre: 'Norte 2' }, SUPERVISOR)).status, 403);
    assert.equal((await editar(SUR, { motivo: MOTIVO, nombre: 'Sur 2' }, GERENTE_NORTE)).status, 403, 'otra flota');
    assert.equal((await editar(NORTE, { nombre: 'Norte 2' }, GERENTE_NORTE)).status, 400, 'sin motivo');
    assert.equal((await editar(NORTE, { motivo: MOTIVO, nombre: 'Sur' }, ADMIN)).status, 409, 'nombre repetido');
    assert.equal((await editar(NORTE, { motivo: MOTIVO, nombre: 'Norte' }, ADMIN)).status, 400, 'sin cambios');
    assert.equal((await editar('no-uuid', { motivo: MOTIVO, nombre: 'X' }, ADMIN)).status, 400);
    assert.equal((await editar('f9999999-9999-4999-8999-999999999999', { motivo: MOTIVO, nombre: 'X' }, ADMIN)).status, 404);

    const r = await editar(NORTE, { motivo: MOTIVO, nombre: 'Norte Ocaña', descripcion: 'Flota urbana' }, GERENTE_NORTE);
    assert.equal(r.status, 200);
    assert.equal(r.json.nombre, 'Norte Ocaña');
    const a = p.tablas.auditoria.find((x) => x.accion === 'flota_editada');
    assert.deepEqual(a.antes, { nombre: 'Norte', descripcion: null });
    assert.deepEqual(a.despues, { nombre: 'Norte Ocaña', descripcion: 'Flota urbana' });
    assert.equal(a.motivo, MOTIVO);
    assert.equal(a.rol, 'gerente');
    assert.equal(a.impacto.cuenta.nombre, 'Gina Gerente');
    assert.equal((await editar(SUR, { motivo: MOTIVO, descripcion: 'Ruta larga' }, ADMIN)).status, 200);
  } finally {
    await cerrar();
  }
});

test('eliminar flota: solo vacía, con motivo y el nombre como confirmación; auditada', async () => {
  const p = preparar();
  const { url, cerrar } = await levantar(crearApp(crearRutasFlotas({ prisma: p, verificarToken, verificarRol })));
  try {
    const eliminar = (id, cuerpo, tok) => pedir(url, `/flotas/${id}`, { metodo: 'DELETE', token: tok, cuerpo });
    assert.equal((await eliminar(VACIA, { motivo: MOTIVO, confirmacion: 'Temporal' }, SUPERVISOR)).status, 403);
    assert.equal((await eliminar(VACIA, { motivo: MOTIVO, confirmacion: 'Temporal' }, GERENTE_NORTE)).status, 403, 'no es su flota');
    assert.equal((await eliminar(VACIA, { confirmacion: 'Temporal' }, ADMIN)).status, 400, 'sin motivo');
    const mal = await eliminar(VACIA, { motivo: MOTIVO, confirmacion: 'temporal' }, ADMIN);
    assert.equal(mal.status, 400);
    assert.match(mal.json.error, /Temporal/);

    const llena = await eliminar(SUR, { motivo: MOTIVO, confirmacion: 'Sur' }, ADMIN);
    assert.equal(llena.status, 409, 'con un conductor no se elimina');
    assert.equal(llena.json.conductores, 1);
    assert.ok(p.tablas.flotas.some((f) => f.id === SUR));

    const ok = await eliminar(VACIA, { motivo: MOTIVO, confirmacion: 'Temporal' }, GERENTE_LIBRE);
    assert.equal(ok.status, 200, 'un gerente sin flota asignada puede eliminar una flota vacía');
    assert.ok(!p.tablas.flotas.some((f) => f.id === VACIA));
    const a = p.tablas.auditoria.find((x) => x.accion === 'flota_eliminada');
    assert.deepEqual(a.antes, { nombre: 'Temporal', descripcion: null });
    assert.equal(a.motivo, MOTIVO);
    assert.equal(a.entidad_id, VACIA);
  } finally {
    await cerrar();
  }
});
