// crear-administrador.js — US-28 / H28: crea (o reactiva) un administrador sin exponer el registro público.
//
// Uso (PowerShell, desde backend/):
//   $env:ADMIN_NOMBRE="Geraldine"; $env:ADMIN_CORREO="admin@empresa.com"; $env:ADMIN_CONTRASENA="<larga y única>"
//   node scripts/crear-administrador.js
//
// La contraseña nunca se escribe en el código ni en el repositorio: se lee de la variable de entorno.

require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { PrismaClient } = require('@prisma/client');
const { hashPassword } = require('../src/auth');

async function main() {
  const nombre = (process.env.ADMIN_NOMBRE || 'Administrador').trim();
  const correo = String(process.env.ADMIN_CORREO || '').trim().toLowerCase();
  const contrasena = process.env.ADMIN_CONTRASENA || '';
  if (!process.env.DATABASE_URL) throw new Error('Falta DATABASE_URL');
  if (!correo.includes('@')) throw new Error('Falta ADMIN_CORREO (correo válido)');
  if (contrasena.length < 12) throw new Error('ADMIN_CONTRASENA debe tener al menos 12 caracteres');

  const prisma = new PrismaClient();
  try {
    const contrasena_hash = await hashPassword(contrasena);
    const usuario = await prisma.usuarios.upsert({
      where: { correo },
      update: { rol: 'administrador', activo: true, contrasena_hash },
      create: { nombre, correo, contrasena_hash, rol: 'administrador', activo: true },
    });
    await prisma.auditoria.create({ data: { usuario_id: usuario.id, accion: 'crear_administrador', detalle: `${correo} (script)` } });
    console.log(`Administrador listo: ${usuario.correo}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
