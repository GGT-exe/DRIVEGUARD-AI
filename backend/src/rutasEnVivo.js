// rutasEnVivo.js — Mapa en vivo de la flota.
//   GET /flota/en-vivo   conductores con un viaje abierto: dónde van (último punto GPS), a qué velocidad,
//                        en qué vehículo, desde cuándo y el tramo reciente de su ruta.
// Lo usan el supervisor, el gerente y el administrador. Un usuario con flota asignada solo ve su flota.
// Un viaje abierto hace más de 12 horas se considera abandonado (igual que en rutasViaje.js) y no aparece.

const express = require('express');
const { responderError } = require('./manejarError');

const HORAS_VIAJE_ABIERTO = 12;
const PUNTOS_RECIENTES = 60;      // tramo de ruta que se dibuja por conductor
const SEGUNDOS_SIN_SENAL = 120;   // sin datos por más de 2 min: «sin señal»

// Últimos puntos con GPS de cada recorrido (PostGIS). Se inyecta en las pruebas.
async function puntosRecientesSql(prisma, ids) {
  if (!ids.length) return [];
  return prisma.$queryRaw`
    SELECT recorrido_id::text AS recorrido_id, lat, lng, velocidad, timestamp FROM (
      SELECT recorrido_id,
             ST_Y(ubicacion::geometry) AS lat,
             ST_X(ubicacion::geometry) AS lng,
             velocidad, timestamp,
             ROW_NUMBER() OVER (PARTITION BY recorrido_id ORDER BY timestamp DESC) AS n
      FROM lecturas_sensor
      WHERE recorrido_id = ANY(${ids}::uuid[]) AND ubicacion IS NOT NULL
    ) t
    WHERE n <= ${PUNTOS_RECIENTES}
    ORDER BY recorrido_id, timestamp ASC
  `;
}

function crearRutasEnVivo({ prisma, verificarToken, verificarRol, flotaDelUsuario, puntosRecientes = puntosRecientesSql, ahora = () => new Date() }) {
  const router = express.Router();

  router.get('/flota/en-vivo', verificarToken, verificarRol('administrador', 'gerente', 'supervisor'), async (req, res) => {
    try {
      const flota = flotaDelUsuario(req.usuario);
      const desde = new Date(ahora().getTime() - HORAS_VIAJE_ABIERTO * 3600 * 1000);
      let deLaFlota = null;
      if (flota) {
        deLaFlota = (await prisma.conductores.findMany({ where: { flota_id: flota }, select: { id: true } })).map((c) => c.id);
      }
      const abiertos = await prisma.recorridos.findMany({
        where: {
          fecha_fin: null,
          eliminado_en: null,
          fecha_inicio: { gte: desde },
          ...(deLaFlota ? { conductor_id: { in: deLaFlota } } : {}),
        },
        orderBy: { fecha_inicio: 'desc' },
      });
      // Un conductor con dos viajes abiertos: se muestra el más reciente.
      const vistos = new Set();
      const viajes = abiertos.filter((r) => r.conductor_id && !vistos.has(r.conductor_id) && vistos.add(r.conductor_id));

      const ids = viajes.map((r) => r.id);
      const conductoresIds = viajes.map((r) => r.conductor_id);
      const vehiculosIds = viajes.map((r) => r.vehiculo_id).filter(Boolean);
      const [fichas, vehiculos] = await Promise.all([
        conductoresIds.length ? prisma.conductores.findMany({ where: { id: { in: conductoresIds } }, select: { id: true, nombre: true } }) : [],
        vehiculosIds.length ? prisma.vehiculos.findMany({ where: { id: { in: vehiculosIds } }, select: { id: true, placa: true, tipo: true } }) : [],
      ]);
      const nombre = Object.fromEntries(fichas.map((c) => [c.id, c.nombre]));
      const vehiculo = Object.fromEntries(vehiculos.map((v) => [v.id, `${v.tipo} ${v.placa}`]));
      const filas = await puntosRecientes(prisma, ids);
      const porViaje = new Map(ids.map((id) => [id, []]));
      for (const p of filas) {
        const lat = Number(p.lat), lng = Number(p.lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
        porViaje.get(String(p.recorrido_id))?.push({ lat, lng, velocidad: p.velocidad == null ? null : Number(p.velocidad), fecha: p.timestamp });
      }
      const incidentes = ids.length
        ? await prisma.incidentes.findMany({ where: { recorrido_id: { in: ids } }, select: { recorrido_id: true } })
        : [];
      const cuenta = {};
      for (const i of incidentes) cuenta[i.recorrido_id] = (cuenta[i.recorrido_id] || 0) + 1;

      const t = ahora().getTime();
      res.json({
        generado: ahora().toISOString(),
        conductores: viajes.map((r) => {
          const puntos = porViaje.get(r.id) || [];
          const ultimo = puntos[puntos.length - 1] || null;
          const segundos = ultimo?.fecha ? Math.max(0, Math.round((t - new Date(ultimo.fecha).getTime()) / 1000)) : null;
          return {
            recorrido_id: r.id,
            conductor_id: r.conductor_id,
            conductor: nombre[r.conductor_id] || 'Conductor sin nombre',
            vehiculo: vehiculo[r.vehiculo_id] || null,
            inicio: r.fecha_inicio,
            ultima: ultimo,
            segundos_desde_ultima: segundos,
            estado: !ultimo ? 'sin_ubicacion' : segundos > SEGUNDOS_SIN_SENAL ? 'sin_senal' : 'en_movimiento',
            incidentes: cuenta[r.id] || 0,
            ruta: puntos.map((p) => [p.lat, p.lng]),
          };
        }),
      });
    } catch (error) {
      responderError(res, error);
    }
  });

  return router;
}

module.exports = { crearRutasEnVivo, SEGUNDOS_SIN_SENAL };
