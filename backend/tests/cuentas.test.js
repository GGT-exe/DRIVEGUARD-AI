// Registro, login, CORS del dashboard publicado y «¿Olvidaste tu contraseña?».

process.env.JWT_SECRET = 'secreto-de-prueba';
process.env.PORT = '0';
process.env.RATE_LIMIT_DISABLED = '1';
process.env.CORS_ORIGIN = 'http://localhost:5173';
delete process.env.NODE_ENV;
delete process.env.SMTP_HOST;
process.env.IA_PROVEEDOR = 'formula';
process.env.REPORTE_AUTOMATICO_CRON = 'off';

const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { crearFakePrisma } = require('./fakePrisma');
const { pedir, levantar, crearApp, tokenDe } = require('./helpers');
const { hashPassword } = require('../src/auth');

const fake = crearFakePrisma();
const ruta = require.resolve('@prisma/client');
require.cache[ruta] = {
  id: ruta, filename: ruta, loaded: true,
  exports: { PrismaClient: function PrismaClient() { return fake; } },
};

const { server } = require('../src/server');
const { origenPermitido } = require('../src/origenes');
const { crearRutasRecuperacion } = require('../src/rutasRecuperacion');

let url;
test.before(async () => {
  if (!server.listening) await once(server, 'listening');
  url = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => { server.close(); });

const registrar = (cuerpo) => pedir(url, '/registro', { metodo: 'POST', cuerpo });
const login = (correo, contrasena) => pedir(url, '/login', { metodo: 'POST', cuerpo: { correo, contrasena } });

test('registro: valida, guarda el correo en minúsculas y un correo repetido da 409 (antes «Error interno»)', async () => {
  assert.equal((await registrar({ nombre: 'Luis', correo: 'no-es-correo', contrasena: 'Clave123!' })).status, 400);
  assert.equal((await registrar({ nombre: 'Luis', correo: 'luis@test.co', contrasena: 'corta' })).status, 400);

  const r = await registrar({ nombre: 'Luis Lopez', correo: 'Luis@Test.co', contrasena: 'Clave123!' });
  assert.equal(r.status, 201);
  assert.equal(fake.tablas.usuarios.find((u) => u.nombre === 'Luis Lopez').correo, 'luis@test.co');

  const repetido = await registrar({ nombre: 'Otro', correo: 'luis@test.co', contrasena: 'Clave123!' });
  assert.equal(repetido.status, 409);
  assert.match(repetido.json.error, /Ya existe una cuenta/);
});

test('registro con una ficha de conductor que ya existía no falla', async () => {
  fake.tablas.conductores.push({ id: 'c5555555-5555-4555-8555-555555555555', nombre: 'Viejo', correo: 'previo@test.co', contrasena_hash: 'x' });
  assert.equal((await registrar({ nombre: 'Previo', correo: 'previo@test.co', contrasena: 'Clave123!' })).status, 201);
});

test('login acepta el correo con mayúsculas', async () => {
  const r = await login('LUIS@test.CO', 'Clave123!');
  assert.equal(r.status, 200);
  assert.ok(r.json.token);
  assert.equal((await login('luis@test.co', 'mala-clave')).status, 401);
});

test('CORS: el dashboard publicado en Render queda permitido aunque no esté en CORS_ORIGIN', async () => {
  assert.ok(origenPermitido('https://driveguard-ai-4env.onrender.com'));
  assert.ok(origenPermitido('http://localhost:5173'));
  assert.ok(!origenPermitido('https://sitio-cualquiera.com'));
  assert.ok(!origenPermitido('https://driveguard-falso.onrender.com.atacante.com'));
  const r = await fetch(url + '/login', { method: 'OPTIONS', headers: { Origin: 'https://driveguard-ai-4env.onrender.com', 'Access-Control-Request-Method': 'POST' } });
  assert.equal(r.headers.get('access-control-allow-origin'), 'https://driveguard-ai-4env.onrender.com');
});

test('recuperar contraseña: código de 6 dígitos, cambia la contraseña y sirve una sola vez', async () => {
  const generica = await pedir(url, '/recuperar/solicitar', { metodo: 'POST', cuerpo: { correo: 'nadie@test.co' } });
  assert.equal(generica.status, 200);
  assert.equal(generica.json.codigo_desarrollo, undefined, 'una cuenta que no existe no recibe código');

  const s = await pedir(url, '/recuperar/solicitar', { metodo: 'POST', cuerpo: { correo: 'luis@test.co' } });
  assert.equal(s.status, 200);
  assert.equal(s.json.mensaje, generica.json.mensaje, 'misma respuesta exista o no la cuenta');
  const codigo = s.json.codigo_desarrollo; // sin SMTP y fuera de producción
  assert.match(codigo, /^\d{6}$/);
  assert.ok(!JSON.stringify(fake.tablas.recuperaciones_contrasena).includes(`"${codigo}"`), 'el código no se guarda en claro');

  const malo = codigo === '000000' ? '111111' : '000000';
  assert.equal((await pedir(url, '/recuperar/restablecer', { metodo: 'POST', cuerpo: { correo: 'luis@test.co', codigo: malo, nueva_contrasena: 'NuevaClave9' } })).status, 400);
  assert.equal((await pedir(url, '/recuperar/restablecer', { metodo: 'POST', cuerpo: { correo: 'luis@test.co', codigo, nueva_contrasena: 'corta' } })).status, 400);

  const ok = await pedir(url, '/recuperar/restablecer', { metodo: 'POST', cuerpo: { correo: 'luis@test.co', codigo, nueva_contrasena: 'NuevaClave9' } });
  assert.equal(ok.status, 200);
  assert.equal((await login('luis@test.co', 'NuevaClave9')).status, 200);
  assert.equal((await login('luis@test.co', 'Clave123!')).status, 401);
  assert.equal((await pedir(url, '/recuperar/restablecer', { metodo: 'POST', cuerpo: { correo: 'luis@test.co', codigo, nueva_contrasena: 'OtraClave99' } })).status, 400, 'el código no se puede reutilizar');
  assert.ok(fake.tablas.auditoria.some((a) => a.accion === 'restablecer_contrasena'));
});

test('recuperar: a los 5 intentos fallidos el código se bloquea', async () => {
  const s = await pedir(url, '/recuperar/solicitar', { metodo: 'POST', cuerpo: { correo: 'previo@test.co' } });
  const codigo = s.json.codigo_desarrollo;
  const malo = codigo === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) await pedir(url, '/recuperar/restablecer', { metodo: 'POST', cuerpo: { correo: 'previo@test.co', codigo: malo, nueva_contrasena: 'NuevaClave9' } });
  const tarde = await pedir(url, '/recuperar/restablecer', { metodo: 'POST', cuerpo: { correo: 'previo@test.co', codigo, nueva_contrasena: 'NuevaClave9' } });
  assert.equal(tarde.status, 400);
});

test('recuperar en producción sin SMTP responde 503 y explica qué hacer; con SMTP envía el correo', async () => {
  const prisma = crearFakePrisma();
  await prisma.usuarios.create({ data: { nombre: 'Eva', correo: 'eva@test.co', contrasena_hash: await hashPassword('Clave123!'), rol: 'gerente', activo: true } });
  const buscar = (c) => prisma.usuarios.findUnique({ where: { correo: c } });
  const anterior = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    let app = crearApp(crearRutasRecuperacion({ prisma, obtenerTransporte: () => null, buscarUsuarioPorCorreo: buscar }));
    let srv = await levantar(app);
    const sin = await pedir(srv.url, '/recuperar/solicitar', { metodo: 'POST', cuerpo: { correo: 'eva@test.co' } });
    await srv.cerrar();
    assert.equal(sin.status, 503);
    assert.match(sin.json.error, /administrador/);

    const enviados = [];
    app = crearApp(crearRutasRecuperacion({ prisma, obtenerTransporte: () => ({ sendMail: async (m) => enviados.push(m) }), buscarUsuarioPorCorreo: buscar }));
    srv = await levantar(app);
    const con = await pedir(srv.url, '/recuperar/solicitar', { metodo: 'POST', cuerpo: { correo: 'eva@test.co' } });
    await srv.cerrar();
    assert.equal(con.status, 200);
    assert.equal(con.json.codigo_desarrollo, undefined, 'en producción el código solo va por correo');
    assert.equal(enviados[0].to, 'eva@test.co');
    assert.match(enviados[0].text, /\b\d{6}\b/);
  } finally {
    process.env.NODE_ENV = anterior;
  }
});

test('el administrador puede asignar una contraseña nueva a un usuario', async () => {
  const { crearRutasUsuarios } = require('../src/rutasUsuarios');
  const { verificarToken } = require('../src/middlewareAuth');
  const { verificarRol } = require('../src/middlewareRol');
  const prisma = crearFakePrisma();
  const u = await prisma.usuarios.create({ data: { nombre: 'Eva', correo: 'eva@test.co', contrasena_hash: 'x', rol: 'gerente', activo: true } });
  const srv = await levantar(crearApp(crearRutasUsuarios({ prisma, verificarToken, verificarRol })));
  try {
    assert.equal((await pedir(srv.url, `/usuarios/${u.id}`, { metodo: 'PUT', token: tokenDe('administrador'), cuerpo: { contrasena: 'corta' } })).status, 400);
    assert.equal((await pedir(srv.url, `/usuarios/${u.id}`, { metodo: 'PUT', token: tokenDe('administrador'), cuerpo: { contrasena: 'NuevaClave9' } })).status, 200);
    assert.ok(prisma.tablas.usuarios[0].contrasena_hash.startsWith('$2'));
    assert.ok(prisma.tablas.auditoria.some((a) => a.accion === 'restablecer_contrasena_admin'));
  } finally {
    await srv.cerrar();
  }
});
