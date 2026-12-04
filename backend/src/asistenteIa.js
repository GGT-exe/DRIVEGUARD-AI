// asistenteIa.js — «Asistente IA»: resumen de la flota y preguntas en lenguaje natural.
//   GET  /ia/resumen-flota      resumen de los últimos 30 días (recorridos, eventos, ranking, tendencia, hora pico)
//   POST /ia/preguntar          {pregunta}  → respuesta de Gemini con los datos de la flota
//
// Alcance de los datos según el rol:
//   administrador (o usuario sin flota)  → todas las flotas
//   supervisor / gerente con flota       → solo su flota
//   conductor                            → solo sus propios viajes
//
// Gemini solo recibe el resumen agregado (nombres de conductores y conteos), nunca contraseñas,
// correos ni ubicaciones. Si Gemini no está configurado, falla o se pasa del cupo por minuto,
// el asistente responde con reglas a partir de los mismos datos (fuente «datos»).

const express = require('express');
const logger = require('./logger');
const { normalizarRol } = require('./middlewareRol');
const { responderError } = require('./manejarError');
const { calcularEstadoRecorrido } = require('./nivelSeguridad');
const { calcularPuntajeRiesgo, categoriaRiesgo } = require('./ranking');
const { hayCupoGemini, llamarGemini } = require('./iaRiesgo');

const DIAS = 30;
const MAX_RECORRIDOS = 300;
const LARGO_MAXIMO_PREGUNTA = 500;
const ETIQUETAS = {
  frenada_brusca: 'frenadas bruscas',
  aceleracion_repentina: 'aceleraciones repentinas',
  exceso_velocidad: 'excesos de velocidad',
  deteccion_camara: 'detecciones por cámara',
  accidente: 'accidentes',
  proximidad: 'proximidad peligrosa',
  distraccion: 'distracciones',
};
const etiqueta = (t) => ETIQUETAS[t] || String(t || 'otros').replace(/_/g, ' ');

// ---------------------------------------------------------------------------
// Resumen de la flota
// ---------------------------------------------------------------------------
async function alcanceDe(prisma, usuario) {
  const rol = normalizarRol(usuario?.rol);
  if (rol === 'conductor') {
    const c = await prisma.conductores.findUnique({ where: { correo: usuario.correo }, select: { id: true, nombre: true } });
    return { tipo: 'conductor', descripcion: 'tus viajes', conductores: c ? [c] : [] };
  }
  const flota = rol === 'administrador' ? null : usuario?.flota_id || null;
  const conductores = await prisma.conductores.findMany({ where: flota ? { flota_id: flota } : undefined, select: { id: true, nombre: true } });
  let descripcion = 'todas las flotas';
  if (flota) {
    const f = await prisma.flotas.findUnique({ where: { id: flota } }).catch(() => null);
    descripcion = f ? `la flota ${f.nombre}` : 'tu flota';
  }
  return { tipo: flota ? 'flota' : 'todas', descripcion, conductores };
}

async function construirResumen(prisma, usuario, ahora = new Date()) {
  const alcance = await alcanceDe(prisma, usuario);
  const nombres = new Map(alcance.conductores.map((c) => [c.id, c.nombre]));
  const desde = new Date(ahora.getTime() - DIAS * 86400000);
  const recorridos = nombres.size
    ? await prisma.recorridos.findMany({
      where: { conductor_id: { in: [...nombres.keys()] }, fecha_inicio: { gte: desde }, eliminado_en: null },
      orderBy: { fecha_inicio: 'desc' },
      take: MAX_RECORRIDOS,
    })
    : [];
  const ids = recorridos.map((r) => r.id);
  const incidentes = ids.length
    ? await prisma.incidentes.findMany({ where: { recorrido_id: { in: ids } }, select: { recorrido_id: true, tipo: true, nivel_riesgo: true, fecha: true } })
    : [];
  const estados = await Promise.all(recorridos.map((r) => calcularEstadoRecorrido(prisma, r.id)));

  // Por conductor (para el ranking)
  const incPorRecorrido = new Map();
  for (const i of incidentes) {
    const x = incPorRecorrido.get(i.recorrido_id) || { incidentes: 0, incidentes_altos: 0 };
    x.incidentes += 1;
    if (i.nivel_riesgo === 'alto') x.incidentes_altos += 1;
    incPorRecorrido.set(i.recorrido_id, x);
  }
  const porConductor = new Map();
  recorridos.forEach((r, k) => {
    const e = estados[k];
    const lista = porConductor.get(r.conductor_id) || [];
    lista.push({ lecturas: e.total_lecturas, excesos: e.excesos_velocidad, frenadas: e.frenadas_bruscas, ...(incPorRecorrido.get(r.id) || { incidentes: 0, incidentes_altos: 0 }) });
    porConductor.set(r.conductor_id, lista);
  });
  const ranking = [...porConductor.entries()].map(([id, lista]) => {
    const p = calcularPuntajeRiesgo(lista);
    return { conductor: nombres.get(id) || 'Sin nombre', puntaje_riesgo: p.puntaje, categoria: categoriaRiesgo(p.puntaje), nivel_seguridad_promedio: p.nivel_seguridad_promedio, recorridos: p.recorridos, incidentes: p.incidentes, graves: p.incidentes_altos };
  }).sort((a, b) => b.puntaje_riesgo - a.puntaje_riesgo || b.incidentes - a.incidentes);

  // Eventos por tipo, por nivel, tendencia semanal y hora pico (hora de Colombia, UTC-5)
  const porTipo = {};
  const porNivel = { alto: 0, medio: 0, bajo: 0 };
  const porHora = new Array(24).fill(0);
  let semanaActual = 0;
  let semanaAnterior = 0;
  for (const i of incidentes) {
    porTipo[i.tipo || 'otros'] = (porTipo[i.tipo || 'otros'] || 0) + 1;
    if (i.nivel_riesgo in porNivel) porNivel[i.nivel_riesgo] += 1;
    const f = new Date(i.fecha);
    porHora[(f.getUTCHours() + 19) % 24] += 1;
    const dias = (ahora - f) / 86400000;
    if (dias <= 7) semanaActual += 1;
    else if (dias <= 14) semanaAnterior += 1;
  }
  const maxHora = Math.max(...porHora);
  const niveles = estados.map((e) => e.nivel_seguridad).filter((n) => n !== null && n !== undefined);

  return {
    alcance: alcance.tipo,
    descripcion: alcance.descripcion,
    periodo_dias: DIAS,
    conductores: alcance.conductores.length,
    conductores_activos: porConductor.size,
    recorridos: recorridos.length,
    eventos: incidentes.length,
    eventos_por_tipo: porTipo,
    eventos_por_nivel: porNivel,
    nivel_seguridad_promedio: niveles.length ? Math.round(niveles.reduce((a, b) => a + b, 0) / niveles.length) : null,
    tendencia: { ultimos_7_dias: semanaActual, semana_anterior: semanaAnterior, estado: semanaActual > semanaAnterior ? 'empeora' : semanaActual < semanaAnterior ? 'mejora' : 'estable' },
    hora_pico: maxHora > 0 ? { hora: porHora.indexOf(maxHora), eventos: maxHora } : null,
    ranking: ranking.slice(0, 10),
    ultimo_recorrido: recorridos[0]?.fecha_inicio || null,
  };
}

// ---------------------------------------------------------------------------
// Respuestas
// ---------------------------------------------------------------------------
const sinTildes = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const lista = (items) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} y ${items.at(-1)}`);

/** Respuesta a partir de los datos, sin IA externa (respaldo). */
function responderConDatos(pregunta, r) {
  const q = sinTildes(pregunta);
  const tu = r.alcance === 'conductor';
  if (r.recorridos === 0) {
    return tu
      ? 'Todavía no tienes viajes en los últimos 30 días. Inicia uno en «Mi viaje» y luego pregúntame cómo te fue.'
      : `No hay recorridos de ${r.descripcion} en los últimos 30 días, así que todavía no hay datos para responder.`;
  }
  const tipos = Object.entries(r.eventos_por_tipo).sort((a, b) => b[1] - a[1]);
  const top = r.ranking[0];
  const bloques = [];

  const tema = (...palabras) => palabras.some((p) => q.includes(p));
  if (tema('riesg', 'peligros', 'quien', 'peor', 'ranking', 'interven')) {
    if (tu) bloques.push(`Tu puntaje de riesgo es ${top.puntaje_riesgo}/100 (${top.categoria}), con ${top.incidentes} evento(s) en ${top.recorridos} viaje(s).`);
    else {
      const altos = r.ranking.filter((x) => x.categoria === 'alto');
      bloques.push(`El conductor con más riesgo es ${top.conductor}: ${top.puntaje_riesgo}/100 (${top.categoria}), con ${top.incidentes} evento(s) en ${top.recorridos} recorrido(s).`);
      if (r.ranking.length > 1) bloques.push(`Le siguen ${lista(r.ranking.slice(1, 3).map((x) => `${x.conductor} (${x.puntaje_riesgo})`))}.`);
      bloques.push(altos.length ? `Hay ${altos.length} conductor(es) en riesgo alto: conviene intervenir primero con ${altos[0].conductor}.` : 'Ningún conductor está en riesgo alto.');
    }
  }
  for (const [clave, palabras] of [['frenada_brusca', ['frenad', 'fren']], ['exceso_velocidad', ['exceso', 'velocidad', 'rapido']], ['aceleracion_repentina', ['aceler', 'arranque']]]) {
    if (tema(...palabras)) bloques.push(`En los últimos 30 días ${tu ? 'tuviste' : 'hubo'} ${r.eventos_por_tipo[clave] || 0} ${etiqueta(clave)}.`);
  }
  if (tema('semana', 'tendencia', 'mejor o peor', 'voy mejor', 'vamos mejor', 'mejorando', 'empeor', 'evolu')) {
    const t = r.tendencia;
    bloques.push(`Esta semana ${tu ? 'tuviste' : 'hubo'} ${t.ultimos_7_dias} evento(s), frente a ${t.semana_anterior} la semana anterior: ${t.estado === 'mejora' ? 'va mejorando' : t.estado === 'empeora' ? 'va empeorando' : 'se mantiene igual'}.`);
  }
  if (tema('hora', 'cuando', 'momento') && r.hora_pico) {
    bloques.push(`La hora con más eventos es entre las ${r.hora_pico.hora}:00 y las ${(r.hora_pico.hora + 1) % 24}:00 (${r.hora_pico.eventos} evento(s)).`);
  }
  if (tema('seguridad', 'nivel', 'puntaje', 'calific')) {
    bloques.push(`El nivel de seguridad promedio ${tu ? 'de tus viajes' : `de ${r.descripcion}`} es ${r.nivel_seguridad_promedio ?? 'sin datos'}/100.`);
  }
  if (tema('consejo', 'recomend', 'mejorar', 'que hago', 'hacer', 'sugier')) {
    const principal = tipos[0];
    const consejos = [];
    if (principal?.[0] === 'frenada_brusca') consejos.push('mantener más distancia con el vehículo de adelante y anticipar los semáforos');
    if (principal?.[0] === 'exceso_velocidad' || r.eventos_por_tipo.exceso_velocidad) consejos.push('respetar el límite de velocidad, sobre todo en vías urbanas');
    if (r.eventos_por_tipo.aceleracion_repentina) consejos.push('arrancar de forma progresiva');
    if (!tu && top?.categoria !== 'bajo') consejos.push(`hablar primero con ${top.conductor}, que tiene el puntaje más alto`);
    if (r.hora_pico) consejos.push(`reforzar la atención entre las ${r.hora_pico.hora}:00 y las ${(r.hora_pico.hora + 1) % 24}:00`);
    bloques.push(consejos.length ? `Recomendaciones: ${lista(consejos)}.` : 'La conducción va bien; mantén los hábitos actuales.');
  }
  if (!bloques.length || tema('resumen', 'flota', 'general', 'como va', 'como voy', 'estado')) {
    bloques.unshift(
      `Resumen de ${r.descripcion} (últimos 30 días): ${r.recorridos} recorrido(s)${tu ? '' : ` de ${r.conductores_activos} conductor(es)`}, ${r.eventos} evento(s)`
      + (tipos.length ? ` (${lista(tipos.slice(0, 3).map(([t, n]) => `${n} ${etiqueta(t)}`))})` : '')
      + `, nivel de seguridad promedio ${r.nivel_seguridad_promedio ?? 'sin datos'}/100. Tendencia semanal: ${r.tendencia.estado}.`,
    );
  }
  return bloques.join(' ');
}

function construirPromptAsistente(pregunta, resumen, usuario) {
  const rol = normalizarRol(usuario?.rol);
  return [
    'Eres el asistente de seguridad vial de DriveGuard AI, un sistema que monitorea la conducción de una flota en Colombia.',
    `Quien pregunta tiene el rol «${rol}». ${rol === 'conductor' ? 'Háblale de tú y solo de sus propios viajes.' : 'Habla de los datos de la flota que puede ver.'}`,
    'Responde en español, claro y breve (máximo 6 frases o una lista corta). Usa SOLO los datos de abajo: si algo no está en los datos, dilo.',
    'Puedes dar recomendaciones prácticas de seguridad vial basadas en esos datos. No inventes nombres, cifras ni fechas.',
    'Los eventos son: frenadas bruscas, aceleraciones repentinas, excesos de velocidad y detecciones por cámara. El puntaje de riesgo va de 0 (sin riesgo) a 100.',
    '',
    `DATOS (${resumen.descripcion}, últimos ${resumen.periodo_dias} días):`,
    JSON.stringify(resumen),
    '',
    `PREGUNTA: ${pregunta}`,
  ].join('\n');
}

async function preguntarAGemini(prompt, { fetchImpl = fetch } = {}) {
  if (!process.env.GEMINI_API_KEY) throw new Error('sin_clave');
  const modelo = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
  const controlador = new AbortController();
  const temporizador = setTimeout(() => controlador.abort(), Number(process.env.GEMINI_TIMEOUT_MS || 12000));
  try {
    // Con razonamiento bajo (ver ajustePensamiento en iaRiesgo.js). El razonamiento cuenta dentro
    // de maxOutputTokens: con 600 la respuesta podía quedar vacía, por eso el margen es mayor.
    const json = await llamarGemini({
      modelo,
      fetchImpl,
      signal: controlador.signal,
      cuerpo: { contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { temperature: 0.3, maxOutputTokens: 2048 } },
    });
    const partes = json?.candidates?.[0]?.content?.parts || [];
    const texto = partes.filter((p) => !p.thought).map((p) => p.text || '').join('').trim();
    if (!texto) throw new Error(`respuesta vacía (${json?.candidates?.[0]?.finishReason || 'sin motivo'})`);
    return { texto, modelo };
  } finally {
    clearTimeout(temporizador);
  }
}

// ---------------------------------------------------------------------------
// Rutas
// ---------------------------------------------------------------------------
function crearRutasAsistente({ prisma, verificarToken, fetchImpl }) {
  const router = express.Router();

  router.get('/ia/resumen-flota', verificarToken, async (req, res) => {
    try {
      res.json(await construirResumen(prisma, req.usuario));
    } catch (error) {
      responderError(res, error);
    }
  });

  router.post('/ia/preguntar', verificarToken, async (req, res) => {
    try {
      const pregunta = String(req.body?.pregunta || '').trim();
      if (!pregunta) return res.status(400).json({ error: 'Escribe una pregunta' });
      if (pregunta.length > LARGO_MAXIMO_PREGUNTA) return res.status(400).json({ error: `La pregunta puede tener hasta ${LARGO_MAXIMO_PREGUNTA} caracteres` });

      const resumen = await construirResumen(prisma, req.usuario);
      let motivo = 'gemini_no_configurado';
      if (process.env.GEMINI_API_KEY) {
        if (!hayCupoGemini()) {
          motivo = 'limite_por_minuto_gemini';
        } else {
          try {
            const { texto, modelo } = await preguntarAGemini(construirPromptAsistente(pregunta, resumen, req.usuario), { fetchImpl });
            return res.json({ respuesta: texto, fuente: 'gemini', modelo, resumen });
          } catch (error) {
            motivo = error.name === 'AbortError' ? 'gemini_tardo_demasiado' : `gemini_error: ${error.message}`;
            logger.warn(`[asistente] Gemini no disponible (${motivo}); se responde con los datos`);
          }
        }
      }
      res.json({ respuesta: responderConDatos(pregunta, resumen), fuente: 'datos', motivo, resumen });
    } catch (error) {
      responderError(res, error);
    }
  });

  return router;
}

module.exports = { crearRutasAsistente, construirResumen, responderConDatos, construirPromptAsistente };
