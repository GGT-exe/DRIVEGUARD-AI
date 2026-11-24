// middlewareSimulador.js
// US-28 — acepta un token JWT válido O la clave del simulador (cabecera x-api-key).
// Los sensores/simulador no inician sesión, así que se identifican con
// SIMULATOR_API_KEY (variable de entorno en Render y en el .env del simulador).

const crypto = require('crypto');
const { verificarToken } = require('./middlewareAuth');

function claveValida(recibida) {
  const esperada = process.env.SIMULATOR_API_KEY;
  if (!esperada || typeof recibida !== 'string') return false;
  const a = Buffer.from(recibida);
  const b = Buffer.from(esperada);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function verificarTokenOClave(req, res, next) {
  if (req.headers['x-api-key']) {
    if (claveValida(req.headers['x-api-key'])) return next();
    return res.status(401).json({ error: 'Clave inválida' });
  }
  return verificarToken(req, res, next);
}

module.exports = { verificarTokenOClave, claveValida };
