// rutasFlotas.js
// US-34 — Varias flotas en el mismo sistema.
//   GET  /flotas                 flotas con cuántos conductores y vehículos tiene cada una
//   POST /flotas                 crear una flota {nombre, descripcion}          (admin)
//   GET  /flotas/miembros        conductores y usuarios con su flota            (admin)
//   PUT  /flotas/asignar         {tipo: conductor|vehiculo|usuario, id, flota_id|null} (admin)
//
// Un usuario con flota_id solo ve los datos de esa flota (ver filtroFlota en server.js)
// y solo recibe las alertas de esa flota por Socket.io (sockets.js).

const express = require('express');
const { esUuid } = require('./validaciones');
const { registrarAuditoria } = require('./auditoria');
const { limpiarCacheFlotas } = require('./sockets');

const MODELOS = { conductor: 'conductores', vehiculo: 'vehiculos', usuario: 'usuarios' };

function crearRutasFlotas({ prisma, verificarToken, verificarRol }) {
  const router = express.Router();
  const soloAdmin = verificarRol('administrador');

  router.get('/flotas', verificarToken, verificarRol('supervisor', 'gerente', 'administrador'), async (req, res) => {
    try {
      const where = req.usuario.flota_id ? { id: req.usuario.flota_id } : undefined;
      const flotas = await prisma.flotas.findMany({ where, orderBy: { nombre: 'asc' } });
      const conConteo = await Promise.all(flotas.map(async (f) => ({
        ...f,
        conductores: await prisma.conductores.count({ where: { flota_id: f.id } }),
        vehiculos: await prisma.vehiculos.count({ where: { flota_id: f.id } }),
      })));
      res.json(conConteo);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  router.post('/flotas', verificarToken, soloAdmin, async (req, res) => {
    try {
      const nombre = String(req.body?.nombre || '').trim();
      if (!nombre || nombre.length > 100) return res.status(400).json({ error: 'nombre es obligatorio (máx. 100 caracteres)' });
      const existe = await prisma.flotas.findUnique({ where: { nombre } });
      if (existe) return res.status(409).json({ error: 'Ya existe una flota con ese nombre' });
      const flota = await prisma.flotas.create({
        data: { nombre, descripcion: req.body?.descripcion ? String(req.body.descripcion).slice(0, 300) : null },
      });
      await registrarAuditoria(prisma, req.usuario.id, 'crear_flota', nombre);
      res.status(201).json(flota);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  router.get('/flotas/miembros', verificarToken, soloAdmin, async (req, res) => {
    try {
      const [conductores, usuarios, vehiculos] = await Promise.all([
        prisma.conductores.findMany({ select: { id: true, nombre: true, flota_id: true }, orderBy: { nombre: 'asc' } }),
        prisma.usuarios.findMany({ select: { id: true, nombre: true, rol: true, flota_id: true }, orderBy: { nombre: 'asc' } }),
        prisma.vehiculos.findMany({ select: { id: true, placa: true, flota_id: true }, orderBy: { placa: 'asc' } }),
      ]);
      res.json({ conductores, usuarios, vehiculos });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  router.put('/flotas/asignar', verificarToken, soloAdmin, async (req, res) => {
    try {
      const { tipo, id } = req.body || {};
      const flota_id = req.body?.flota_id ?? null;
      const modelo = MODELOS[tipo];
      if (!modelo) return res.status(400).json({ error: "tipo debe ser 'conductor', 'vehiculo' o 'usuario'" });
      if (!esUuid(id)) return res.status(400).json({ error: 'id no es un UUID válido' });
      if (flota_id !== null) {
        if (!esUuid(flota_id)) return res.status(400).json({ error: 'flota_id no es un UUID válido' });
        const flota = await prisma.flotas.findUnique({ where: { id: flota_id } });
        if (!flota) return res.status(404).json({ error: 'La flota no existe' });
      }
      const existe = await prisma[modelo].findUnique({ where: { id } });
      if (!existe) return res.status(404).json({ error: `No existe ese ${tipo}` });

      await prisma[modelo].update({ where: { id }, data: { flota_id } });
      limpiarCacheFlotas(); // las alertas usan la nueva flota de inmediato
      await registrarAuditoria(prisma, req.usuario.id, 'asignar_flota', `${tipo} ${id} -> ${flota_id || 'sin flota'}`);
      res.json({ tipo, id, flota_id, aviso: tipo === 'usuario' ? 'El usuario debe volver a iniciar sesión para ver su nueva flota.' : undefined });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  return router;
}

module.exports = { crearRutasFlotas };
