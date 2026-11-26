// prueba-carga-flotas.js — US-34
// Prueba de carga: varias flotas enviando lecturas AL MISMO TIEMPO.
// Mide tiempos de respuesta (p50/p95/p99), errores y lecturas por segundo, y
// verifica que cada supervisor reciba SOLO las alertas de su flota.
//
// Antes: node scripts/sembrar-flotas-prueba.js   (crea flotas-prueba.json)
// Uso:
//   API_URL=https://driveguard-backend-xxxx.onrender.com SIMULATOR_API_KEY=... node scripts/prueba-carga-flotas.js
// Opcionales: SEGUNDOS=30  LECTURAS_POR_SEGUNDO=1 (por conductor; ojo con RATE_LIMIT_SIMULADOR, 1200/min por IP)  PROB_FRENADA=0.1
// En PowerShell:  $env:API_URL="..."; $env:SIMULATOR_API_KEY="..."; node scripts/prueba-carga-flotas.js
//
// Escribe el resultado en docs/evidencias/US-34-resultados-carga.md (desde la raíz del repo).

const fs = require('fs');
const path = require('path');
const { io } = require('socket.io-client');

const API_URL = (process.env.API_URL || 'http://localhost:4000').replace(/\/$/, '');
const CLAVE_SIM = process.env.SIMULATOR_API_KEY || '';
const SEGUNDOS = Number(process.env.SEGUNDOS || 30);
const POR_SEGUNDO = Number(process.env.LECTURAS_POR_SEGUNDO || 1);
const PROB_FRENADA = Number(process.env.PROB_FRENADA || 0.1);
const datos = JSON.parse(fs.readFileSync(path.join(__dirname, 'flotas-prueba.json'), 'utf8'));

function percentil(lista, p) {
  if (!lista.length) return null;
  const orden = [...lista].sort((a, b) => a - b);
  return Math.round(orden[Math.min(orden.length - 1, Math.floor((p / 100) * orden.length))]);
}

async function login(correo) {
  const r = await fetch(`${API_URL}/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ correo, contrasena: datos.clave_supervisores }),
  });
  if (!r.ok) throw new Error(`Login de ${correo} falló (${r.status})`);
  return (await r.json()).token;
}

function conectarSupervisor(token) {
  return new Promise((resolve, reject) => {
    const socket = io(API_URL, { transports: ['websocket'] });
    const recibidas = [];
    socket.on('alerta_flota', (a) => recibidas.push(a));
    socket.on('registrado', () => resolve({ socket, recibidas }));
    socket.on('registro_rechazado', (e) => reject(new Error(e.error)));
    socket.on('connect', () => socket.emit('registrar_supervisor', token));
    setTimeout(() => reject(new Error('El socket no se registró en 20 s')), 20000);
  });
}

async function main() {
  console.log(`Despertando ${API_URL} …`);
  await fetch(API_URL).catch(() => null);

  const supervisores = [];
  for (const f of datos.flotas) {
    const token = await login(f.supervisor_correo);
    supervisores.push({ flota: f, ...(await conectarSupervisor(token)) });
  }
  const conductorAFlota = new Map(datos.flotas.flatMap((f) => f.conductores.map((c) => [c.conductor_id, f.flota_id])));
  const totalConductores = conductorAFlota.size;
  console.log(`${datos.flotas.length} flotas, ${totalConductores} conductores, ${SEGUNDOS} s a ${POR_SEGUNDO} lecturas/s cada uno`);

  const tiempos = [];
  let errores = 0;
  let frenadas = 0;
  const frenadasPorFlota = new Map();
  const pendientes = [];
  const inicio = Date.now();

  for (let s = 0; s < SEGUNDOS; s++) {
    for (let k = 0; k < POR_SEGUNDO; k++) {
      for (const f of datos.flotas) {
        for (const c of f.conductores) {
          const frena = Math.random() < PROB_FRENADA;
          if (frena) { frenadas++; frenadasPorFlota.set(f.flota_id, (frenadasPorFlota.get(f.flota_id) || 0) + 1); }
          const t0 = performance.now();
          pendientes.push(
            fetch(`${API_URL}/lecturas`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'x-api-key': CLAVE_SIM },
              body: JSON.stringify({
                recorrido_id: c.recorrido_id,
                conductor_id: c.conductor_id,
                velocidad: 40 + Math.random() * 60,
                aceleracion: frena ? -6.5 : Math.random() * 2 - 1,
              }),
            })
              .then((r) => { if (!r.ok) errores++; tiempos.push(performance.now() - t0); })
              .catch(() => { errores++; })
          );
        }
      }
      await new Promise((r) => setTimeout(r, 1000 / POR_SEGUNDO));
    }
  }
  await Promise.all(pendientes);
  const duracion = (Date.now() - inicio) / 1000;
  await new Promise((r) => setTimeout(r, 3000)); // últimas alertas por socket

  let mezcladas = 0;
  const filasFlotas = supervisores.map(({ flota, recibidas, socket }) => {
    const ajenas = recibidas.filter((a) => conductorAFlota.get(a.conductorId) !== flota.flota_id).length;
    mezcladas += ajenas;
    socket.disconnect();
    return `| ${flota.nombre} | ${frenadasPorFlota.get(flota.flota_id) || 0} | ${recibidas.length} | ${ajenas} |`;
  });

  const enviadas = tiempos.length + errores;
  const r = {
    lecturas: enviadas,
    por_segundo: Math.round(enviadas / duracion),
    errores,
    p50: percentil(tiempos, 50),
    p95: percentil(tiempos, 95),
    p99: percentil(tiempos, 99),
  };
  console.log(r, { frenadas, alertas_mezcladas: mezcladas });

  const informe = `# US-34 — Resultados de la prueba de carga multi-flota

- Fecha: ${new Date().toISOString()}
- Servidor: ${API_URL}
- Carga: ${datos.flotas.length} flotas · ${totalConductores} conductores · ${POR_SEGUNDO} lecturas/s por conductor · ${SEGUNDOS} s

| Métrica | Valor |
|---|---|
| Lecturas enviadas | ${r.lecturas} |
| Lecturas por segundo (real) | ${r.por_segundo} |
| Errores (no 2xx o sin respuesta) | ${r.errores} (${enviadas ? ((100 * r.errores) / enviadas).toFixed(1) : 0} %) |
| Tiempo de respuesta p50 / p95 / p99 | ${r.p50} / ${r.p95} / ${r.p99} ms |

## Alertas por flota (no se deben mezclar)

| Flota | Frenadas enviadas | Alertas recibidas por su supervisor | Alertas de otra flota |
|---|---|---|---|
${filasFlotas.join('\n')}

Resultado: ${mezcladas === 0 ? '✅ ningún supervisor recibió alertas de otra flota.' : `❌ ${mezcladas} alertas llegaron a la flota equivocada.`}
`;
  const destino = path.join(__dirname, '..', '..', 'docs', 'evidencias', 'US-34-resultados-carga.md');
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  fs.writeFileSync(destino, informe);
  console.log(`Informe guardado en ${destino}`);
  process.exit(mezcladas || errores > enviadas * 0.01 ? 1 : 0);
}

main().catch((e) => { console.error('Error en la prueba:', e.message); process.exit(1); });
