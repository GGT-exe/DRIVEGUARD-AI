// ranking.js
// US-30 — Tendencias y ranking de riesgo por conductor (solo gerente y administrador).
//
// Datos que se usan (ver docs/US-30-ranking-riesgo.md):
//   por recorrido: lecturas, excesos de velocidad (> 80 km/h), frenadas bruscas
//   (< -4 m/s²), incidentes y cuántos fueron de riesgo alto.
// Puntaje de riesgo de un conductor en un periodo (0 = sin riesgo, 100 = máximo):
//   70 % → (100 - nivel de seguridad promedio de sus recorridos con lecturas)
//   30 % → incidentes por recorrido (10 puntos c/u) + altos por recorrido (5 extra), tope 30
// Periodos: semana (por defecto, 8 semanas) o mes (6 meses).

const { calcularNivel, LIMITE_VELOCIDAD, LIMITE_FRENADA_BRUSCA } = require('./nivelSeguridad');
const { esUuid } = require('./validaciones');

const PERIODOS = { semana: { trunc: 'week', dias: 7, defecto: 8 }, mes: { trunc: 'month', dias: 31, defecto: 6 } };

function categoriaRiesgo(puntaje) {
  if (puntaje === null) return 'sin_datos';
  if (puntaje >= 60) return 'alto';
  if (puntaje >= 30) return 'medio';
  return 'bajo';
}

/** Puntaje de riesgo a partir de los recorridos de un conductor en un periodo. */
function calcularPuntajeRiesgo(recorridos) {
  if (!recorridos.length) return null;
  const conLecturas = recorridos.filter((r) => Number(r.lecturas) > 0);
  const nivelPromedio = conLecturas.length
    ? conLecturas.reduce((s, r) => s + calcularNivel(Number(r.excesos), Number(r.frenadas)), 0) / conLecturas.length
    : null;
  const incidentes = recorridos.reduce((s, r) => s + Number(r.incidentes || 0), 0);
  const altos = recorridos.reduce((s, r) => s + Number(r.incidentes_altos || 0), 0);
  const parteIncidentes = Math.min(30, (incidentes / recorridos.length) * 10 + (altos / recorridos.length) * 5);
  const parteConduccion = nivelPromedio === null ? 0 : (100 - nivelPromedio) * 0.7;
  return {
    puntaje: Math.max(0, Math.min(100, Math.round(parteConduccion + parteIncidentes))),
    nivel_seguridad_promedio: nivelPromedio === null ? null : Math.round(nivelPromedio * 10) / 10,
    recorridos: recorridos.length,
    incidentes,
    incidentes_altos: altos,
  };
}

function claveFecha(valor) {
  const d = valor instanceof Date ? valor : new Date(valor);
  return d.toISOString().slice(0, 10);
}

// Inicio del periodo (UTC) que contiene la fecha: lunes de la semana o día 1 del mes.
function inicioPeriodo(fecha, periodo) {
  const d = new Date(Date.UTC(fecha.getUTCFullYear(), fecha.getUTCMonth(), fecha.getUTCDate()));
  if (periodo === 'mes') return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
  const dia = (d.getUTCDay() + 6) % 7; // lunes = 0
  d.setUTCDate(d.getUTCDate() - dia);
  return d;
}

function listaPeriodos(periodo, cantidad, ahora = new Date()) {
  const lista = [];
  let actual = inicioPeriodo(ahora, periodo);
  for (let i = 0; i < cantidad; i++) {
    lista.unshift(claveFecha(actual));
    actual = periodo === 'mes'
      ? new Date(Date.UTC(actual.getUTCFullYear(), actual.getUTCMonth() - 1, 1))
      : new Date(actual.getTime() - 7 * 86400000);
  }
  return lista;
}

function calcularTendencia(serie) {
  const conDatos = serie.filter((p) => p.puntaje !== null);
  if (conDatos.length < 2) return { tendencia: 'sin_datos', cambio: null };
  const cambio = conDatos[conDatos.length - 1].puntaje - conDatos[conDatos.length - 2].puntaje;
  return { tendencia: cambio >= 5 ? 'empeora' : cambio <= -5 ? 'mejora' : 'estable', cambio };
}

/**
 * Arma el ranking a partir de filas por recorrido:
 * { conductor_id, conductor, periodo (fecha inicio), lecturas, excesos, frenadas, incidentes, incidentes_altos }
 */
function construirRanking(filas, { periodo = 'semana', periodos = 8, ahora = new Date() } = {}) {
  const claves = listaPeriodos(periodo, periodos, ahora);
  const porConductor = new Map();
  for (const f of filas) {
    if (!f.conductor_id) continue;
    const clave = claveFecha(inicioPeriodo(new Date(f.periodo), periodo));
    if (!claves.includes(clave)) continue;
    if (!porConductor.has(f.conductor_id)) porConductor.set(f.conductor_id, { nombre: f.conductor || 'Sin nombre', recorridos: [] });
    porConductor.get(f.conductor_id).recorridos.push({ ...f, clave });
  }

  const ranking = [...porConductor.entries()].map(([id, { nombre, recorridos }]) => {
    const total = calcularPuntajeRiesgo(recorridos);
    const serie = claves.map((clave) => {
      const r = calcularPuntajeRiesgo(recorridos.filter((x) => x.clave === clave));
      return { periodo: clave, puntaje: r ? r.puntaje : null, recorridos: r ? r.recorridos : 0, incidentes: r ? r.incidentes : 0 };
    });
    return {
      conductor_id: id,
      conductor: nombre,
      puntaje_riesgo: total.puntaje,
      categoria: categoriaRiesgo(total.puntaje),
      nivel_seguridad_promedio: total.nivel_seguridad_promedio,
      recorridos: total.recorridos,
      incidentes: total.incidentes,
      incidentes_altos: total.incidentes_altos,
      ...calcularTendencia(serie),
      serie,
    };
  });

  ranking.sort((a, b) => b.puntaje_riesgo - a.puntaje_riesgo || b.incidentes - a.incidentes || a.conductor.localeCompare(b.conductor));
  return { periodo, periodos: claves, ranking: ranking.map((r, i) => ({ posicion: i + 1, ...r })) };
}

// Una fila por recorrido. Los incidentes van en subconsultas para no multiplicar
// las filas del JOIN con lecturas.
async function consultarFilasRanking(prisma, { desde, flota_id } = {}) {
  const valores = [desde];
  let filtroFlota = '';
  if (flota_id) {
    valores.push(flota_id);
    filtroFlota = ` AND c.flota_id = $${valores.length}::uuid`;
  }
  return prisma.$queryRawUnsafe(`
    SELECT r.id AS recorrido_id, r.conductor_id, c.nombre AS conductor, r.fecha_inicio AS periodo,
           COUNT(ls.id) FILTER (WHERE ls.velocidad IS NOT NULL OR ls.aceleracion IS NOT NULL)::int AS lecturas,
           COUNT(ls.id) FILTER (WHERE ls.velocidad > ${LIMITE_VELOCIDAD})::int AS excesos,
           COUNT(ls.id) FILTER (WHERE ls.aceleracion < ${LIMITE_FRENADA_BRUSCA})::int AS frenadas,
           (SELECT COUNT(*) FROM incidentes i WHERE i.recorrido_id = r.id)::int AS incidentes,
           (SELECT COUNT(*) FROM incidentes i WHERE i.recorrido_id = r.id AND i.nivel_riesgo = 'alto')::int AS incidentes_altos
    FROM recorridos r
    JOIN conductores c ON c.id = r.conductor_id
    LEFT JOIN lecturas_sensor ls ON ls.recorrido_id = r.id
    WHERE r.fecha_inicio >= $1::timestamp AND r.eliminado_en IS NULL${filtroFlota}
    GROUP BY r.id, c.nombre
  `, ...valores);
}

function fechaDesde(periodo, periodos, ahora = new Date()) {
  return new Date(listaPeriodos(periodo, periodos, ahora)[0] + 'T00:00:00Z');
}

async function obtenerRanking(prisma, { periodo = 'semana', periodos, flota_id, ahora = new Date() } = {}) {
  const conf = PERIODOS[periodo];
  const cantidad = periodos || conf.defecto;
  const filas = await consultarFilasRanking(prisma, { desde: fechaDesde(periodo, cantidad, ahora), flota_id });
  return construirRanking(filas, { periodo, periodos: cantidad, ahora });
}

function crearRutasRanking({ prisma, verificarToken, verificarRol }) {
  const express = require('express');
  const { responderError } = require('./manejarError'); // H26 #10
  const router = express.Router();

  router.get('/ranking/conductores', verificarToken, verificarRol('gerente', 'administrador'), async (req, res) => {
    try {
      const periodo = req.query.periodo || 'semana';
      if (!PERIODOS[periodo]) return res.status(400).json({ error: "periodo debe ser 'semana' o 'mes'" });
      const periodos = req.query.periodos === undefined ? PERIODOS[periodo].defecto : Number(req.query.periodos);
      if (!Number.isInteger(periodos) || periodos < 2 || periodos > 24) {
        return res.status(400).json({ error: 'periodos debe ser un entero entre 2 y 24' });
      }
      // US-34: un gerente asignado a una flota solo ve la suya.
      let flota_id = req.usuario.flota_id || null;
      if (!flota_id && req.query.flota_id) {
        if (!esUuid(req.query.flota_id)) return res.status(400).json({ error: 'flota_id no es un UUID válido' });
        flota_id = req.query.flota_id;
      }
      const limite = Math.min(Math.max(Number(req.query.limite) || 50, 1), 200);
      const resultado = await obtenerRanking(prisma, { periodo, periodos, flota_id });
      res.json({ ...resultado, flota_id, total: resultado.ranking.length, ranking: resultado.ranking.slice(0, limite) });
    } catch (error) {
      responderError(res, error);
    }
  });

  return router;
}

module.exports = {
  calcularPuntajeRiesgo,
  categoriaRiesgo,
  calcularTendencia,
  construirRanking,
  listaPeriodos,
  inicioPeriodo,
  obtenerRanking,
  crearRutasRanking,
  PERIODOS,
};
