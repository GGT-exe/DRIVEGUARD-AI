// iaRiesgo.js
// US-38 — Clasificación de riesgo de un recorrido con IA real (Gemini), en lugar
// de la fórmula de parámetros fijos.
// US-32 — Respaldo local: modelo v2 reentrenado (regresión logística exportada
// desde ia/entrenar_modelo.py) y opción de volver al modelo anterior (fórmula).
//
// Orden de uso (IA_PROVEEDOR):
//   auto    (por defecto) Gemini si hay GEMINI_API_KEY; si no, modelo local v2
//   gemini  Gemini; si falla o se pasa del límite → modelo local v2
//   modelo  solo el modelo local v2 (sin llamadas externas)
//   formula modelo anterior v1 (100 - 5·excesos - 10·frenadas). Es el "volver atrás".
//
// Variables: GEMINI_API_KEY, GEMINI_MODEL (por defecto gemini-3.5-flash-lite),
// GEMINI_MAX_POR_MINUTO (10), GEMINI_TIMEOUT_MS (8000), GEMINI_THINKING (low), IA_CACHE_MINUTOS (10).

const path = require('path');
const fs = require('fs');
const logger = require('./logger');
const { calcularEstadoRecorrido, calcularNivel, LIMITE_VELOCIDAD, LIMITE_FRENADA_BRUSCA } = require('./nivelSeguridad');

const URL_GEMINI = 'https://generativelanguage.googleapis.com/v1beta/models';
const NIVELES = ['bajo', 'medio', 'alto'];

// ---------------------------------------------------------------------------
// Modelo local v2
// ---------------------------------------------------------------------------
let modeloCache;
function cargarModeloLocal(ruta = path.join(__dirname, 'modelos', 'modelo_v2.json')) {
  if (modeloCache !== undefined) return modeloCache;
  try {
    modeloCache = JSON.parse(fs.readFileSync(ruta, 'utf8'));
  } catch (error) {
    logger.warn(`[ia] No se pudo cargar el modelo local (${error.message}); se usará la fórmula`);
    modeloCache = null;
  }
  return modeloCache;
}

// Mismo orden que CARACTERISTICAS en ia/entrenar_modelo.py
function extraerCaracteristicas(d) {
  const lecturas = d.total_lecturas || 0;
  return {
    pct_excesos: lecturas ? (100 * d.excesos_velocidad) / lecturas : 0,
    pct_frenadas: lecturas ? (100 * d.frenadas_bruscas) / lecturas : 0,
    velocidad_media: d.velocidad_media ?? 0,
    velocidad_max: d.velocidad_max ?? 0,
    aceleracion_min: d.aceleracion_min ?? 0,
    incidentes: d.total_incidentes || 0,
    incidentes_altos: d.incidentes_altos || 0,
  };
}

function nivelRiesgoDesdeProbabilidad(p) {
  if (p >= 0.75) return 'alto';
  if (p >= 0.5) return 'medio';
  return 'bajo';
}

function clasificarConModelo(datos, modelo = cargarModeloLocal()) {
  if (!modelo) return null;
  const c = extraerCaracteristicas(datos);
  let z = modelo.intercepto;
  modelo.caracteristicas.forEach((nombre, i) => {
    const escala = modelo.escala[i] || 1;
    z += modelo.coeficientes[i] * ((Number(c[nombre]) - modelo.media[i]) / escala);
  });
  const p = 1 / (1 + Math.exp(-z));
  const riesgoso = p >= (modelo.umbral ?? 0.5);
  return {
    fuente: 'modelo_local',
    modelo: modelo.version || 'v2',
    riesgoso,
    nivel_riesgo: nivelRiesgoDesdeProbabilidad(p),
    nivel_seguridad: Math.round(100 * (1 - p)),
    confianza: Math.round((riesgoso ? p : 1 - p) * 100) / 100,
    probabilidad_riesgo: Math.round(p * 1000) / 1000,
    explicacion: riesgoso
      ? `El modelo local estima ${Math.round(p * 100)} % de probabilidad de conducción riesgosa.`
      : `El modelo local estima solo ${Math.round(p * 100)} % de probabilidad de conducción riesgosa.`,
  };
}

function clasificarConFormula(datos) {
  const nivel = calcularNivel(datos.excesos_velocidad || 0, datos.frenadas_bruscas || 0);
  const riesgoso = nivel < 50 || (datos.total_incidentes || 0) >= 3;
  return {
    fuente: 'formula',
    modelo: 'v1',
    riesgoso,
    nivel_riesgo: nivel < 25 ? 'alto' : riesgoso ? 'medio' : 'bajo',
    nivel_seguridad: nivel,
    confianza: null,
    explicacion: `Fórmula fija: 100 - 5 × ${datos.excesos_velocidad || 0} excesos - 10 × ${datos.frenadas_bruscas || 0} frenadas.`,
  };
}

// ---------------------------------------------------------------------------
// Gemini
// ---------------------------------------------------------------------------
const ESQUEMA_RESPUESTA = {
  type: 'OBJECT',
  properties: {
    riesgoso: { type: 'BOOLEAN' },
    nivel_riesgo: { type: 'STRING', enum: NIVELES },
    nivel_seguridad: { type: 'INTEGER', description: '0 (muy inseguro) a 100 (muy seguro)' },
    confianza: { type: 'NUMBER', description: 'Confianza de la clasificación entre 0 y 1' },
    explicacion: { type: 'STRING', description: 'Una o dos frases en español para el supervisor' },
  },
  required: ['riesgoso', 'nivel_riesgo', 'nivel_seguridad', 'confianza', 'explicacion'],
};

function construirPrompt(datos, referencia) {
  const c = extraerCaracteristicas(datos);
  return [
    'Eres el clasificador de riesgo de DriveGuard AI, un sistema de seguridad vial para flotas.',
    'Clasifica si el conductor tuvo una conducción riesgosa en este recorrido. Responde solo con el JSON pedido.',
    '',
    'Datos del recorrido (lecturas de sensores del vehículo):',
    `- Lecturas: ${datos.total_lecturas}`,
    `- Lecturas con velocidad > ${LIMITE_VELOCIDAD} km/h: ${datos.excesos_velocidad} (${c.pct_excesos.toFixed(1)} %)`,
    `- Frenadas bruscas (aceleración < ${LIMITE_FRENADA_BRUSCA} m/s²): ${datos.frenadas_bruscas} (${c.pct_frenadas.toFixed(1)} %)`,
    `- Velocidad media: ${Number(c.velocidad_media).toFixed(1)} km/h; máxima: ${Number(c.velocidad_max).toFixed(1)} km/h`,
    `- Frenada más fuerte: ${Number(c.aceleracion_min).toFixed(2)} m/s²`,
    `- Incidentes registrados: ${c.incidentes} (de riesgo alto: ${c.incidentes_altos})`,
    '',
    referencia ? `Referencia del modelo estadístico interno: probabilidad de riesgo ${referencia.probabilidad_riesgo}.` : '',
    'Criterios: una frenada brusca aislada no basta; pesan más la frecuencia de excesos y frenadas, la velocidad máxima y los incidentes de riesgo alto.',
    'nivel_seguridad va de 0 a 100 (100 = conducción ejemplar). confianza va de 0 a 1.',
  ].filter((l) => l !== '').join('\n');
}

function validarRespuestaGemini(obj) {
  if (!obj || typeof obj.riesgoso !== 'boolean') throw new Error('Respuesta de Gemini sin "riesgoso"');
  const nivel = NIVELES.includes(obj.nivel_riesgo) ? obj.nivel_riesgo : obj.riesgoso ? 'medio' : 'bajo';
  const seg = Math.max(0, Math.min(100, Math.round(Number(obj.nivel_seguridad))));
  let conf = Number(obj.confianza);
  if (conf > 1 && conf <= 100) conf /= 100; // por si responde en porcentaje
  if (!Number.isFinite(seg) || !Number.isFinite(conf)) throw new Error('Respuesta de Gemini con números inválidos');
  return {
    riesgoso: obj.riesgoso,
    nivel_riesgo: nivel,
    nivel_seguridad: seg,
    confianza: Math.round(Math.max(0, Math.min(1, conf)) * 100) / 100,
    explicacion: String(obj.explicacion || '').slice(0, 400),
  };
}

// Límite de llamadas por minuto (el plan gratis de Gemini tiene cupo por minuto).
const llamadasRecientes = [];
function hayCupoGemini(ahora = Date.now()) {
  const max = Number(process.env.GEMINI_MAX_POR_MINUTO || 10);
  while (llamadasRecientes.length && ahora - llamadasRecientes[0] > 60000) llamadasRecientes.shift();
  if (llamadasRecientes.length >= max) return false;
  llamadasRecientes.push(ahora);
  return true;
}

// Los modelos Gemini 3 «piensan» antes de responder. Con el razonamiento por defecto, una
// pregunta con el resumen de la flota tardó más de 30 s (prueba del 28/11 con gemini-3.8-flash)
// y el backend se quedaba sin respuesta. Se pide razonamiento bajo: GEMINI_THINKING = low
// (por defecto), minimal, medium o high; «off» no envía el ajuste.
function ajustePensamiento() {
  const nivel = String(process.env.GEMINI_THINKING || 'low').trim().toLowerCase();
  return !nivel || nivel === 'off' ? null : { thinkingLevel: nivel };
}

/**
 * Llama a generateContent con la clave en la cabecera. Si el modelo no acepta el ajuste de
 * razonamiento (400 que menciona «thinking»), reintenta una vez sin él. Lanza un Error con el
 * código HTTP si Gemini responde con error. Devuelve el JSON de la respuesta.
 */
async function llamarGemini({ modelo, cuerpo, signal, fetchImpl = fetch }) {
  const clave = process.env.GEMINI_API_KEY;
  if (!clave) throw new Error('sin_clave');
  const url = `${URL_GEMINI}/${encodeURIComponent(modelo)}:generateContent`;
  const enviar = (datos) => fetchImpl(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': clave },
    body: JSON.stringify(datos),
    signal,
  });
  const leerError = async (r) => (typeof r.text === 'function' ? r.text().catch(() => '') : '');

  const pensamiento = ajustePensamiento();
  let r = await enviar(pensamiento
    ? { ...cuerpo, generationConfig: { ...cuerpo.generationConfig, thinkingConfig: pensamiento } }
    : cuerpo);
  if (!r.ok && r.status === 400 && pensamiento) {
    const detalle = await leerError(r);
    if (!/thinking/i.test(detalle)) throw new Error(`Gemini respondió 400: ${detalle.slice(0, 160)}`);
    r = await enviar(cuerpo); // este modelo no acepta el ajuste: se pide sin él
  }
  if (!r.ok) throw new Error(`Gemini respondió ${r.status}: ${(await leerError(r)).slice(0, 160)}`);
  return r.json();
}

async function clasificarConGemini(datos, { fetchImpl = fetch, referencia } = {}) {
  if (!process.env.GEMINI_API_KEY) throw new Error('Falta GEMINI_API_KEY');
  const modelo = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
  const controlador = new AbortController();
  const temporizador = setTimeout(() => controlador.abort(), Number(process.env.GEMINI_TIMEOUT_MS || 8000));
  try {
    const json = await llamarGemini({
      modelo,
      fetchImpl,
      signal: controlador.signal,
      cuerpo: {
        contents: [{ role: 'user', parts: [{ text: construirPrompt(datos, referencia) }] }],
        generationConfig: { temperature: 0.1, responseMimeType: 'application/json', responseSchema: ESQUEMA_RESPUESTA },
      },
    });
    const texto = (json?.candidates?.[0]?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('');
    return { fuente: 'gemini', modelo, ...validarRespuestaGemini(JSON.parse(texto)) };
  } finally {
    clearTimeout(temporizador);
  }
}

// ---------------------------------------------------------------------------
// Datos del recorrido y orquestación
// ---------------------------------------------------------------------------
async function obtenerDatosRecorrido(prisma, recorrido_id, estado) {
  const base = estado || (await calcularEstadoRecorrido(prisma, recorrido_id));
  const [agregado, incidentesAltos] = await Promise.all([
    typeof prisma.lecturas_sensor.aggregate === 'function'
      ? prisma.lecturas_sensor.aggregate({
          where: { recorrido_id },
          _avg: { velocidad: true },
          _max: { velocidad: true },
          _min: { aceleracion: true },
        })
      : null,
    prisma.incidentes.count({ where: { recorrido_id, nivel_riesgo: 'alto' } }),
  ]);
  return {
    ...base,
    velocidad_media: agregado?._avg?.velocidad ?? 0,
    velocidad_max: agregado?._max?.velocidad ?? 0,
    aceleracion_min: agregado?._min?.aceleracion ?? 0,
    incidentes_altos: incidentesAltos,
  };
}

function proveedorConfigurado() {
  const p = String(process.env.IA_PROVEEDOR || 'auto').toLowerCase();
  if (p === 'auto') return process.env.GEMINI_API_KEY ? 'gemini' : 'modelo';
  return ['gemini', 'modelo', 'formula'].includes(p) ? p : 'modelo';
}

const cache = new Map(); // recorrido_id -> { firma, resultado, guardado }
function limpiarCacheIa() { cache.clear(); llamadasRecientes.length = 0; }

/**
 * Clasifica el riesgo de un recorrido. Nunca lanza por culpa de la IA: si Gemini
 * falla se usa el modelo local, y si este falta, la fórmula.
 * @returns {Promise<{fuente, modelo, riesgoso, nivel_riesgo, nivel_seguridad, confianza, explicacion, latencia_ms, respaldo, motivo?, en_cache?}>}
 */
async function clasificarRecorrido(prisma, recorrido_id, { estado, fetchImpl, ahora = Date.now() } = {}) {
  const datos = await obtenerDatosRecorrido(prisma, recorrido_id, estado);
  const proveedor = proveedorConfigurado();
  const firma = `${proveedor}:${datos.total_lecturas}:${datos.total_incidentes}`;
  const ttl = Number(process.env.IA_CACHE_MINUTOS || 10) * 60000;
  const previo = cache.get(recorrido_id);
  if (previo && previo.firma === firma && ahora - previo.guardado < ttl) {
    return { ...previo.resultado, en_cache: true };
  }

  const inicio = Date.now();
  let resultado;
  let motivo;
  if (proveedor === 'formula') {
    resultado = clasificarConFormula(datos);
  } else {
    const local = clasificarConModelo(datos);
    if (proveedor === 'gemini') {
      if (!hayCupoGemini(ahora)) {
        motivo = 'limite_por_minuto_gemini';
      } else {
        try {
          resultado = await clasificarConGemini(datos, { fetchImpl, referencia: local });
        } catch (error) {
          motivo = error.name === 'AbortError' ? 'gemini_tardo_demasiado' : `gemini_error: ${error.message}`;
          logger.warn(`[ia] Gemini no disponible (${motivo}); se usa el respaldo local`);
        }
      }
    }
    if (!resultado) resultado = local || clasificarConFormula(datos);
  }

  resultado = {
    ...resultado,
    latencia_ms: Date.now() - inicio,
    respaldo: proveedor !== resultado.fuente && !(proveedor === 'modelo' && resultado.fuente === 'modelo_local'),
    ...(motivo ? { motivo } : {}),
  };
  cache.set(recorrido_id, { firma, resultado, guardado: ahora });

  // Registro de cada clasificación nueva (permite comparar Gemini vs. modelo local).
  if (prisma.clasificaciones_ia) {
    prisma.clasificaciones_ia.create({
      data: {
        recorrido_id,
        fuente: resultado.fuente,
        modelo: String(resultado.modelo).slice(0, 50),
        riesgoso: resultado.riesgoso,
        nivel_riesgo: resultado.nivel_riesgo,
        nivel_seguridad: resultado.nivel_seguridad,
        confianza: resultado.confianza,
        explicacion: resultado.explicacion,
        latencia_ms: resultado.latencia_ms,
      },
    }).catch((error) => logger.warn(`[ia] No se guardó la clasificación: ${error.message}`));
  }
  return resultado;
}

function estadoIa() {
  const modelo = cargarModeloLocal();
  return {
    proveedor: proveedorConfigurado(),
    gemini_configurado: Boolean(process.env.GEMINI_API_KEY),
    gemini_modelo: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
    modelo_local: modelo ? { version: modelo.version, entrenado: modelo.entrenado, origen_datos: modelo.origen_datos, metricas: modelo.metricas?.v2 } : null,
    en_cache: cache.size,
  };
}

module.exports = {
  clasificarRecorrido,
  clasificarConModelo,
  clasificarConFormula,
  clasificarConGemini,
  llamarGemini,
  ajustePensamiento,
  validarRespuestaGemini,
  extraerCaracteristicas,
  construirPrompt,
  obtenerDatosRecorrido,
  proveedorConfigurado,
  limpiarCacheIa,
  estadoIa,
  hayCupoGemini,
  URL_GEMINI,
};
