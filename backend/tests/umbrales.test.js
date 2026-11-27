// H26 #8 / US-22 — umbrales de /lecturas configurables y validación de rangos.
// H26 #10 — los errores 500 no exponen detalles internos en producción.
const test = require('node:test');
const assert = require('node:assert/strict');
const { crearFakePrisma } = require('./fakePrisma');
const {
  POR_DEFECTO, obtenerUmbralesLectura, limpiarCacheUmbrales, clasificarFrenada, clasificarAceleracion, validarRangoUmbral,
} = require('../src/umbralesLectura');
const { responderError } = require('../src/manejarError');

test('la frenada se clasifica con los umbrales por defecto (-3 bajo, -4.5 medio, -6 alto)', () => {
  assert.equal(clasificarFrenada(-2, POR_DEFECTO), null);
  assert.equal(clasificarFrenada(-3, POR_DEFECTO), 'bajo');
  assert.equal(clasificarFrenada(-5, POR_DEFECTO), 'medio');
  assert.equal(clasificarFrenada(-6, POR_DEFECTO), 'alto');
  assert.equal(clasificarFrenada(undefined, POR_DEFECTO), null);
});

test('la aceleración repentina usa los mismos umbrales en positivo (+3 bajo, +4.5 medio, +6 alto)', () => {
  assert.equal(clasificarAceleracion(1, POR_DEFECTO), null);
  assert.equal(clasificarAceleracion(3, POR_DEFECTO), 'bajo');
  assert.equal(clasificarAceleracion(5, POR_DEFECTO), 'medio');
  assert.equal(clasificarAceleracion(6.2, POR_DEFECTO), 'alto');
  assert.equal(clasificarAceleracion(-7, POR_DEFECTO), null);
});

test('los umbrales se leen de la configuración y la caché se vacía al guardar', async () => {
  limpiarCacheUmbrales();
  const prisma = crearFakePrisma();
  prisma.tablas.configuraciones_umbral.push({ clave: 'UMBRAL_FRENADA_BRUSCA', valor: -2 });
  const u1 = await obtenerUmbralesLectura(prisma, 1000);
  assert.equal(u1.UMBRAL_FRENADA_BRUSCA, -2);
  assert.equal(u1.LIMITE_VELOCIDAD, 80);

  prisma.tablas.configuraciones_umbral[0].valor = -4;
  assert.equal((await obtenerUmbralesLectura(prisma, 2000)).UMBRAL_FRENADA_BRUSCA, -2, 'dentro de los 60 s usa la caché');
  limpiarCacheUmbrales();
  assert.equal((await obtenerUmbralesLectura(prisma, 3000)).UMBRAL_FRENADA_BRUSCA, -4);
  limpiarCacheUmbrales();
});

test('si la base falla se usan los valores por defecto', async () => {
  limpiarCacheUmbrales();
  const prisma = { configuraciones_umbral: { findMany: async () => { throw new Error('sin conexión'); } } };
  assert.deepEqual(await obtenerUmbralesLectura(prisma), POR_DEFECTO);
  limpiarCacheUmbrales();
});

test('validarRangoUmbral rechaza valores fuera del rango de la pantalla', () => {
  assert.equal(validarRangoUmbral('LIMITE_VELOCIDAD', 80), null);
  assert.match(validarRangoUmbral('LIMITE_VELOCIDAD', 500), /entre 10 y 200/);
  assert.match(validarRangoUmbral('UMBRAL_FRENADA_ALTO', 1), /entre -20 y -2/);
  assert.equal(validarRangoUmbral('CLAVE_DESCONOCIDA', 999), null);
});

test('en producción el 500 no muestra el mensaje interno del error', () => {
  const anterior = process.env.NODE_ENV;
  const respuesta = (entorno) => {
    process.env.NODE_ENV = entorno;
    const r = { req: { method: 'GET', originalUrl: '/x' }, headersSent: false, codigo: null, cuerpo: null };
    r.status = (c) => { r.codigo = c; return r; };
    r.json = (j) => { r.cuerpo = j; return r; };
    responderError(r, new Error('relation "usuarios" does not exist'));
    return r;
  };
  try {
    const prod = respuesta('production');
    assert.equal(prod.codigo, 500);
    assert.ok(!JSON.stringify(prod.cuerpo).includes('usuarios'));
    const dev = respuesta('test');
    assert.match(dev.cuerpo.detalle, /usuarios/);
  } finally {
    process.env.NODE_ENV = anterior;
  }
});
