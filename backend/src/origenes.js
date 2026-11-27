// origenes.js — qué páginas web pueden llamar a la API (CORS) y conectarse a Socket.io.
//
// Se permiten:
//   1. Las direcciones de CORS_ORIGIN (separadas por coma), por ejemplo
//      https://driveguard-ai-4env.onrender.com,http://localhost:5173
//   2. Siempre: los dashboards del proyecto publicados en Render
//      (https://driveguard….onrender.com) y el dashboard local (localhost:5173),
//      para que un cambio de dirección en Render no deje el login sin funcionar.
// Sin CORS_ORIGIN se permite cualquier origen (útil en desarrollo).

const PATRONES_SIEMPRE = [
  /^https:\/\/driveguard[a-z0-9-]*\.onrender\.com$/,
  /^http:\/\/localhost:5173$/,
  /^http:\/\/127\.0\.0\.1:5173$/,
];

function listaCorsOrigin() {
  return (process.env.CORS_ORIGIN || '').split(',').map((o) => o.trim().replace(/\/$/, '')).filter(Boolean);
}

function origenPermitido(origen) {
  if (!origen) return true; // peticiones sin navegador (simulador, curl, sensores)
  const lista = listaCorsOrigin();
  if (lista.length === 0) return true;
  return lista.includes(origen) || PATRONES_SIEMPRE.some((p) => p.test(origen));
}

// Formato que esperan cors() y Socket.io: callback(error, permitido)
function opcionesOrigen(origen, callback) {
  callback(null, origenPermitido(origen));
}

module.exports = { origenPermitido, opcionesOrigen, listaCorsOrigin };
