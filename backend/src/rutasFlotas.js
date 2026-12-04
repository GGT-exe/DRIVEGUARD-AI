// rutasFlotas.js
// US-34 — Varias flotas en el mismo sistema.
//   GET  /flotas                 flotas con cuántos conductores y vehículos tiene cada una
//   POST /flotas                 crear una flota {nombre, descripcion}          (admin)
//   GET  /flotas/miembros        conductores y usuarios con su flota            (admin)
//   PUT  /flotas/asignar         {tipo: conductor|vehiculo|usuario, id, flota_id|null} (admin)
//   PATCH  /flotas/:id           {nombre?, descripcion?, motivo}  editar          (admin, gerente)
//   DELETE /flotas/:id           {motivo, confirmacion: nombre}   eliminar        (admin, gerente)
//     Solo se elimina una flota vacía: si tiene conductores, vehículos, usuarios o sistemas externos,
//     responde 409 con cuántos hay, para moverlos antes. Un gerente con flota asignada solo edita o
//     elimina la suya. Cada cambio queda en la auditoría (cuenta, rol, IP, motivo, antes y después).
//
// Un usuario con flota_id solo ve los datos de esa flota (ver filtroFlota en server.js)
// y solo recibe las alertas de esa flota por Socket.io (sockets.js).

const express = require('express');
const { responderError } = require('./manejarError'); // H26 #10
const { esUuid } = require('./validaciones');
const { registrarAuditoria, trazaDe } = require('./auditoria');
const { z } = require('zod');

const motivoZ = z.string({ error: 'El motivo es obligatorio' }).trim()
  .min(10, 'El motivo debe tener al menos 10 caracteres').max(500, 'El motivo puede tener hasta 500 caracteres');
const esquemaEdicion = z.object({
  motivo: motivoZ,
  nombre: z.string().trim().min(1, 'El nombre no puede quedar vacío').max(100, 'El nombre puede tener hasta 100 caracteres').optional(),
  descripcion: z.string().trim().max(300, 'La descripción puede tener hasta 300 caracteres').nullable().optional(),
}).strict();
const esquemaEliminar = z.object({ motivo: motivoZ, confirmacion: z.string({ error: 'Escribe el nombre de la flota para confirmar' }) }).passthrough();
const errorZod = (r) => (r.error.issues[0].code === 'unrecognized_keys' ? `Campos no editables: ${r.error.issues[0].keys.join(', ')}` : r.error.issues[0].message);
const { limpiarCacheFlotas } = require('./sockets');

const MODELOS = { conductor: 'conductores', vehiculo: 'vehiculos', usuario: 'usuarios' };

function crearRutasFlotas({ prisma, verificarToken, verificarRol }) {
  const router = express.Router();
  const soloAdmin = verificarRol('administrador');
  const gestores = verificarRol('administrador', 'gerente');

  async function cuentaDe(db, usuario) {
    const u = await db.usuarios.findUnique({ where: { id: usuario.id }, select: { id: true, nombre: true, correo: true, rol: true } }).catch(() => null);
    return { id: usuario.id, nombre: u?.nombre || null, correo: u?.correo || usuario.correo || null, rol: u?.rol || usuario.rol || null };
  }

  // La flota si existe y el usuario la puede gestionar (un gerente con flota asignada, solo la suya).
  async function flotaGestionable(req, res) {
    const { id } = req.params;
    if (!esUuid(id)) { res.status(400).json({ error: 'id no es un UUID válido' }); return null; }
    const flota = await prisma.flotas.findUnique({ where: { id } });
    if (!flota) { res.status(404).json({ error: 'La flota no existe' }); return null; }
    const rol = String(req.usuario.rol || '').toLowerCase();
    if (rol === 'gerente' && req.usuario.flota_id && req.usuario.flota_id !== id) {
      res.status(403).json({ error: 'Solo puedes gestionar tu propia flota' }); return null;
    }
    return flota;
  }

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
      responderError(res, error);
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
      responderError(res, error);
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
      responderError(res, error);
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
      responderError(res, error);
    }
  });

  router.patch('/flotas/:id', verificarToken, gestores, async (req, res) => {
    try {
      const flota = await flotaGestionable(req, res);
      if (!flota) return;
      const datos = esquemaEdicion.safeParse(req.body || {});
      if (!datos.success) return res.status(400).json({ error: errorZod(datos) });
      const { motivo, ...cambios } = datos.data;
      const antes = {};
      const despues = {};
      for (const [campo, valor] of Object.entries(cambios)) {
        const nuevo = valor === '' ? null : valor;
        if ((flota[campo] ?? null) !== (nuevo ?? null)) { antes[campo] = flota[campo] ?? null; despues[campo] = nuevo ?? null; }
      }
      if (!Object.keys(despues).length) return res.status(400).json({ error: 'No hay cambios para guardar' });
      if (despues.nombre) {
        const otra = await prisma.flotas.findUnique({ where: { nombre: despues.nombre } });
        if (otra && otra.id !== flota.id) return res.status(409).json({ error: 'Ya existe una flota con ese nombre' });
      }
      const actualizada = await prisma.$transaction(async (tx) => {
        const f = await tx.flotas.update({ where: { id: flota.id }, data: despues });
        await registrarAuditoria(tx, req.usuario.id, 'flota_editada', `${flota.nombre}: ${Object.keys(despues).join(', ')}`, {
          entidad: 'flota', entidad_id: flota.id, ...trazaDe(req), motivo, antes, despues, impacto: { cuenta: await cuentaDe(tx, req.usuario) },
        }, { estricto: true });
        return f;
      });
      res.json({ ...actualizada, cambios: { antes, despues } });
    } catch (error) {
      responderError(res, error);
    }
  });

  router.delete('/flotas/:id', verificarToken, gestores, async (req, res) => {
    try {
      const flota = await flotaGestionable(req, res);
      if (!flota) return;
      const datos = esquemaEliminar.safeParse(req.body || {});
      if (!datos.success) return res.status(400).json({ error: errorZod(datos) });
      if (String(datos.data.confirmacion).trim() !== flota.nombre) {
        return res.status(400).json({ error: `Para confirmar escribe el nombre exacto de la flota: ${flota.nombre}` });
      }
      const [conductores, vehiculos, usuarios, sistemas] = await Promise.all([
        prisma.conductores.count({ where: { flota_id: flota.id } }),
        prisma.vehiculos.count({ where: { flota_id: flota.id } }),
        prisma.usuarios.count({ where: { flota_id: flota.id } }),
        prisma.clientes_api ? prisma.clientes_api.count({ where: { flota_id: flota.id } }) : 0,
      ]);
      if (conductores + vehiculos + usuarios + sistemas > 0) {
        return res.status(409).json({
          error: `La flota no está vacía: ${conductores} conductor(es), ${vehiculos} vehículo(s), ${usuarios} usuario(s) y ${sistemas} sistema(s) externo(s). Muévelos a otra flota o a «Sin flota» antes de eliminarla.`,
          conductores, vehiculos, usuarios, sistemas_externos: sistemas,
        });
      }
      await prisma.$transaction(async (tx) => {
        await tx.flotas.delete({ where: { id: flota.id } });
        await registrarAuditoria(tx, req.usuario.id, 'flota_eliminada', flota.nombre, {
          entidad: 'flota', entidad_id: flota.id, ...trazaDe(req), motivo: datos.data.motivo,
          antes: { nombre: flota.nombre, descripcion: flota.descripcion ?? null }, impacto: { cuenta: await cuentaDe(tx, req.usuario) },
        }, { estricto: true });
      });
      limpiarCacheFlotas();
      res.json({ id: flota.id, nombre: flota.nombre, eliminada: true });
    } catch (error) {
      responderError(res, error);
    }
  });

  return router;
}

module.exports = { crearRutasFlotas };
