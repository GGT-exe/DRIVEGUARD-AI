// rutasRecuperacion.js — «¿Olvidaste tu contraseña?»
//   POST /recuperar/solicitar     {correo}                              envía un código de 6 dígitos por correo
//   POST /recuperar/restablecer   {correo, codigo, nueva_contrasena}    cambia la contraseña con ese código
//
// Seguridad:
//   - La respuesta de /solicitar es la misma exista o no la cuenta (nadie puede averiguar qué correos hay).
//   - El código se guarda cifrado (SHA-256), vence a los 15 minutos, sirve una sola vez
//     y se bloquea a los 5 intentos fallidos. Pedir uno nuevo anula los anteriores.
//   - Necesita el correo configurado (BREVO_API_KEY y CORREO_REMITENTE en Render, o SMTP). Sin correo, en
//     producción responde 503 y la contraseña la restablece un administrador desde «Usuarios».
//     Fuera de producción, sin SMTP, el código se devuelve en la respuesta para poder probar.

const express = require('express');
const crypto = require('node:crypto');
const { hashPassword } = require('./auth');
const { registrarAuditoria } = require('./auditoria');
const { responderError } = require('./manejarError');
const logger = require('./logger');

const MINUTOS_VIGENCIA = 15;
const INTENTOS_MAXIMOS = 5;
const LARGO_MINIMO = 8;
const RESPUESTA_GENERICA = 'Si el correo está registrado, te enviamos un código de 6 dígitos. Revisa tu bandeja de entrada y el correo no deseado.';

const hash = (texto) => crypto.createHash('sha256').update(String(texto)).digest('hex');
const nuevoCodigo = () => String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');

function crearRutasRecuperacion({ prisma, obtenerTransporte, buscarUsuarioPorCorreo, limite = (req, res, next) => next() }) {
  const router = express.Router();
  const produccion = () => process.env.NODE_ENV === 'production';

  router.post('/recuperar/solicitar', limite, async (req, res) => {
    try {
      const correo = String(req.body?.correo || '').trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) return res.status(400).json({ error: 'Escribe un correo válido' });

      const transporte = obtenerTransporte();
      if (!transporte && produccion()) {
        return res.status(503).json({
          error: 'El envío de correos no está configurado todavía. Pide a un administrador que te asigne una contraseña nueva desde «Usuarios».',
        });
      }

      const usuario = await buscarUsuarioPorCorreo(correo);
      if (!usuario || !usuario.activo) return res.json({ mensaje: RESPUESTA_GENERICA });

      // Un código nuevo anula los anteriores.
      await prisma.recuperaciones_contrasena.updateMany({ where: { usuario_id: usuario.id, usado: false }, data: { usado: true } });
      const codigo = nuevoCodigo();
      await prisma.recuperaciones_contrasena.create({
        data: {
          usuario_id: usuario.id,
          codigo_hash: hash(`${usuario.id}:${codigo}`),
          expira: new Date(Date.now() + MINUTOS_VIGENCIA * 60 * 1000),
          usado: false,
          intentos: 0,
        },
      });
      await registrarAuditoria(prisma, usuario.id, 'solicitar_recuperacion', usuario.correo);

      if (!transporte) {
        logger.warn(`[recuperar] SMTP no configurado: código para ${usuario.correo} = ${codigo} (solo fuera de producción)`);
        return res.json({ mensaje: RESPUESTA_GENERICA, codigo_desarrollo: codigo });
      }

      try {
        await transporte.sendMail({
          from: process.env.SMTP_FROM || process.env.SMTP_USER || 'driveguard@localhost',
          to: usuario.correo,
          subject: 'DriveGuard AI — código para restablecer tu contraseña',
          text: `Hola ${usuario.nombre}:\n\nTu código para restablecer la contraseña de DriveGuard AI es:\n\n    ${codigo}\n\nVence en ${MINUTOS_VIGENCIA} minutos. Si no lo pediste, ignora este correo: tu contraseña no cambia.`,
        });
      } catch (error) {
        logger.error(`[recuperar] No se pudo enviar el correo: ${error.message}`);
        return res.status(502).json({ error: 'No se pudo enviar el correo en este momento. Intenta de nuevo en unos minutos.' });
      }
      res.json({ mensaje: RESPUESTA_GENERICA });
    } catch (error) {
      responderError(res, error);
    }
  });

  router.post('/recuperar/restablecer', limite, async (req, res) => {
    try {
      const correo = String(req.body?.correo || '').trim();
      const codigo = String(req.body?.codigo || '').trim();
      const nueva = String(req.body?.nueva_contrasena || '');
      if (!correo || !/^\d{6}$/.test(codigo)) return res.status(400).json({ error: 'Escribe tu correo y el código de 6 dígitos' });
      if (nueva.length < LARGO_MINIMO) return res.status(400).json({ error: `La contraseña nueva debe tener al menos ${LARGO_MINIMO} caracteres` });

      const invalido = () => res.status(400).json({ error: 'El código no es válido o ya venció. Pide uno nuevo.' });
      const usuario = await buscarUsuarioPorCorreo(correo);
      if (!usuario || !usuario.activo) return invalido();

      const pendientes = await prisma.recuperaciones_contrasena.findMany({
        where: { usuario_id: usuario.id, usado: false }, orderBy: { fecha: 'desc' }, take: 1,
      });
      const solicitud = pendientes[0];
      if (!solicitud || new Date(solicitud.expira) < new Date() || solicitud.intentos >= INTENTOS_MAXIMOS) return invalido();

      if (solicitud.codigo_hash !== hash(`${usuario.id}:${codigo}`)) {
        const intentos = solicitud.intentos + 1;
        await prisma.recuperaciones_contrasena.update({
          where: { id: solicitud.id }, data: { intentos, usado: intentos >= INTENTOS_MAXIMOS },
        });
        return intentos >= INTENTOS_MAXIMOS
          ? res.status(400).json({ error: 'Demasiados intentos con ese código. Pide uno nuevo.' })
          : invalido();
      }

      const contrasena_hash = await hashPassword(nueva);
      await prisma.usuarios.update({ where: { id: usuario.id }, data: { contrasena_hash } });
      if (await prisma.conductores.findUnique({ where: { correo: usuario.correo } })) {
        await prisma.conductores.update({ where: { correo: usuario.correo }, data: { contrasena_hash } });
      }
      await prisma.recuperaciones_contrasena.update({ where: { id: solicitud.id }, data: { usado: true } });
      await registrarAuditoria(prisma, usuario.id, 'restablecer_contrasena', usuario.correo);
      res.json({ mensaje: 'Listo: tu contraseña cambió. Ya puedes iniciar sesión con la nueva.' });
    } catch (error) {
      responderError(res, error);
    }
  });

  return router;
}

module.exports = { crearRutasRecuperacion, MINUTOS_VIGENCIA, INTENTOS_MAXIMOS };
