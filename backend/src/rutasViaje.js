// rutasViaje.js
// Modo conductor desde el celular: el teléfono del conductor hace de sensor.
//   POST /viajes/iniciar           crea (o retoma) el recorrido en curso del conductor, con su vehículo
//                                  ({vehiculo_id?}; si no lo manda, el último que registró, US-48)
//   GET  /viajes/actual            recorrido en curso del conductor (o null)
//   POST /viajes/:id/finalizar     cierra el recorrido (fecha_fin)
//   GET  /viajes                   «Mis viajes»: recorridos del conductor con su resumen
//                                  (?ocultos=1: solo los que ocultó, para mostrarlos de nuevo)
//   PATCH /viajes/:id              { oculto: true | false } oculta o vuelve a mostrar un viaje en
//                                  «Mis viajes». No borra nada: el supervisor y los reportes lo siguen viendo.
// La ruta y las frenadas de un viaje se piden a /recorridos/:id/gps y /recorridos/:id/incidentes-mapa.
// Las lecturas (velocidad, aceleración, lat, lng) se envían a POST /lecturas con el token.

const express = require('express');
const { esUuid, enteroAcotado } = require('./validaciones');
const { normalizarRol } = require('./middlewareRol');
const { registrarAuditoria, trazaDe } = require('./auditoria');
const { responderError } = require('./manejarError');

// Un recorrido abierto hace más de este tiempo se considera abandonado y no se retoma.
const HORAS_PARA_RETOMAR = 12;

function coordenadasValidas(lat, lng) {
  const la = Number(lat);
  const ln = Number(lng);
  if (lat === undefined || lng === undefined || lat === null || lng === null || lat === '' || lng === '') return null;
  if (!Number.isFinite(la) || !Number.isFinite(ln) || Math.abs(la) > 90 || Math.abs(ln) > 180) return null;
  return { lat: la, lng: ln };
}

// Exceso de velocidad: avisa solo cuando el conductor PASA el límite, no en cada lectura.
const estadoVelocidad = new Map(); // recorrido_id -> { encima: boolean, en: ms }
function cruzaLimiteVelocidad(recorridoId, velocidad, limite, ahora = Date.now()) {
  if (typeof velocidad !== 'number' || !Number.isFinite(velocidad)) return false;
  const encima = velocidad > limite;
  const previo = estadoVelocidad.get(recorridoId);
  estadoVelocidad.set(recorridoId, { encima, en: ahora });
  if (estadoVelocidad.size > 5000) { // limpieza simple de recorridos viejos
    for (const [id, v] of estadoVelocidad) if (ahora - v.en > 6 * 3600 * 1000) estadoVelocidad.delete(id);
  }
  return encima && !previo?.encima;
}

async function conductorDelToken(prisma, usuario) {
  if (normalizarRol(usuario?.rol) !== 'conductor') return null;
  let conductor = await prisma.conductores.findUnique({ where: { correo: usuario.correo }, select: { id: true, nombre: true } });
  if (!conductor) {
    // El login ya crea la ficha del conductor; esto cubre usuarios creados antes de ese cambio.
    const u = await prisma.usuarios.findUnique({ where: { correo: usuario.correo } });
    if (!u) return null;
    conductor = await prisma.conductores.create({
      data: { nombre: u.nombre, correo: u.correo, contrasena_hash: u.contrasena_hash, flota_id: u.flota_id || null },
      select: { id: true, nombre: true },
    });
  }
  return conductor;
}

// Vehículo para un viaje nuevo: el pedido si es del conductor; si no, el último que registró.
async function vehiculoParaViaje(prisma, conductorId, pedido) {
  if (esUuid(pedido)) {
    const v = await prisma.vehiculos.findFirst({ where: { id: pedido, conductor_id: conductorId }, select: { id: true } });
    if (v) return v.id;
  }
  const ultimo = await prisma.vehiculos.findFirst({
    where: { conductor_id: conductorId }, orderBy: { fecha_registro: 'desc' }, select: { id: true },
  });
  return ultimo?.id || null;
}

function crearRutasViaje({ prisma, verificarToken }) {
  const router = express.Router();

  const soloConductor = async (req, res, next) => {
    try {
      const conductor = await conductorDelToken(prisma, req.usuario);
      if (!conductor) return res.status(403).json({ error: 'Solo un usuario con rol conductor puede registrar viajes' });
      req.conductor = conductor;
      next();
    } catch (error) {
      responderError(res, error);
    }
  };

  async function recorridoAbierto(conductorId) {
    const desde = new Date(Date.now() - HORAS_PARA_RETOMAR * 3600 * 1000);
    return prisma.recorridos.findFirst({
      where: { conductor_id: conductorId, fecha_fin: null, fecha_inicio: { gte: desde }, eliminado_en: null },
      orderBy: { fecha_inicio: 'desc' },
    });
  }

  router.post('/viajes/iniciar', verificarToken, soloConductor, async (req, res) => {
    try {
      const abierto = await recorridoAbierto(req.conductor.id);
      if (abierto) return res.json({ recorrido: abierto, conductor_id: req.conductor.id, retomado: true });

      const vehiculo_id = await vehiculoParaViaje(prisma, req.conductor.id, req.body?.vehiculo_id);
      const recorrido = await prisma.recorridos.create({
        data: { conductor_id: req.conductor.id, vehiculo_id, fecha_inicio: new Date(), fecha_fin: null },
      });
      await registrarAuditoria(prisma, req.usuario.id, 'iniciar_viaje', recorrido.id, { entidad: 'recorrido', entidad_id: recorrido.id, ...trazaDe(req) });
      res.status(201).json({ recorrido, conductor_id: req.conductor.id, retomado: false });
    } catch (error) {
      responderError(res, error);
    }
  });

  router.get('/viajes/actual', verificarToken, soloConductor, async (req, res) => {
    try {
      res.json({ recorrido: await recorridoAbierto(req.conductor.id), conductor_id: req.conductor.id });
    } catch (error) {
      responderError(res, error);
    }
  });

  // «Mis viajes»: los recorridos del conductor con un resumen de cada uno.
  router.get('/viajes', verificarToken, soloConductor, async (req, res) => {
    try {
      const recorridos = await prisma.recorridos.findMany({
        where: {
          conductor_id: req.conductor.id,
          eliminado_en: null,
          oculto_conductor: req.query.ocultos === '1' ? true : { not: true },
        },
        orderBy: { fecha_inicio: 'desc' },
        take: enteroAcotado(req.query.limite, 30, 1, 100),
      });
      const viajes = await Promise.all(recorridos.map(async (r) => {
        const [lecturas, incidentes] = await Promise.all([
          prisma.lecturas_sensor.count({ where: { recorrido_id: r.id } }),
          prisma.incidentes.findMany({ where: { recorrido_id: r.id }, select: { tipo: true, nivel_riesgo: true } }),
        ]);
        const porTipo = {};
        for (const i of incidentes) porTipo[i.tipo || 'otro'] = (porTipo[i.tipo || 'otro'] || 0) + 1;
        return {
          id: r.id,
          fecha_inicio: r.fecha_inicio,
          fecha_fin: r.fecha_fin || null,
          en_curso: !r.fecha_fin,
          oculto: Boolean(r.oculto_conductor),
          lecturas,
          total_incidentes: incidentes.length,
          graves: incidentes.filter((i) => i.nivel_riesgo === 'alto').length,
          por_tipo: porTipo,
        };
      }));
      res.json(viajes);
    } catch (error) {
      responderError(res, error);
    }
  });

  // Ocultar (o volver a mostrar) un viaje en «Mis viajes». El viaje en curso no se puede ocultar.
  router.patch('/viajes/:id', verificarToken, soloConductor, async (req, res) => {
    try {
      if (!esUuid(req.params.id)) return res.status(400).json({ error: 'id no es un UUID válido' });
      if (typeof req.body?.oculto !== 'boolean') return res.status(400).json({ error: 'Envía oculto: true o false' });
      const recorrido = await prisma.recorridos.findFirst({ where: { id: req.params.id, conductor_id: req.conductor.id, eliminado_en: null } });
      if (!recorrido) return res.status(404).json({ error: 'No tienes un viaje con ese id' });
      if (req.body.oculto && !recorrido.fecha_fin) {
        return res.status(409).json({ error: 'Este viaje está en curso: finalízalo antes de ocultarlo' });
      }
      const actualizado = await prisma.recorridos.update({ where: { id: recorrido.id }, data: { oculto_conductor: req.body.oculto } });
      await registrarAuditoria(prisma, req.usuario.id, req.body.oculto ? 'ocultar_viaje' : 'mostrar_viaje', recorrido.id, {
        entidad: 'recorrido', entidad_id: recorrido.id, ...trazaDe(req),
        antes: { oculto: Boolean(recorrido.oculto_conductor) }, despues: { oculto: req.body.oculto },
      });
      res.json({ id: actualizado.id, oculto: Boolean(actualizado.oculto_conductor) });
    } catch (error) {
      responderError(res, error);
    }
  });

  router.post('/viajes/:id/finalizar', verificarToken, soloConductor, async (req, res) => {
    try {
      if (!esUuid(req.params.id)) return res.status(400).json({ error: 'id no es un UUID válido' });
      const recorrido = await prisma.recorridos.findFirst({ where: { id: req.params.id, conductor_id: req.conductor.id, eliminado_en: null } });
      if (!recorrido) return res.status(404).json({ error: 'No tienes un recorrido con ese id' });
      if (recorrido.fecha_fin) return res.json({ recorrido });
      const cerrado = await prisma.recorridos.update({ where: { id: recorrido.id }, data: { fecha_fin: new Date() } });
      estadoVelocidad.delete(recorrido.id);
      await registrarAuditoria(prisma, req.usuario.id, 'finalizar_viaje', recorrido.id, { entidad: 'recorrido', entidad_id: recorrido.id, ...trazaDe(req) });
      res.json({ recorrido: cerrado });
    } catch (error) {
      responderError(res, error);
    }
  });

  return router;
}

module.exports = { crearRutasViaje, coordenadasValidas, cruzaLimiteVelocidad, conductorDelToken, vehiculoParaViaje };
