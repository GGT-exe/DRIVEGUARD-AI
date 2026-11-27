// probar-restauracion.js — US-28: ensaya la restauración de un respaldo en una base de PRUEBA.
//
// Uso (PowerShell, desde backend/):
//   $env:RESTORE_DATABASE_URL="postgresql://usuario:clave@localhost:5432/driveguard_prueba"
//   node scripts/probar-restauracion.js backups/driveguard_2026-11-26_1500.dump
//
// - Nunca restaura sobre DATABASE_URL (producción): si las dos URL son iguales, se detiene.
// - Requiere pg_restore y psql en el PATH (cliente de PostgreSQL) y PostGIS en la base de prueba.
// - Al final compara el número de filas de cada tabla entre producción y la copia restaurada.

require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { spawnSync } = require('child_process');
const fs = require('fs');

const TABLAS = ['usuarios', 'conductores', 'vehiculos', 'flotas', 'recorridos', 'lecturas_sensor',
  'incidentes', 'notificaciones', 'auditoria', 'configuraciones_umbral'];

const archivo = process.argv[2];
const origen = process.env.DATABASE_URL;
const destino = process.env.RESTORE_DATABASE_URL;

function salir(mensaje) {
  console.error(mensaje);
  process.exit(1);
}

if (!archivo || !fs.existsSync(archivo)) salir('Indica el archivo .dump a restaurar (lo genera scripts/backup.js).');
if (!destino) salir('Falta RESTORE_DATABASE_URL: la base vacía de PRUEBA donde se restaurará.');
if (origen && origen.trim() === destino.trim()) salir('RESTORE_DATABASE_URL es la misma base de producción. Se cancela.');

function contar(url, tabla) {
  const r = spawnSync('psql', [url, '-tAc', `SELECT count(*) FROM ${tabla}`], { encoding: 'utf8' });
  return r.status === 0 ? Number(r.stdout.trim()) : null;
}

const inicio = Date.now();
spawnSync('psql', [destino, '-qc', 'CREATE EXTENSION IF NOT EXISTS postgis'], { stdio: 'inherit' });
const r = spawnSync('pg_restore', ['--no-owner', '--no-privileges', '--dbname', destino, archivo], { encoding: 'utf8' });
if (r.error) salir(`No se pudo ejecutar pg_restore: ${r.error.message}`);
const errores = (r.stderr || '').split('\n').filter((l) => /error/i.test(l) && !/already exists|spatial_ref_sys/.test(l));
const segundos = ((Date.now() - inicio) / 1000).toFixed(1);

console.log(`\nRestauración terminada en ${segundos} s`);
console.log('Tabla'.padEnd(24), 'Producción'.padStart(11), 'Restaurada'.padStart(11));
let diferencias = 0;
for (const t of TABLAS) {
  const a = origen ? contar(origen, t) : null;
  const b = contar(destino, t);
  if (b === null || (a !== null && b > a)) diferencias += 1;
  console.log(t.padEnd(24), String(a ?? '—').padStart(11), String(b ?? 'falta').padStart(11));
}

if (errores.length) {
  console.log('\nErrores de pg_restore:');
  errores.forEach((l) => console.log('  ' + l));
}
if (errores.length || diferencias) salir('\nLa restauración NO quedó bien. Revisa los errores de arriba.');
console.log('\nOK: el respaldo se restauró y todas las tablas están presentes.');
console.log('Anota la fecha, el archivo, la duración y esta tabla en docs/H28-plan-contingencia-y-recuperacion.md.');
