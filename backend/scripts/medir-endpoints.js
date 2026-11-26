// medir-endpoints.js — US-33
// Mide el tiempo de respuesta de los endpoints (nuevos y anteriores) contra un
// backend real y guarda la tabla en docs/evidencias/US-33-tiempos-endpoints.md.
//
// Uso (token de un usuario ADMINISTRADOR, sacado del login del dashboard):
//   API_URL=https://driveguard-backend-xxxx.onrender.com TOKEN=eyJ... node scripts/medir-endpoints.js
// En PowerShell:  $env:API_URL="..."; $env:TOKEN="..."; node scripts/medir-endpoints.js
// Opcional: REPETICIONES=10

const fs = require('fs');
const path = require('path');

const API_URL = (process.env.API_URL || 'http://localhost:4000').replace(/\/$/, '');
const TOKEN = process.env.TOKEN;
const REPETICIONES = Number(process.env.REPETICIONES || 10);

const ENDPOINTS = [
  ['US-30', '/ranking/conductores?periodo=semana'],
  ['US-30', '/ranking/conductores?periodo=mes'],
  ['US-31', '/reportes/flota?formato=json'],
  ['US-31', '/reportes/envios'],
  ['US-38', '/ia/recorridos-recientes?limite=6'],
  ['US-38', '/ia/estado'],
  ['US-34', '/flotas'],
  ['anterior', '/comparacion/nivel-seguridad?por=conductor'],
  ['anterior', '/incidentes/historial'],
  ['anterior', '/notificaciones?limite=50'],
];

function percentil(lista, p) {
  const o = [...lista].sort((a, b) => a - b);
  return Math.round(o[Math.min(o.length - 1, Math.floor((p / 100) * o.length))]);
}

async function main() {
  if (!TOKEN) throw new Error('Falta TOKEN (token JWT de un administrador)');
  await fetch(API_URL).catch(() => null); // despierta el servidor gratis
  const filas = [];
  for (const [historia, ruta] of ENDPOINTS) {
    const tiempos = [];
    let estado = null;
    for (let i = 0; i < REPETICIONES; i++) {
      const t0 = performance.now();
      const r = await fetch(API_URL + ruta, { headers: { Authorization: `Bearer ${TOKEN}` } });
      await r.arrayBuffer();
      tiempos.push(performance.now() - t0);
      estado = r.status;
    }
    const fila = { historia, ruta, estado, p50: percentil(tiempos, 50), p95: percentil(tiempos, 95), max: Math.round(Math.max(...tiempos)) };
    console.log(fila);
    filas.push(fila);
  }
  const md = `# US-33 — Tiempos de respuesta de los endpoints

- Fecha: ${new Date().toISOString()}
- Servidor: ${API_URL}
- Repeticiones por endpoint: ${REPETICIONES} (la primera de /ia/recorridos-recientes incluye la llamada a Gemini; las demás salen de la caché)

| Historia | Endpoint | HTTP | p50 (ms) | p95 (ms) | Máx. (ms) |
|---|---|---|---|---|---|
${filas.map((f) => `| ${f.historia} | \`${f.ruta}\` | ${f.estado} | ${f.p50} | ${f.p95} | ${f.max} |`).join('\n')}

Criterio de aceptación: p95 < 1500 ms en Render (plan gratis) para todos los endpoints con HTTP 200.
`;
  const destino = path.join(__dirname, '..', '..', 'docs', 'evidencias', 'US-33-tiempos-endpoints.md');
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  fs.writeFileSync(destino, md);
  console.log(`Guardado en ${destino}`);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
