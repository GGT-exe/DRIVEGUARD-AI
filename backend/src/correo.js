// correo.js
// Historia 21 — envío por correo de las notificaciones críticas a los gerentes
// y administradores activos.
//
// Dos formas de enviar (configurarlas en Render → Environment):
//   1. Brevo por HTTPS (la que se usa en Render): BREVO_API_KEY y CORREO_REMITENTE (el correo
//      verificado en Brevo como remitente). Desde el 26/09/2025 el plan gratuito de Render
//      bloquea los puertos de correo (25, 465 y 587), así que SMTP no sale desde Render gratis.
//   2. SMTP (para el computador o un plan pago): SMTP_HOST, SMTP_PORT (587 por defecto),
//      SMTP_SECURE ("true" para el puerto 465), SMTP_USER, SMTP_PASS, SMTP_FROM (opcional).
//   DASHBOARD_URL (opcional): enlace al dashboard dentro del correo.
// Si no hay ninguna configurada, NO se envía nada: solo se avisa en el log
// (la notificación igual queda guardada y llega al dashboard).

const nodemailer = require('nodemailer');
const logger = require('./logger');
const { normalizarRol } = require('./middlewareRol');

const ROLES_DESTINATARIOS = ['gerente', 'administrador'];
const URL_BREVO = 'https://api.brevo.com/v3/smtp/email';

let transporteCache;

// «Nombre <correo@x.co>» o «correo@x.co» → { name?, email }
function direccion(texto) {
  const m = String(texto || '').match(/^\s*(.*?)\s*<([^>]+)>\s*$/);
  return m ? { ...(m[1] ? { name: m[1].replace(/^"|"$/g, '') } : {}), email: m[2].trim() } : { email: String(texto).trim() };
}

/**
 * Transporte con la misma interfaz que nodemailer (sendMail) que envía por la API HTTPS de Brevo.
 * Acepta from, to (texto separado por comas o lista), subject, text, html y attachments
 * ({ filename, content: Buffer }).
 */
function crearTransporteBrevo(apiKey, { fetchImpl = fetch, remitente = process.env.CORREO_REMITENTE } = {}) {
  return {
    async sendMail({ from, to, subject, text, html, attachments }) {
      const destinatarios = (Array.isArray(to) ? to : String(to || '').split(','))
        .map((d) => d.trim()).filter(Boolean).map(direccion);
      const cuerpo = {
        sender: { name: 'DriveGuard AI', ...direccion(remitente || from) },
        to: destinatarios,
        subject,
        ...(text ? { textContent: text } : {}),
        ...(html ? { htmlContent: html } : {}),
        ...(attachments?.length
          ? { attachment: attachments.map((a) => ({ name: a.filename, content: Buffer.from(a.content).toString('base64') })) }
          : {}),
      };
      const r = await fetchImpl(URL_BREVO, {
        method: 'POST',
        headers: { 'api-key': apiKey, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(cuerpo),
      });
      if (!r.ok) {
        const detalle = typeof r.text === 'function' ? await r.text().catch(() => '') : '';
        throw new Error(`Brevo respondió ${r.status}: ${detalle.slice(0, 200)}`);
      }
      return typeof r.json === 'function' ? r.json().catch(() => ({})) : {};
    },
  };
}

function crearTransporte() {
  if (process.env.BREVO_API_KEY) return crearTransporteBrevo(process.env.BREVO_API_KEY);
  if (!process.env.SMTP_HOST) return null;
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === 'true',
    auth: process.env.SMTP_USER
      ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
      : undefined,
  });
}

function transportePorDefecto() {
  if (transporteCache === undefined) transporteCache = crearTransporte();
  return transporteCache;
}

async function obtenerDestinatarios(prisma) {
  const usuarios = await prisma.usuarios.findMany({
    where: { activo: true },
    select: { correo: true, rol: true },
  });
  return usuarios
    .filter((u) => u.correo && ROLES_DESTINATARIOS.includes(normalizarRol(u.rol)))
    .map((u) => u.correo);
}

/**
 * Envía la notificación por correo. Nunca lanza: un fallo de SMTP no debe
 * romper el flujo de las lecturas del sensor.
 * @returns {Promise<{enviado: boolean, motivo?: string, destinatarios?: string[]}>}
 */
async function enviarCorreoNotificacion(prisma, notificacion, { transporte } = {}) {
  try {
    const t = transporte === undefined ? transportePorDefecto() : transporte;
    if (!t) {
      logger.warn('[correo] El correo no está configurado (BREVO_API_KEY o SMTP_HOST): la notificación no se envió por correo');
      return { enviado: false, motivo: 'smtp_no_configurado' };
    }

    const destinatarios = await obtenerDestinatarios(prisma);
    if (destinatarios.length === 0) {
      logger.warn('[correo] No hay gerentes ni administradores activos con correo para notificar');
      return { enviado: false, motivo: 'sin_destinatarios' };
    }

    const enlace = process.env.DASHBOARD_URL ? `\n\nAbrir el dashboard: ${process.env.DASHBOARD_URL}` : '';
    await t.sendMail({
      from: process.env.SMTP_FROM || process.env.SMTP_USER || 'driveguard@localhost',
      to: destinatarios.join(', '),
      subject: `[DriveGuard AI] Alerta ${notificacion.severidad}: ${notificacion.tipo.replace(/_/g, ' ')}`,
      text: `${notificacion.mensaje}\n\nTipo: ${notificacion.tipo}\nSeveridad: ${notificacion.severidad}\nFecha: ${new Date(notificacion.fecha || Date.now()).toLocaleString('es-CO')}${enlace}`,
    });

    return { enviado: true, destinatarios };
  } catch (error) {
    logger.error(`[correo] No se pudo enviar la notificación: ${error.message}`);
    return { enviado: false, motivo: 'error_envio' };
  }
}

module.exports = { enviarCorreoNotificacion, obtenerDestinatarios, transportePorDefecto, crearTransporteBrevo, ROLES_DESTINATARIOS };
