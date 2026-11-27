// manejarError.js
// Historia 26 — función única para registrar un error: lo manda al logger
// (siempre) y a Sentry (solo en producción), con contexto de qué endpoint
// y qué datos tenía la petición, para poder priorizarlo después.

const logger = require('./logger');
const { Sentry } = require('./monitoreo');

/**
 * @param {Error} error
 * @param {string} contexto  nombre del endpoint, ej: "POST /lecturas"
 * @param {object} extra     datos útiles para diagnosticar (sin info sensible)
 */
function manejarError(error, contexto, extra = {}) {
  logger.error(`[${contexto}] ${error.message}`, { stack: error.stack, ...extra });

  if (process.env.NODE_ENV === 'production') {
    Sentry.captureException(error, { extra: { contexto, ...extra } });
  }
}

/**
 * H26 #10 / US-28 — responde un 500 sin exponer detalles internos (nombres de tablas,
 * consultas SQL, rutas del servidor). El detalle completo queda en el log y en Sentry.
 * Fuera de producción se agrega `detalle` para facilitar la depuración.
 */
function responderError(res, error, contexto) {
  const req = res.req || {};
  manejarError(error, contexto || `${req.method || ''} ${req.originalUrl || ''}`.trim());
  if (res.headersSent) return;
  const cuerpo = { error: 'Error interno del servidor. Intenta de nuevo en unos minutos.' };
  if (process.env.NODE_ENV !== 'production') cuerpo.detalle = error?.message;
  res.status(500).json(cuerpo);
}

module.exports = { manejarError, responderError };
