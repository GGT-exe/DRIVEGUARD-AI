// rutasUsuarios.js
// US-19 — el administrador crea, edita y desactiva usuarios y asigna roles.
//   POST /usuarios       {nombre, correo, contrasena, rol, flota_id?}   crea un usuario con cualquier rol
//   PUT  /usuarios/:id   {nombre?, rol?, activo?, flota_id?}          cambia datos, rol o estado
// (GET /usuarios está en rutasAuditoria.js.)
//
// El registro público (POST /registro) solo crea conductores (US-39); los demás roles
// se crean aquí, con sesión de administrador. Todo cambio queda en la auditoría.

const express = require('express');
const { hashPassword } = require('./auth');
const { registrarAuditoria } = require('./auditoria');
const { esUuid } = require('./validaciones');
const { normalizarRol } = require('./middlewareRol');
const { responderError } = require('./manejarError');

const ROLES_VALIDOS = ['conductor', 'supervisor', 'gerente', 'administrador'];
const LARGO_MINIMO_CONTRASENA = 8;

const publico = (u) => ({ id: u.id, nombre: u.nombre, correo: u.correo, rol: u.rol, activo: u.activo, flota_id: u.flota_id || null });

async function flotaValida(prisma, flota_id) {
  if (flota_id === undefined || flota_id === null) return true;
  if (!esUuid(flota_id)) return false;
  return Boolean(await prisma.flotas.findUnique({ where: { id: flota_id } }));
}

function crearRutasUsuarios({ prisma, verificarToken, verificarRol }) {
  const router = express.Router();
  const soloAdmin = verificarRol('administrador');

  router.post('/usuarios', verificarToken, soloAdmin, async (req, res) => {
    try {
      const nombre = String(req.body?.nombre || '').trim();
      const correo = String(req.body?.correo || '').trim().toLowerCase();
      const contrasena = String(req.body?.contrasena || '');
      const rol = normalizarRol(req.body?.rol || '');
      const flota_id = req.body?.flota_id ?? null;

      if (!nombre || nombre.length > 100) return res.status(400).json({ error: 'nombre es obligatorio (máx. 100 caracteres)' });
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) return res.status(400).json({ error: 'correo no es válido' });
      if (contrasena.length < LARGO_MINIMO_CONTRASENA) return res.status(400).json({ error: `La contraseña debe tener al menos ${LARGO_MINIMO_CONTRASENA} caracteres` });
      if (!ROLES_VALIDOS.includes(rol)) return res.status(400).json({ error: `rol debe ser uno de: ${ROLES_VALIDOS.join(', ')}` });
      if (!(await flotaValida(prisma, flota_id))) return res.status(400).json({ error: 'flota_id no existe' });
      if (await prisma.usuarios.findUnique({ where: { correo } })) return res.status(409).json({ error: 'Ya existe un usuario con ese correo' });

      const contrasena_hash = await hashPassword(contrasena);
      const usuario = await prisma.usuarios.create({ data: { nombre, correo, contrasena_hash, rol, activo: true, flota_id } });
      if (rol === 'conductor' && !(await prisma.conductores.findUnique({ where: { correo } }))) {
        await prisma.conductores.create({ data: { nombre, correo, contrasena_hash, flota_id } });
      }
      await registrarAuditoria(prisma, req.usuario.id, 'crear_usuario', `${correo} (${rol})`);
      res.status(201).json(publico(usuario));
    } catch (error) {
      responderError(res, error);
    }
  });

  router.put('/usuarios/:id', verificarToken, soloAdmin, async (req, res) => {
    try {
      const { id } = req.params;
      if (!esUuid(id)) return res.status(400).json({ error: 'id no es un UUID válido' });
      const actual = await prisma.usuarios.findUnique({ where: { id } });
      if (!actual) return res.status(404).json({ error: 'No existe ese usuario' });

      const data = {};
      const cambios = [];
      if (req.body?.nombre !== undefined) {
        const nombre = String(req.body.nombre).trim();
        if (!nombre || nombre.length > 100) return res.status(400).json({ error: 'nombre no es válido' });
        data.nombre = nombre;
      }
      if (req.body?.rol !== undefined) {
        const rol = normalizarRol(req.body.rol);
        if (!ROLES_VALIDOS.includes(rol)) return res.status(400).json({ error: `rol debe ser uno de: ${ROLES_VALIDOS.join(', ')}` });
        if (rol !== normalizarRol(actual.rol)) cambios.push(['cambio_rol', `${actual.correo}: ${actual.rol} -> ${rol}`]);
        data.rol = rol;
      }
      if (req.body?.activo !== undefined) {
        if (typeof req.body.activo !== 'boolean') return res.status(400).json({ error: 'activo debe ser true o false' });
        if (req.body.activo !== actual.activo) cambios.push([req.body.activo ? 'activar_usuario' : 'desactivar_usuario', actual.correo]);
        data.activo = req.body.activo;
      }
      if (req.body?.contrasena !== undefined) {
        // El administrador asigna una contraseña nueva (sirve cuando alguien la olvida y no hay correo configurado).
        const nueva = String(req.body.contrasena);
        if (nueva.length < LARGO_MINIMO_CONTRASENA) return res.status(400).json({ error: `La contraseña debe tener al menos ${LARGO_MINIMO_CONTRASENA} caracteres` });
        data.contrasena_hash = await hashPassword(nueva);
        cambios.push(['restablecer_contrasena_admin', actual.correo]);
      }
      if (req.body?.flota_id !== undefined) {
        if (!(await flotaValida(prisma, req.body.flota_id))) return res.status(400).json({ error: 'flota_id no existe' });
        data.flota_id = req.body.flota_id;
      }
      if (!Object.keys(data).length) return res.status(400).json({ error: 'No hay cambios: envía nombre, rol, activo, contrasena o flota_id' });

      // Evita que el sistema quede sin administrador por un error propio.
      const esElMismo = id === req.usuario.id;
      if (esElMismo && (data.activo === false || (data.rol && data.rol !== 'administrador'))) {
        return res.status(400).json({ error: 'No puedes desactivarte ni quitarte el rol de administrador a ti mismo' });
      }

      const usuario = await prisma.usuarios.update({ where: { id }, data });
      if (data.contrasena_hash && await prisma.conductores.findUnique({ where: { correo: actual.correo } })) {
        await prisma.conductores.update({ where: { correo: actual.correo }, data: { contrasena_hash: data.contrasena_hash } });
      }
      for (const [accion, detalle] of cambios) await registrarAuditoria(prisma, req.usuario.id, accion, detalle);
      if (!cambios.length) await registrarAuditoria(prisma, req.usuario.id, 'editar_usuario', actual.correo);
      res.json({ ...publico(usuario), aviso: data.rol || data.flota_id !== undefined ? 'El usuario debe volver a iniciar sesión para ver el cambio.' : undefined });
    } catch (error) {
      responderError(res, error);
    }
  });

  return router;
}

module.exports = { crearRutasUsuarios, ROLES_VALIDOS };
