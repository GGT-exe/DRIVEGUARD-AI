// Modo conductor desde el celular: iniciar/finalizar viaje, lecturas con GPS,
// exceso de velocidad y alerta en vivo al conductor identificado por su token.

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
const { io } = require('socket.io-client');
const { crearFakePrisma } = require('./fakePrisma');
const { pedir, esperar } = require('./helpers');
const { hashPassword } = require('../src/auth');

const fake = crearFakePrisma();
const ruta = require.resolve('@prisma/client');
require.cache[ruta] = {
  id: ruta, filename: ruta, loaded: true,
  exports: { PrismaClient: function PrismaClient() { return fake; } },
};

const { server } = require('../src/server');
const { cruzaLimiteVelocidad, coordenadasValidas } = require('../src/rutasViaje');
const { fotoValida } = require('../src/rutasFotos');

let url;
let tokenConductor;
const OTRO_REC = 'b9999999-9999-4999-8999-999999999999';

test.before(async () => {
  if (!server.listening) await once(server, 'listening');
  url = `http://127.0.0.1:${server.address().port}`;
  const hash = await hashPassword('Clave123!');
  await fake.usuarios.create({ data: { nombre: 'Sara Supervisora', correo: 'sara@test.co', rol: 'supervisor', contrasena_hash: hash, activo: true } });
  await fake.configuraciones_umbral.create({ data: { clave: 'UMBRAL_FRENADA_BRUSCA', valor: -3 } });
  fake.tablas.recorridos.push({ id: OTRO_REC, conductor_id: 'c0000000-0000-4000-8000-000000000000', fecha_inicio: new Date(), fecha_fin: null });

  assert.equal((await pedir(url, '/registro', { metodo: 'POST', cuerpo: { nombre: 'Carla Conductora', correo: 'carla@test.co', contrasena: 'Clave123!' } })).status, 201);
  tokenConductor = (await pedir(url, '/login', { metodo: 'POST', cuerpo: { correo: 'carla@test.co', contrasena: 'Clave123!' } })).json.token;
});

test.after(() => { server.close(); });

const lecturaDe = (recorrido_id, cuerpo) => pedir(url, '/lecturas', { metodo: 'POST', token: tokenConductor, cuerpo: { recorrido_id, ...cuerpo } });

test('el conductor inicia un viaje y, si ya tiene uno abierto, lo retoma', async () => {
  const r = await pedir(url, '/viajes/iniciar', { metodo: 'POST', token: tokenConductor });
  assert.equal(r.status, 201);
  assert.ok(r.json.recorrido.id);
  const otra = await pedir(url, '/viajes/iniciar', { metodo: 'POST', token: tokenConductor });
  assert.equal(otra.json.retomado, true);
  assert.equal(otra.json.recorrido.id, r.json.recorrido.id);
  assert.equal((await pedir(url, '/viajes/actual', { token: tokenConductor })).json.recorrido.id, r.json.recorrido.id);
});

test('un supervisor no puede iniciar viajes y sin sesión responde 401', async () => {
  const sara = (await pedir(url, '/login', { metodo: 'POST', cuerpo: { correo: 'sara@test.co', contrasena: 'Clave123!' } })).json.token;
  assert.equal((await pedir(url, '/viajes/iniciar', { metodo: 'POST', token: sara })).status, 403);
  assert.equal((await pedir(url, '/viajes/iniciar', { metodo: 'POST' })).status, 401);
});

test('lecturas del celular: guarda en su recorrido, valida coordenadas y no deja escribir en otro', async () => {
  const rec = (await pedir(url, '/viajes/actual', { token: tokenConductor })).json.recorrido.id;
  assert.equal((await lecturaDe(rec, { velocidad: 30, aceleracion: 0, lat: 7.89, lng: -72.5 })).status, 201);
  assert.equal((await lecturaDe(rec, { velocidad: 30, aceleracion: 0, lat: 200, lng: -72.5 })).status, 400);
  assert.equal((await lecturaDe(OTRO_REC, { velocidad: 30, aceleracion: 0 })).status, 403);
  assert.equal((await pedir(url, '/gps', { metodo: 'POST', token: tokenConductor, cuerpo: { recorrido_id: OTRO_REC, lat: 7.8, lng: -72.5 } })).status, 403);
});

test('la alerta de frenada llega en vivo al conductor que se registró con su token', async () => {
  const rec = (await pedir(url, '/viajes/actual', { token: tokenConductor })).json.recorrido.id;
  const socket = io(url, { transports: ['websocket'] });
  try {
    await once(socket, 'connect');
    socket.emit('registrar_conductor', tokenConductor);
    const [registro] = await once(socket, 'registrado');
    assert.match(registro.sala, /^conductor:/);

    const llega = once(socket, 'alerta');
    await lecturaDe(rec, { velocidad: 40, aceleracion: -6.5, lat: 7.9, lng: -72.51 });
    const [alerta] = await llega;
    assert.equal(alerta.tipo, 'frenada_brusca');
    assert.equal(alerta.severidad, 'grave');
    assert.equal(alerta.lat, 7.9);

    socket.emit('registrar_conductor', 'token-falso');
    const [rechazo] = await once(socket, 'registro_rechazado');
    assert.ok(rechazo.error);
  } finally {
    socket.disconnect();
  }
});

test('exceso de velocidad: un incidente al pasar el límite, no uno por cada lectura', async () => {
  const rec = (await pedir(url, '/viajes/actual', { token: tokenConductor })).json.recorrido.id;
  const excesos = () => fake.tablas.incidentes.filter((i) => i.recorrido_id === rec && i.tipo === 'exceso_velocidad').length;
  for (const v of [70, 95, 100, 98]) await lecturaDe(rec, { velocidad: v, aceleracion: 0 });
  await esperar(30);
  assert.equal(excesos(), 1);
  await lecturaDe(rec, { velocidad: 60, aceleracion: 0 });
  await lecturaDe(rec, { velocidad: 105, aceleracion: 0 });
  assert.equal(excesos(), 2);
  assert.equal(fake.tablas.incidentes.filter((i) => i.tipo === 'exceso_velocidad').at(-1).nivel_riesgo, 'alto');
});

test('US-03: una aceleración repentina del acelerómetro crea incidente y alerta; la conducción normal no', async () => {
  const rec = (await pedir(url, '/viajes/actual', { token: tokenConductor })).json.recorrido.id;
  const arranques = () => fake.tablas.incidentes.filter((i) => i.recorrido_id === rec && i.tipo === 'aceleracion_repentina');
  await lecturaDe(rec, { velocidad: 40, aceleracion: 1.2 });
  assert.equal(arranques().length, 0);
  await lecturaDe(rec, { velocidad: 45, aceleracion: 5 });
  assert.equal(arranques().length, 1);
  assert.equal(arranques()[0].nivel_riesgo, 'medio');
});

const FOTO = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==';

test('US-05: la frenada con foto del celular guarda la foto en el incidente y avisa que la trae', async () => {
  const rec = (await pedir(url, '/viajes/actual', { token: tokenConductor })).json.recorrido.id;
  const socket = io(url, { transports: ['websocket'] });
  try {
    await once(socket, 'connect');
    socket.emit('registrar_conductor', tokenConductor);
    await once(socket, 'registrado');
    const llega = once(socket, 'alerta');
    assert.equal((await lecturaDe(rec, { velocidad: 42, aceleracion: -7, lat: 7.91, lng: -72.5, imagen: FOTO })).status, 201);
    const [alerta] = await llega;
    assert.equal(alerta.con_foto, true);
    const incidente = fake.tablas.incidentes.find((i) => i.id === alerta.incidente_id);
    assert.equal(incidente.imagen_url, FOTO);
  } finally {
    socket.disconnect();
  }

  // Una «foto» que no es imagen no se guarda, pero la lectura y el incidente sí.
  const antes = fake.tablas.incidentes.length;
  assert.equal((await lecturaDe(rec, { velocidad: 40, aceleracion: -7, imagen: 'javascript:alert(1)' })).status, 201);
  assert.equal(fake.tablas.incidentes.length, antes + 1);
  assert.equal(fake.tablas.incidentes.at(-1).imagen_url, null);
});

test('US-05: el exceso de velocidad con foto del celular también la guarda en su incidente', async () => {
  const rec = (await pedir(url, '/viajes/actual', { token: tokenConductor })).json.recorrido.id;
  await lecturaDe(rec, { velocidad: 50, aceleracion: 0 }); // por debajo del límite
  assert.equal((await lecturaDe(rec, { velocidad: 112, aceleracion: 0, imagen: FOTO })).status, 201);
  const exceso = fake.tablas.incidentes.filter((i) => i.recorrido_id === rec && i.tipo === 'exceso_velocidad').at(-1);
  assert.equal(exceso.imagen_url, FOTO);
  assert.equal(exceso.nivel_riesgo, 'alto');
});

test('US-05: lista de emergencias con foto y foto de cada una, con los permisos del historial', async () => {
  // Foto de un incidente de OTRO conductor: Carla no debe verla.
  const ajeno = await fake.incidentes.create({ data: { recorrido_id: OTRO_REC, tipo: 'frenada_brusca', nivel_riesgo: 'alto', imagen_url: FOTO } });

  const lista = await pedir(url, '/incidentes/fotos', { token: tokenConductor });
  assert.equal(lista.status, 200);
  assert.ok(lista.json.length >= 1);
  assert.ok(lista.json.every((i) => i.id !== ajeno.id), 'no ve fotos de otros conductores');
  assert.equal(lista.json[0].conductor, 'Carla Conductora');
  assert.equal(lista.json[0].imagen_url, undefined, 'la lista no trae la imagen');
  assert.ok(lista.json[0].viaje_inicio, 'la foto dice de qué viaje es');
  assert.ok('viaje_fin' in lista.json[0]);

  const propia = await pedir(url, `/incidentes/${lista.json[0].id}/foto`, { token: tokenConductor });
  assert.equal(propia.status, 200);
  assert.equal(propia.json.imagen, FOTO);
  assert.equal((await pedir(url, `/incidentes/${ajeno.id}/foto`, { token: tokenConductor })).status, 403);

  // El supervisor sin flota asignada ve las de toda la flota.
  const sara = (await pedir(url, '/login', { metodo: 'POST', cuerpo: { correo: 'sara@test.co', contrasena: 'Clave123!' } })).json.token;
  const deSara = await pedir(url, '/incidentes/fotos', { token: sara });
  assert.ok(deSara.json.some((i) => i.id === ajeno.id));
  assert.equal((await pedir(url, `/incidentes/${ajeno.id}/foto`, { token: sara })).status, 200);

  assert.equal((await pedir(url, '/incidentes/fotos')).status, 401);
  assert.equal((await pedir(url, '/incidentes/no-es-uuid/foto', { token: sara })).status, 400);
});

test('US-05: fotoValida acepta imágenes en base64 y rechaza lo demás', () => {
  assert.equal(fotoValida(FOTO), FOTO);
  assert.equal(fotoValida('data:image/png;base64,AAA'), 'data:image/png;base64,AAA');
  assert.equal(fotoValida('data:text/html;base64,AAA'), null);
  assert.equal(fotoValida('https://ejemplo.com/foto.jpg'), null);
  assert.equal(fotoValida(42), null);
  assert.equal(fotoValida(`data:image/jpeg;base64,${'A'.repeat(2_000_001)}`), null);
});

test('finalizar cierra el recorrido y el siguiente viaje es uno nuevo', async () => {
  const rec = (await pedir(url, '/viajes/actual', { token: tokenConductor })).json.recorrido.id;
  const fin = await pedir(url, `/viajes/${rec}/finalizar`, { metodo: 'POST', token: tokenConductor });
  assert.equal(fin.status, 200);
  assert.ok(fin.json.recorrido.fecha_fin);
  assert.equal((await pedir(url, '/viajes/actual', { token: tokenConductor })).json.recorrido, null);
  const nuevo = await pedir(url, '/viajes/iniciar', { metodo: 'POST', token: tokenConductor });
  assert.notEqual(nuevo.json.recorrido.id, rec);
  assert.equal((await pedir(url, `/viajes/${OTRO_REC}/finalizar`, { metodo: 'POST', token: tokenConductor })).status, 404);
});

test('«Mis viajes» lista solo los viajes del conductor, con su resumen', async () => {
  const r = await pedir(url, '/viajes', { token: tokenConductor });
  assert.equal(r.status, 200);
  assert.ok(r.json.length >= 2);
  assert.ok(r.json.every((v) => v.id !== OTRO_REC), 'no aparece el recorrido de otro conductor');
  const conIncidentes = r.json.find((v) => v.total_incidentes > 0);
  assert.ok(conIncidentes.por_tipo.frenada_brusca >= 1);
  assert.ok(conIncidentes.lecturas > 0);
  assert.equal(typeof r.json[0].en_curso, 'boolean');
});

test('«Mis viajes»: ocultar un viaje lo saca de la lista sin borrarlo y se puede mostrar de nuevo', async () => {
  const viajes = (await pedir(url, '/viajes', { token: tokenConductor })).json;
  const terminado = viajes.find((v) => !v.en_curso);
  const enCurso = viajes.find((v) => v.en_curso);
  assert.ok(terminado && enCurso);

  const ocultar = await pedir(url, `/viajes/${terminado.id}`, { metodo: 'PATCH', token: tokenConductor, cuerpo: { oculto: true } });
  assert.equal(ocultar.status, 200);
  assert.equal(ocultar.json.oculto, true);
  assert.ok((await pedir(url, '/viajes', { token: tokenConductor })).json.every((v) => v.id !== terminado.id));
  const ocultos = (await pedir(url, '/viajes?ocultos=1', { token: tokenConductor })).json;
  assert.deepEqual(ocultos.map((v) => v.id), [terminado.id]);
  assert.equal(ocultos[0].oculto, true);
  // No se borró: el recorrido y sus incidentes siguen en la base.
  assert.ok(fake.tablas.recorridos.some((r) => r.id === terminado.id));

  // El viaje en curso no se oculta; los datos inválidos y los viajes ajenos tampoco.
  assert.equal((await pedir(url, `/viajes/${enCurso.id}`, { metodo: 'PATCH', token: tokenConductor, cuerpo: { oculto: true } })).status, 409);
  assert.equal((await pedir(url, `/viajes/${terminado.id}`, { metodo: 'PATCH', token: tokenConductor, cuerpo: { oculto: 'si' } })).status, 400);
  assert.equal((await pedir(url, `/viajes/${OTRO_REC}`, { metodo: 'PATCH', token: tokenConductor, cuerpo: { oculto: true } })).status, 404);
  assert.equal((await pedir(url, '/viajes/no-es-uuid', { metodo: 'PATCH', token: tokenConductor, cuerpo: { oculto: true } })).status, 400);

  const mostrar = await pedir(url, `/viajes/${terminado.id}`, { metodo: 'PATCH', token: tokenConductor, cuerpo: { oculto: false } });
  assert.equal(mostrar.json.oculto, false);
  assert.ok((await pedir(url, '/viajes', { token: tokenConductor })).json.some((v) => v.id === terminado.id));
  assert.ok(fake.tablas.auditoria.some((a) => a.accion === 'ocultar_viaje'));
});

test('utilidades: coordenadas y cruce del límite de velocidad', () => {
  assert.deepEqual(coordenadasValidas('7.5', '-72.1'), { lat: 7.5, lng: -72.1 });
  assert.equal(coordenadasValidas(91, 0), null);
  assert.equal(coordenadasValidas(undefined, 0), null);
  assert.equal(cruzaLimiteVelocidad('x', 50, 80), false);
  assert.equal(cruzaLimiteVelocidad('x', 90, 80), true);
  assert.equal(cruzaLimiteVelocidad('x', 95, 80), false);
  assert.equal(cruzaLimiteVelocidad('x', 'rápido', 80), false);
});
