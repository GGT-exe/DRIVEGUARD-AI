// US-19 — el administrador crea usuarios con su rol, cambia roles y desactiva; nadie más puede.
const test = require('node:test');
const assert = require('node:assert/strict');
const { crearFakePrisma } = require('./fakePrisma');
const { levantar, crearApp, tokenDe, pedir } = require('./helpers');
const { verificarToken } = require('../src/middlewareAuth');
const { verificarRol } = require('../src/middlewareRol');
const { crearRutasUsuarios } = require('../src/rutasUsuarios');

const ADMIN_ID = '11111111-1111-4111-8111-111111111111';

async function conServidor(fn) {
  const prisma = crearFakePrisma();
  const { url, cerrar } = await levantar(crearApp(crearRutasUsuarios({ prisma, verificarToken, verificarRol })));
  try {
    await fn(url, prisma);
  } finally {
    await cerrar();
  }
}

const nuevo = (extra = {}) => ({ nombre: 'Gina Gerente', correo: 'gina@empresa.co', contrasena: 'Segura123!', rol: 'gerente', ...extra });

test('el administrador crea un gerente con su rol (el registro público no podía)', async () => {
  await conServidor(async (url, prisma) => {
    const r = await pedir(url, '/usuarios', { metodo: 'POST', token: tokenDe('administrador'), cuerpo: nuevo() });
    assert.equal(r.status, 201);
    assert.equal(r.json.rol, 'gerente');
    assert.equal(r.json.contrasena_hash, undefined);
    assert.ok(prisma.tablas.usuarios[0].contrasena_hash.startsWith('$2'));
    assert.ok(prisma.tablas.auditoria.some((a) => a.accion === 'crear_usuario' && /gerente/.test(a.detalle)));

    assert.equal((await pedir(url, '/usuarios', { metodo: 'POST', token: tokenDe('administrador'), cuerpo: nuevo() })).status, 409);
  });
});

test('validaciones al crear: rol, correo y contraseña; y solo el administrador puede', async () => {
  await conServidor(async (url) => {
    const admin = tokenDe('administrador');
    assert.equal((await pedir(url, '/usuarios', { metodo: 'POST', token: tokenDe('gerente'), cuerpo: nuevo() })).status, 403);
    assert.equal((await pedir(url, '/usuarios', { metodo: 'POST', cuerpo: nuevo() })).status, 401);
    assert.equal((await pedir(url, '/usuarios', { metodo: 'POST', token: admin, cuerpo: nuevo({ rol: 'dios' }) })).status, 400);
    assert.equal((await pedir(url, '/usuarios', { metodo: 'POST', token: admin, cuerpo: nuevo({ correo: 'no-es-correo' }) })).status, 400);
    assert.equal((await pedir(url, '/usuarios', { metodo: 'POST', token: admin, cuerpo: nuevo({ contrasena: 'corta' }) })).status, 400);
  });
});

test('crear un conductor también crea su ficha de conductor', async () => {
  await conServidor(async (url, prisma) => {
    const r = await pedir(url, '/usuarios', { metodo: 'POST', token: tokenDe('administrador'), cuerpo: nuevo({ correo: 'carlos@empresa.co', rol: 'conductor' }) });
    assert.equal(r.status, 201);
    assert.equal(prisma.tablas.conductores.length, 1);
  });
});

test('cambiar rol y desactivar queda auditado; el admin no puede bloquearse a sí mismo', async () => {
  await conServidor(async (url, prisma) => {
    const admin = tokenDe('administrador', ADMIN_ID);
    const creado = (await pedir(url, '/usuarios', { metodo: 'POST', token: admin, cuerpo: nuevo({ rol: 'supervisor' }) })).json;

    const rol = await pedir(url, `/usuarios/${creado.id}`, { metodo: 'PUT', token: admin, cuerpo: { rol: 'gerente' } });
    assert.equal(rol.status, 200);
    assert.equal(rol.json.rol, 'gerente');

    const off = await pedir(url, `/usuarios/${creado.id}`, { metodo: 'PUT', token: admin, cuerpo: { activo: false } });
    assert.equal(off.json.activo, false);
    const acciones = prisma.tablas.auditoria.map((a) => a.accion);
    assert.ok(acciones.includes('cambio_rol') && acciones.includes('desactivar_usuario'));

    prisma.tablas.usuarios.push({ id: ADMIN_ID, nombre: 'Yo', correo: 'yo@empresa.co', rol: 'administrador', activo: true });
    assert.equal((await pedir(url, `/usuarios/${ADMIN_ID}`, { metodo: 'PUT', token: admin, cuerpo: { activo: false } })).status, 400);
    assert.equal((await pedir(url, `/usuarios/${ADMIN_ID}`, { metodo: 'PUT', token: admin, cuerpo: { rol: 'gerente' } })).status, 400);

    assert.equal((await pedir(url, `/usuarios/${creado.id}`, { metodo: 'PUT', token: tokenDe('gerente'), cuerpo: { rol: 'administrador' } })).status, 403);
    assert.equal((await pedir(url, `/usuarios/${creado.id}`, { metodo: 'PUT', token: admin, cuerpo: { activo: 'no' } })).status, 400);
  });
});
