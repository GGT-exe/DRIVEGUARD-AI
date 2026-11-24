// backup.js — US-28: respaldo de la base de datos con pg_dump.
// Uso:   node scripts/backup.js            (usa DATABASE_URL del .env)
// Requiere tener `pg_dump` instalado (PostgreSQL client) y en el PATH.
// Deja el archivo en backend/backups/driveguard_AAAA-MM-DD_HHMM.dump (formato custom).
// Se conservan los últimos 7 respaldos.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

if (!process.env.DATABASE_URL) {
  console.error('Falta DATABASE_URL en backend/.env');
  process.exit(1);
}
const dir = path.join(__dirname, '..', 'backups');
fs.mkdirSync(dir, { recursive: true });
const d = new Date();
const p = (n) => String(n).padStart(2, '0');
const nombre = `driveguard_${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}.dump`;
const destino = path.join(dir, nombre);

// Sin --clean: el respaldo nunca borra nada al restaurarse.
const r = spawnSync('pg_dump', ['--format=custom', '--no-owner', '--no-privileges', `--file=${destino}`, process.env.DATABASE_URL], { stdio: 'inherit' });
if (r.error || r.status !== 0) {
  console.error('pg_dump falló. ¿Está instalado y en el PATH?', r.error ? r.error.message : '');
  process.exit(1);
}
console.log(`Respaldo creado: ${destino} (${(fs.statSync(destino).size / 1024).toFixed(1)} KB)`);

const antiguos = fs.readdirSync(dir).filter((f) => f.endsWith('.dump')).sort().slice(0, -7);
antiguos.forEach((f) => fs.unlinkSync(path.join(dir, f)));
if (antiguos.length) console.log(`Se eliminaron ${antiguos.length} respaldo(s) antiguo(s).`);
