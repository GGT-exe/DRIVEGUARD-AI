// cliente-externo-ejemplo.js — US-35: cliente de prueba que simula el sistema de otra empresa.
//
// 1) Consulta la API externa con su clave (incidentes y niveles de riesgo de su flota).
// 2) Levanta un receptor de webhooks y verifica la firma HMAC de cada aviso.
//
// Uso (PowerShell):
//   $env:API_URL="https://driveguard-ai-1yop.onrender.com"; $env:CLAVE_API="dg_..."; node scripts/cliente-externo-ejemplo.js
//   Para escuchar webhooks:  $env:WEBHOOK_SECRETO="..."; $env:PUERTO_WEBHOOK="4000"; node scripts/cliente-externo-ejemplo.js
//
// El receptor local necesita una URL pública (por ejemplo un túnel) para que Render le llegue.

const http = require('node:http');
const crypto = require('node:crypto');

const API_URL = (process.env.API_URL || 'http://localhost:3000').replace(/\/$/, '');
const CLAVE = process.env.CLAVE_API || '';
const SECRETO = process.env.WEBHOOK_SECRETO || '';
const PUERTO = Number(process.env.PUERTO_WEBHOOK || 0);

async function consultar(ruta) {
  const r = await fetch(`${API_URL}${ruta}`, { headers: { 'x-api-key': CLAVE } });
  const cuerpo = await r.json().catch(() => null);
  console.log(`\nGET ${ruta} -> ${r.status} (quedan ${r.headers.get('x-ratelimit-remaining')} consultas este minuto)`);
  return { status: r.status, cuerpo };
}

function firmaValida(cuerpo, firma) {
  const esperada = `sha256=${crypto.createHmac('sha256', SECRETO).update(cuerpo).digest('hex')}`;
  return typeof firma === 'string' && firma.length === esperada.length
    && crypto.timingSafeEqual(Buffer.from(firma), Buffer.from(esperada));
}

async function main() {
  if (!CLAVE) {
    console.error('Falta CLAVE_API (la entrega el administrador al crear el cliente en POST /integraciones/clientes).');
    process.exit(1);
  }

  const incidentes = await consultar('/api/externa/v1/incidentes?limite=5');
  if (incidentes.status === 200) {
    console.log(`Incidentes de la flota: ${incidentes.cuerpo.total}`);
    incidentes.cuerpo.incidentes.forEach((i) => console.log(`  ${i.fecha}  ${i.tipo}  riesgo ${i.nivel_riesgo}  ${i.conductor || ''}`));
  } else {
    console.log(incidentes.cuerpo);
  }

  const niveles = await consultar('/api/externa/v1/niveles-riesgo');
  if (niveles.status === 200) {
    niveles.cuerpo.conductores.forEach((c) => console.log(`  ${c.conductor}: nivel ${c.nivel_seguridad_promedio ?? '—'} (${c.nivel_riesgo})`));
  } else {
    console.log(niveles.cuerpo);
  }

  if (!PUERTO) return;
  if (!SECRETO) {
    console.error('Para escuchar webhooks hace falta WEBHOOK_SECRETO.');
    process.exit(1);
  }
  http.createServer((req, res) => {
    let cuerpo = '';
    req.on('data', (t) => { cuerpo += t; });
    req.on('end', () => {
      if (!firmaValida(cuerpo, req.headers['x-driveguard-firma'])) {
        console.log('Webhook rechazado: firma inválida');
        res.writeHead(401).end();
        return;
      }
      const evento = JSON.parse(cuerpo);
      console.log(`Webhook recibido: ${evento.tipo} (${evento.severidad}) — ${evento.mensaje}`);
      res.writeHead(200).end('ok');
    });
  }).listen(PUERTO, () => console.log(`\nEscuchando webhooks en http://localhost:${PUERTO}`));
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
