// preparar-bd.js — se ejecuta antes de iniciar el servidor (ver render.yaml).
// 1) Activa PostGIS  2) Crea/actualiza las tablas según prisma/schema.prisma.
// Es seguro repetirlo: si todo ya existe, no cambia nada. Si algo falla solo
// avisa y el servidor arranca igual.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { execFileSync } = require('child_process');
const { PrismaClient } = require('@prisma/client');

async function main() {
  if (!process.env.DATABASE_URL) {
    console.warn('[preparar-bd] Falta DATABASE_URL, se omite.');
    return;
  }
  const prisma = new PrismaClient();
  try {
    await prisma.$executeRawUnsafe('CREATE EXTENSION IF NOT EXISTS postgis');
    console.log('[preparar-bd] PostGIS listo');
  } finally {
    await prisma.$disconnect();
  }
  execFileSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['prisma', 'db', 'push', '--skip-generate'], {
    stdio: 'inherit',
    cwd: require('path').join(__dirname, '..'),
    shell: process.platform === 'win32',
  });
  console.log('[preparar-bd] Tablas al día');
}

main().catch((e) => console.warn('[preparar-bd] Aviso:', e.message));
