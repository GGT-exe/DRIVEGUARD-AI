// US-32 / US-38 / US-33 — clasificación de riesgo con Gemini y respaldo local.
const test = require('node:test');
const assert = require('node:assert/strict');
const { crearFakePrisma } = require('./fakePrisma');
const ia = require('../src/iaRiesgo');

const REC = 'a1111111-1111-4111-8111-111111111111';

async function recorrido({ normales = 10, frenadas = 0, excesos = 0, incidentesAltos = 0 } = {}) {
  const prisma = crearFakePrisma();
  for (let i = 0; i < normales; i++) await prisma.lecturas_sensor.create({ data: { recorrido_id: REC, velocidad: 50, aceleracion: 0 } });
  for (let i = 0; i < frenadas; i++) await prisma.lecturas_sensor.create({ data: { recorrido_id: REC, velocidad: 60, aceleracion: -6 } });
  for (let i = 0; i < excesos; i++) await prisma.lecturas_sensor.create({ data: { recorrido_id: REC, velocidad: 110, aceleracion: 0 } });
  for (let i = 0; i < incidentesAltos; i++) await prisma.incidentes.create({ data: { recorrido_id: REC, tipo: 'frenada_brusca', nivel_riesgo: 'alto' } });
  return prisma;
}

function respuestaGemini(obj, status = 200) {
  return async () => ({
    ok: status === 200,
    status,
    text: async () => JSON.stringify(obj),
    json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] }),
  });
}

test.beforeEach(() => {
  ia.limpiarCacheIa();
  delete process.env.GEMINI_API_KEY;
  delete process.env.IA_PROVEEDOR;
  delete process.env.GEMINI_MAX_POR_MINUTO;
});

test('el modelo local v2 distingue un recorrido prudente de uno riesgoso', () => {
  const prudente = ia.clasificarConModelo({ total_lecturas: 100, excesos_velocidad: 0, frenadas_bruscas: 0, velocidad_media: 50, velocidad_max: 70, aceleracion_min: -1.5, total_incidentes: 0, incidentes_altos: 0 });
  const riesgoso = ia.clasificarConModelo({ total_lecturas: 100, excesos_velocidad: 35, frenadas_bruscas: 12, velocidad_media: 88, velocidad_max: 135, aceleracion_min: -7.5, total_incidentes: 4, incidentes_altos: 3 });
  assert.equal(prudente.riesgoso, false);
  assert.equal(riesgoso.riesgoso, true);
  assert.equal(riesgoso.fuente, 'modelo_local');
  assert.ok(riesgoso.confianza > 0.5 && riesgoso.confianza <= 1);
  assert.ok(prudente.nivel_seguridad > riesgoso.nivel_seguridad);
});

test('la fórmula (v1) se conserva para poder volver atrás', () => {
  const r = ia.clasificarConFormula({ excesos_velocidad: 0, frenadas_bruscas: 6, total_incidentes: 6 });
  assert.equal(r.nivel_seguridad, 40);
  assert.equal(r.riesgoso, true);
  assert.equal(r.confianza, null);
});

test('valida y normaliza la respuesta de Gemini', () => {
  const r = ia.validarRespuestaGemini({ riesgoso: true, nivel_riesgo: 'extremo', nivel_seguridad: 130, confianza: 87, explicacion: 'x' });
  assert.deepEqual(r, { riesgoso: true, nivel_riesgo: 'medio', nivel_seguridad: 100, confianza: 0.87, explicacion: 'x' });
  assert.throws(() => ia.validarRespuestaGemini({ nivel_riesgo: 'alto' }));
});

test('sin GEMINI_API_KEY usa el modelo local (auto) y guarda la clasificación', async () => {
  const prisma = await recorrido({ frenadas: 2 });
  const r = await ia.clasificarRecorrido(prisma, REC);
  assert.equal(r.fuente, 'modelo_local');
  assert.equal(r.respaldo, false);
  await new Promise((res) => setImmediate(res));
  assert.equal(prisma.tablas.clasificaciones_ia.length, 1);
});

test('con GEMINI_API_KEY usa Gemini y envía la clave en la cabecera, no en la URL', async () => {
  process.env.GEMINI_API_KEY = 'clave-de-prueba';
  const prisma = await recorrido({ frenadas: 3, incidentesAltos: 1 });
  let llamada;
  const fetchImpl = async (url, opciones) => {
    llamada = { url, opciones };
    return respuestaGemini({ riesgoso: true, nivel_riesgo: 'alto', nivel_seguridad: 35, confianza: 0.9, explicacion: 'Frenadas fuertes repetidas.' })();
  };
  const r = await ia.clasificarRecorrido(prisma, REC, { fetchImpl });
  assert.equal(r.fuente, 'gemini');
  assert.equal(r.riesgoso, true);
  assert.equal(r.confianza, 0.9);
  assert.equal(r.respaldo, false);
  assert.ok(!llamada.url.includes('clave-de-prueba'));
  assert.equal(llamada.opciones.headers['x-goog-api-key'], 'clave-de-prueba');
  const cuerpo = JSON.parse(llamada.opciones.body);
  assert.equal(cuerpo.generationConfig.responseMimeType, 'application/json');
  assert.match(cuerpo.contents[0].parts[0].text, /Frenadas bruscas/);
});

test('si Gemini falla se usa el modelo local y se marca como respaldo', async () => {
  process.env.GEMINI_API_KEY = 'clave-de-prueba';
  const prisma = await recorrido();
  const r = await ia.clasificarRecorrido(prisma, REC, { fetchImpl: respuestaGemini({ error: 'cuota' }, 429) });
  assert.equal(r.fuente, 'modelo_local');
  assert.equal(r.respaldo, true);
  assert.match(r.motivo, /429/);
});

test('respeta el límite de llamadas por minuto a Gemini', async () => {
  process.env.GEMINI_API_KEY = 'clave-de-prueba';
  process.env.GEMINI_MAX_POR_MINUTO = '1';
  const prisma = await recorrido();
  let llamadas = 0;
  const fetchImpl = async () => { llamadas++; return respuestaGemini({ riesgoso: false, nivel_riesgo: 'bajo', nivel_seguridad: 90, confianza: 0.8, explicacion: 'ok' })(); };
  await ia.clasificarRecorrido(prisma, REC, { fetchImpl });
  ia.limpiarCacheIa(); // fuerza una segunda clasificación…
  process.env.GEMINI_MAX_POR_MINUTO = '1';
  await ia.clasificarRecorrido(prisma, REC, { fetchImpl, ahora: Date.now() });
  const tercera = await ia.clasificarRecorrido(prisma, 'b1111111-1111-4111-8111-111111111111', { fetchImpl });
  assert.equal(tercera.motivo, 'limite_por_minuto_gemini');
  assert.equal(tercera.fuente, 'modelo_local');
  assert.equal(llamadas, 2);
});

test('la caché evita volver a llamar si el recorrido no cambió', async () => {
  process.env.GEMINI_API_KEY = 'clave-de-prueba';
  const prisma = await recorrido();
  let llamadas = 0;
  const fetchImpl = async () => { llamadas++; return respuestaGemini({ riesgoso: false, nivel_riesgo: 'bajo', nivel_seguridad: 92, confianza: 0.8, explicacion: 'ok' })(); };
  await ia.clasificarRecorrido(prisma, REC, { fetchImpl });
  const segunda = await ia.clasificarRecorrido(prisma, REC, { fetchImpl });
  assert.equal(llamadas, 1);
  assert.equal(segunda.en_cache, true);
  // llega una lectura nueva: se vuelve a clasificar
  await prisma.lecturas_sensor.create({ data: { recorrido_id: REC, velocidad: 120, aceleracion: -7 } });
  await ia.clasificarRecorrido(prisma, REC, { fetchImpl });
  assert.equal(llamadas, 2);
});

test('IA_PROVEEDOR=formula vuelve al modelo anterior sin llamar a Gemini', async () => {
  process.env.GEMINI_API_KEY = 'clave-de-prueba';
  process.env.IA_PROVEEDOR = 'formula';
  const prisma = await recorrido({ frenadas: 6 });
  const r = await ia.clasificarRecorrido(prisma, REC, { fetchImpl: async () => { throw new Error('no debería llamar'); } });
  assert.equal(r.fuente, 'formula');
  assert.equal(r.nivel_seguridad, 40);
});
