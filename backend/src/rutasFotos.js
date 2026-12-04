// US-05 con el celular — fotos de emergencia.
// En «Mi viaje», cuando el celular del conductor detecta una frenada, aceleración brusca o
// exceso de velocidad, toma una foto con la cámara delantera (conductor) y otra con la trasera
// (vía), las une en una sola imagen y la envía junto con la lectura (POST /lecturas, campo `imagen`). El backend la guarda en el incidente
// que crea esa lectura y avisa en vivo que el incidente trae foto.
//
// Rutas:
//   GET /incidentes/fotos?limite=20   emergencias con foto (sin la imagen, para que sea liviano),
//                                     con el viaje al que pertenece (viaje_inicio, viaje_fin)
//   GET /incidentes/:id/foto          la imagen de un incidente
// Cada usuario ve lo mismo que en el historial: el conductor solo lo suyo, quien tiene
// flota asignada solo su flota, y el administrador todo.

const express = require('express');
const { esUuid, enteroAcotado } = require('./validaciones');
const { responderError } = require('./manejarError');

// Una foto JPEG de 960 px pesa ~100-200 KB en base64; se acepta hasta ~1,5 MB.
const MAX_CARACTERES_FOTO = 2_000_000;
const FORMATO_FOTO = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

/** Devuelve la foto si es una imagen válida en base64 (data URL) y no es demasiado grande; si no, null. */
function fotoValida(imagen) {
  if (typeof imagen !== 'string' || imagen.length > MAX_CARACTERES_FOTO) return null;
  return FORMATO_FOTO.test(imagen) ? imagen : null;
}

function crearRutasFotos({ prisma, verificarToken, flotaDelUsuario, obtenerConductorUsuario }) {
  const router = express.Router();

  // Recorridos que el usuario puede ver; null = todos (administrador o sin flota asignada).
  async function recorridosVisibles(usuario) {
    let conductores = null;
    if (usuario.rol === 'conductor') {
      const propio = await obtenerConductorUsuario(prisma, usuario);
      conductores = propio ? [propio.id] : [];
    } else {
      const flota = flotaDelUsuario(usuario);
      if (flota) {
        conductores = (await prisma.conductores.findMany({ where: { flota_id: flota }, select: { id: true } })).map((c) => c.id);
      }
    }
    if (conductores === null) return null;
    if (conductores.length === 0) return [];
    return (await prisma.recorridos.findMany({ where: { conductor_id: { in: conductores }, eliminado_en: null }, select: { id: true } })).map((r) => r.id);
  }

  router.get('/incidentes/fotos', verificarToken, async (req, res) => {
    try {
      const limite = enteroAcotado(req.query.limite, 20, 1, 100);
      const visibles = await recorridosVisibles(req.usuario);
      if (visibles && visibles.length === 0) return res.json([]);

      const incidentes = await prisma.incidentes.findMany({
        where: { imagen_url: { not: null }, ...(visibles ? { recorrido_id: { in: visibles } } : {}) },
        orderBy: { fecha: 'desc' },
        take: limite,
        select: { id: true, tipo: true, nivel_riesgo: true, fecha: true, recorrido_id: true },
      });

      // Nombre del conductor de cada incidente (por su recorrido).
      const idsRecorridos = [...new Set(incidentes.map((i) => i.recorrido_id).filter(Boolean))];
      const recorridos = idsRecorridos.length
        ? await prisma.recorridos.findMany({ where: { id: { in: idsRecorridos } }, select: { id: true, conductor_id: true, fecha_inicio: true, fecha_fin: true, eliminado_en: true } })
        : [];
      const idsConductores = [...new Set(recorridos.map((r) => r.conductor_id).filter(Boolean))];
      const conductores = idsConductores.length
        ? await prisma.conductores.findMany({ where: { id: { in: idsConductores } }, select: { id: true, nombre: true } })
        : [];
      const conductorDe = new Map(recorridos.map((r) => [r.id, r.conductor_id]));
      const viajeDe = new Map(recorridos.map((r) => [r.id, r]));
      const nombreDe = new Map(conductores.map((c) => [c.id, c.nombre]));

      // Las fotos de un viaje eliminado no se listan (siguen guardadas para la auditoría).
      res.json(incidentes.filter((i) => !viajeDe.get(i.recorrido_id)?.eliminado_en).map((i) => {
        const conductorId = conductorDe.get(i.recorrido_id) || null;
        const viaje = viajeDe.get(i.recorrido_id);
        return {
          ...i,
          conductor_id: conductorId,
          conductor: nombreDe.get(conductorId) || null,
          // De qué viaje es la foto: inicio y fin del recorrido (fin null = en curso).
          viaje_inicio: viaje?.fecha_inicio || null,
          viaje_fin: viaje?.fecha_fin || null,
        };
      }));
    } catch (error) {
      responderError(res, error);
    }
  });

  router.get('/incidentes/:id/foto', verificarToken, async (req, res) => {
    try {
      const { id } = req.params;
      if (!esUuid(id)) return res.status(400).json({ error: 'id no es un UUID válido' });
      const incidente = await prisma.incidentes.findUnique({ where: { id }, select: { id: true, imagen_url: true, recorrido_id: true } });
      if (!incidente || !incidente.imagen_url) return res.status(404).json({ error: 'Ese incidente no tiene foto' });

      const visibles = await recorridosVisibles(req.usuario);
      if (visibles && !visibles.includes(incidente.recorrido_id)) {
        return res.status(403).json({ error: 'No tienes acceso a este incidente' });
      }
      res.json({ id: incidente.id, imagen: incidente.imagen_url });
    } catch (error) {
      responderError(res, error);
    }
  });

  return router;
}

module.exports = { crearRutasFotos, fotoValida, MAX_CARACTERES_FOTO };
