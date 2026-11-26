// sembrar-flotas-prueba.js — US-34
// Crea datos para la prueba de carga de varias flotas:
//   N flotas, cada una con C conductores (con su vehículo y un recorrido abierto)
//   y un supervisor por flota (contraseña CargaFlota123!).
// Guarda los ids en backend/scripts/flotas-prueba.json, que usa
// backend/scripts/prueba-carga-flotas.js.
//
// Uso (desde la carpeta backend, con DATABASE_URL de la base donde vas a probar):
//   node scripts/sembrar-flotas-prueba.js            (3 flotas x 5 conductores)
//   FLOTAS=5 CONDUCTORES=10 node scripts/sembrar-flotas-prueba.js
// Para borrar estos datos: node scripts/sembrar-flotas-prueba.js --borrar
//
// Todo lo que crea lleva el prefijo "Carga" / "carga-" para poder borrarlo.

require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const fs = require('fs');
const path = require('path');
const { PrismaClient } = require('@prisma/client');
const { hashPassword } = require('../src/auth');

const prisma = new PrismaClient();
const SALIDA = path.join(__dirname, 'flotas-prueba.json');
const CLAVE = 'CargaFlota123!';

async function borrar() {
  const flotas = await prisma.flotas.findMany({ where: { nombre: { startsWith: 'Carga ' } }, select: { id: true } });
  const ids = flotas.map((f) => f.id);
  const conductores = await prisma.conductores.findMany({ where: { flota_id: { in: ids } }, select: { id: true } });
  const cIds = conductores.map((c) => c.id);
  const recorridos = await prisma.recorridos.findMany({ where: { conductor_id: { in: cIds } }, select: { id: true } });
  const rIds = recorridos.map((r) => r.id);
  await prisma.alertas_enviadas.deleteMany({ where: { conductor_id: { in: cIds } } });
  await prisma.lecturas_sensor.deleteMany({ where: { recorrido_id: { in: rIds } } });
  await prisma.incidentes.deleteMany({ where: { recorrido_id: { in: rIds } } });
  await prisma.notificaciones.deleteMany({ where: { recorrido_id: { in: rIds } } });
  await prisma.clasificaciones_ia.deleteMany({ where: { recorrido_id: { in: rIds } } });
  await prisma.recorridos.deleteMany({ where: { id: { in: rIds } } });
  await prisma.vehiculos.deleteMany({ where: { flota_id: { in: ids } } });
  await prisma.conductores.deleteMany({ where: { id: { in: cIds } } });
  await prisma.usuarios.deleteMany({ where: { correo: { startsWith: 'carga-supervisor-' } } });
  await prisma.flotas.deleteMany({ where: { id: { in: ids } } });
  console.log(`Borradas ${ids.length} flotas de prueba con ${cIds.length} conductores.`);
}

async function sembrar() {
  const nFlotas = Number(process.env.FLOTAS || 3);
  const nConductores = Number(process.env.CONDUCTORES || 5);
  const hash = await hashPassword(CLAVE);
  const sello = Date.now().toString(36);
  const resultado = { creado: new Date().toISOString(), clave_supervisores: CLAVE, flotas: [] };

  for (let f = 1; f <= nFlotas; f++) {
    const flota = await prisma.flotas.create({ data: { nombre: `Carga ${sello}-${f}`, descripcion: 'Datos de prueba de carga (US-34)' } });
    const supervisor = await prisma.usuarios.create({
      data: { nombre: `Supervisor carga ${f}`, correo: `carga-supervisor-${sello}-${f}@driveguard.test`, contrasena_hash: hash, rol: 'supervisor', flota_id: flota.id },
    });
    const conductores = [];
    for (let c = 1; c <= nConductores; c++) {
      const conductor = await prisma.conductores.create({
        data: { nombre: `Conductor carga ${f}-${c}`, correo: `carga-conductor-${sello}-${f}-${c}@driveguard.test`, contrasena_hash: hash, flota_id: flota.id },
      });
      const vehiculo = await prisma.vehiculos.create({
        data: { conductor_id: conductor.id, tipo: 'camion', placa: `C${sello.slice(-4)}${f}${c}`.slice(0, 20).toUpperCase(), flota_id: flota.id },
      });
      const recorrido = await prisma.recorridos.create({ data: { conductor_id: conductor.id, vehiculo_id: vehiculo.id } });
      conductores.push({ conductor_id: conductor.id, recorrido_id: recorrido.id });
    }
    resultado.flotas.push({ flota_id: flota.id, nombre: flota.nombre, supervisor_correo: supervisor.correo, conductores });
    console.log(`Flota ${flota.nombre}: ${nConductores} conductores`);
  }

  fs.writeFileSync(SALIDA, JSON.stringify(resultado, null, 2));
  console.log(`Listo. Ids guardados en ${SALIDA}`);
}

(process.argv.includes('--borrar') ? borrar() : sembrar())
  .catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
