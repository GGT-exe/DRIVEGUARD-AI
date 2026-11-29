// Asistente IA: resumen de la flota por rol y preguntas (Gemini y respaldo con los datos).
const test = require('node:test');
const assert = require('node:assert/strict');
const { crearFakePrisma } = require('./fakePrisma');
const { levantar, crearApp, tokenDe, pedir } = require('./helpers');
const { verificarToken } = require('../src/middlewareAuth');
const { crearRutasAsistente, responderConDatos } = require('../src/asistenteIa');
const jwt = require('jsonwebtoken');

const F1 = 'f1111111-1111-4111-8111-111111111111';
const F2 = 'f2222222-2222-4222-8222-222222222222';
const ANA = 'c1111111-1111-4111-8111-111111111111';
const BETO = 'c2222222-2222-4222-8222-222222222222';
const CARLOS = 'c3333333-3333-4333-8333-333333333333';
const hace = (dias) => new Date(Date.now() - dias * 86400000);

function sembrar() {
  const prisma = crearFakePrisma();
  const t = prisma.tablas;
  t.flotas.push({ id: F1, nombre: 'Norte' }, { id: F2, nombre: 'Sur' });
  t.conductores.push(
    { id: ANA, nombre: 'Ana', correo: 'ana@test.co', flota_id: F1 },
    { id: BETO, nombre: 'Beto', correo: 'beto@test.co', flota_id: F1 },
    { id: CARLOS, nombre: 'Carlos', correo: 'carlos@test.co', flota_id: F2 },
  );
  const viaje = (id, conductor, dias, lecturas, incidentes) => {
    t.recorridos.push({ id, conductor_id: conductor, fecha_inicio: hace(dias) });
    for (const l of lecturas) t.lecturas_sensor.push({ id: `${id}-${t.lecturas_sensor.length}`, recorrido_id: id, ...l, timestamp: hace(dias) });
    for (const [tipo, nivel, d] of incidentes) t.incidentes.push({ id: `${id}-i${t.incidentes.length}`, recorrido_id: id, tipo, nivel_riesgo: nivel, fecha: hace(d ?? dias) });
  };
  // Beto conduce mal (frenadas y excesos), Ana bien, Carlos en otra flota.
  viaje('r1', BETO, 2, [{ velocidad: 95, aceleracion: -7 }, { velocidad: 90, aceleracion: -6 }, { velocidad: 50, aceleracion: 0 }],
    [['frenada_brusca', 'alto'], ['frenada_brusca', 'alto'], ['exceso_velocidad', 'medio']]);
  viaje('r2', BETO, 10, [{ velocidad: 60, aceleracion: -5 }], [['frenada_brusca', 'medio']]);
  viaje('r3', ANA, 3, [{ velocidad: 40, aceleracion: 0 }, { velocidad: 45, aceleracion: 0.5 }], []);
  viaje('r4', CARLOS, 1, [{ velocidad: 120, aceleracion: 0 }], [['exceso_velocidad', 'alto']]);
  viaje('r-viejo', ANA, 60, [{ velocidad: 30, aceleracion: -9 }], [['frenada_brusca', 'alto']]); // fuera de los 30 días
  return prisma;
}

const tokenCon = (datos) => jwt.sign({ id: '11111111-1111-4111-8111-111111111111', ...datos }, process.env.JWT_SECRET, { expiresIn: '1h' });

async function conServidor(fn, { fetchImpl } = {}) {
  const prisma = sembrar();
  const srv = await levantar(crearApp(crearRutasAsistente({ prisma, verificarToken, fetchImpl })));
  try {
    await fn(srv.url, prisma);
  } finally {
    await srv.cerrar();
  }
}

test('el administrador ve todas las flotas: ranking, eventos por tipo y tendencia de los últimos 30 días', async () => {
  await conServidor(async (url) => {
    const r = await pedir(url, '/ia/resumen-flota', { token: tokenDe('administrador') });
    assert.equal(r.status, 200);
    assert.equal(r.json.alcance, 'todas');
    assert.equal(r.json.recorridos, 4, 'el recorrido de hace 60 días no cuenta');
    assert.equal(r.json.eventos, 5);
    assert.equal(r.json.eventos_por_tipo.frenada_brusca, 3);
    assert.equal(r.json.ranking[0].conductor, 'Beto');
    assert.equal(r.json.tendencia.ultimos_7_dias, 4);
    assert.equal(r.json.tendencia.semana_anterior, 1);
    assert.equal(r.json.tendencia.estado, 'empeora');
  });
});

test('un supervisor de la flota Norte solo ve su flota', async () => {
  await conServidor(async (url) => {
    const r = await pedir(url, '/ia/resumen-flota', { token: tokenCon({ rol: 'supervisor', flota_id: F1, correo: 's@test.co' }) });
    assert.equal(r.json.alcance, 'flota');
    assert.match(r.json.descripcion, /Norte/);
    assert.ok(!r.json.ranking.some((x) => x.conductor === 'Carlos'));
    assert.equal(r.json.recorridos, 3);
  });
});

test('el conductor solo ve sus propios viajes', async () => {
  await conServidor(async (url) => {
    const r = await pedir(url, '/ia/resumen-flota', { token: tokenCon({ rol: 'conductor', correo: 'beto@test.co' }) });
    assert.equal(r.json.alcance, 'conductor');
    assert.equal(r.json.recorridos, 2);
    assert.deepEqual(r.json.ranking.map((x) => x.conductor), ['Beto']);
  });
});

test('sin Gemini responde con los datos: quién tiene más riesgo, frenadas y recomendaciones', async () => {
  delete process.env.GEMINI_API_KEY;
  await conServidor(async (url) => {
    const admin = tokenDe('administrador');
    const riesgo = await pedir(url, '/ia/preguntar', { metodo: 'POST', token: admin, cuerpo: { pregunta: '¿Quién es el conductor más riesgoso?' } });
    assert.equal(riesgo.status, 200);
    assert.equal(riesgo.json.fuente, 'datos');
    assert.match(riesgo.json.respuesta, /Beto/);

    const frenadas = await pedir(url, '/ia/preguntar', { metodo: 'POST', token: admin, cuerpo: { pregunta: 'cuantas frenadas hubo' } });
    assert.match(frenadas.json.respuesta, /3 frenadas bruscas/);

    const consejo = await pedir(url, '/ia/preguntar', { metodo: 'POST', token: admin, cuerpo: { pregunta: '¿Qué recomiendas para mejorar?' } });
    assert.match(consejo.json.respuesta, /Recomendaciones/);

    const general = await pedir(url, '/ia/preguntar', { metodo: 'POST', token: admin, cuerpo: { pregunta: 'hola' } });
    assert.match(general.json.respuesta, /Resumen de todas las flotas/);
  });
});

test('con Gemini envía los datos y la pregunta (clave en la cabecera) y devuelve su respuesta', async () => {
  process.env.GEMINI_API_KEY = 'clave-de-prueba';
  const llamadas = [];
  const fetchImpl = async (u, op) => {
    llamadas.push({ u, op });
    return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: 'Beto concentra las frenadas bruscas.' }] } }] }) };
  };
  try {
    await conServidor(async (url) => {
      const r = await pedir(url, '/ia/preguntar', { metodo: 'POST', token: tokenDe('administrador'), cuerpo: { pregunta: '¿Cómo va la flota?' } });
      assert.equal(r.json.fuente, 'gemini');
      assert.equal(r.json.respuesta, 'Beto concentra las frenadas bruscas.');
      assert.equal(llamadas[0].op.headers['x-goog-api-key'], 'clave-de-prueba');
      assert.ok(!llamadas[0].u.includes('clave-de-prueba'), 'la clave no va en la URL');
      const prompt = JSON.parse(llamadas[0].op.body).contents[0].parts[0].text;
      assert.match(prompt, /¿Cómo va la flota\?/);
      assert.match(prompt, /"conductor":"Beto"/);
      assert.ok(!prompt.includes('beto@test.co'), 'no se envían correos a Gemini');
    }, { fetchImpl });
  } finally {
    delete process.env.GEMINI_API_KEY;
  }
});

test('si Gemini falla, responde con los datos e indica el motivo', async () => {
  process.env.GEMINI_API_KEY = 'clave-de-prueba';
  const fetchImpl = async () => ({ ok: false, status: 503, json: async () => ({}) });
  try {
    await conServidor(async (url) => {
      const r = await pedir(url, '/ia/preguntar', { metodo: 'POST', token: tokenDe('administrador'), cuerpo: { pregunta: 'resumen' } });
      assert.equal(r.json.fuente, 'datos');
      assert.match(r.json.motivo, /503/);
    }, { fetchImpl });
  } finally {
    delete process.env.GEMINI_API_KEY;
  }
});

test('pide razonamiento bajo a Gemini y, si el modelo no lo acepta, reintenta sin él', async () => {
  process.env.GEMINI_API_KEY = 'clave-de-prueba';
  const cuerpos = [];
  const fetchImpl = async (u, op) => {
    const cuerpo = JSON.parse(op.body);
    cuerpos.push(cuerpo);
    if (cuerpo.generationConfig.thinkingConfig) {
      return { ok: false, status: 400, text: async () => '{"error":{"message":"thinking_level is not supported by this model"}}' };
    }
    return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: 'pensando…', thought: true }, { text: 'Todo en orden.' }] } }] }) };
  };
  try {
    await conServidor(async (url) => {
      const r = await pedir(url, '/ia/preguntar', { metodo: 'POST', token: tokenDe('administrador'), cuerpo: { pregunta: 'resumen' } });
      assert.equal(r.json.fuente, 'gemini');
      assert.equal(r.json.respuesta, 'Todo en orden.', 'no muestra el razonamiento del modelo');
      assert.deepEqual(cuerpos[0].generationConfig.thinkingConfig, { thinkingLevel: 'low' });
      assert.equal(cuerpos[1].generationConfig.thinkingConfig, undefined);
      assert.equal(cuerpos.length, 2);
    }, { fetchImpl });

    process.env.GEMINI_THINKING = 'off';
    cuerpos.length = 0;
    await conServidor(async (url) => {
      await pedir(url, '/ia/preguntar', { metodo: 'POST', token: tokenDe('administrador'), cuerpo: { pregunta: 'resumen' } });
      assert.equal(cuerpos.length, 1, 'con GEMINI_THINKING=off no se envía el ajuste');
      assert.equal(cuerpos[0].generationConfig.thinkingConfig, undefined);
    }, { fetchImpl });
  } finally {
    delete process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_THINKING;
  }
});

test('validaciones: pregunta vacía, demasiado larga y sin sesión', async () => {
  await conServidor(async (url) => {
    const admin = tokenDe('administrador');
    assert.equal((await pedir(url, '/ia/preguntar', { metodo: 'POST', token: admin, cuerpo: { pregunta: '  ' } })).status, 400);
    assert.equal((await pedir(url, '/ia/preguntar', { metodo: 'POST', token: admin, cuerpo: { pregunta: 'x'.repeat(501) } })).status, 400);
    assert.equal((await pedir(url, '/ia/preguntar', { metodo: 'POST', cuerpo: { pregunta: 'hola' } })).status, 401);
  });
});

test('un conductor sin viajes recibe una respuesta útil', () => {
  const r = responderConDatos('¿cómo voy?', { alcance: 'conductor', recorridos: 0, descripcion: 'tus viajes' });
  assert.match(r, /Mi viaje/);
});
