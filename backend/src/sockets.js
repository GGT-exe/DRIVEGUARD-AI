// sockets.js
// Historia 11 — Alerta inmediata al conductor ante situación de riesgo
// Historia 12 — Notificación en tiempo real al supervisor de flota
// US-34 — Varias flotas sin mezclar alertas.
//
// Salas:
//   conductor:<id>   el conductor recibe solo sus alertas ("alerta")
//   flota:<id>       supervisores/gerentes asignados a esa flota ("alerta_flota", "notificacion")
//   flota:todas      administradores y usuarios sin flota asignada: ven todas las flotas
//
// El supervisor se registra enviando su token JWT: así el servidor sabe a qué
// flota pertenece y nadie puede escuchar las alertas de otra flota.

const { Server } = require("socket.io");
const { randomUUID } = require("crypto");
const jwt = require("jsonwebtoken");
const { esUuid } = require("./validaciones");

let io;
let prismaRef = null;

const SEVERIDAD = {
  LEVE: "leve",
  MODERADA: "moderada",
  GRAVE: "grave",
};

const SALA_TODAS = "flota:todas";

// Caché conductor → flota (US-34: evita una consulta por cada alerta).
const CACHE_MS = 5 * 60 * 1000;
const cacheFlotas = new Map();

function limpiarCacheFlotas() {
  cacheFlotas.clear();
}

async function flotaDeConductor(conductorId) {
  if (!esUuid(conductorId) || !prismaRef) return null;
  const guardado = cacheFlotas.get(conductorId);
  if (guardado && Date.now() - guardado.en < CACHE_MS) return guardado.flota;
  const c = await prismaRef.conductores.findUnique({ where: { id: conductorId }, select: { flota_id: true } });
  const flota = c?.flota_id || null;
  cacheFlotas.set(conductorId, { flota, en: Date.now() });
  return flota;
}

/** Salas de supervisión que deben recibir un evento de esa flota. */
function salasSupervision(flotaId) {
  return flotaId ? [SALA_TODAS, `flota:${flotaId}`] : [SALA_TODAS];
}

/** Sala a la que entra un usuario del dashboard según su token. */
function salaParaUsuario(payload) {
  const rol = String(payload?.rol || "").toLowerCase();
  if (rol === "admin" || rol === "administrador" || !payload?.flota_id) return SALA_TODAS;
  return `flota:${payload.flota_id}`;
}

function origenesPermitidos() {
  const lista = (process.env.CORS_ORIGIN || "").split(",").map((o) => o.trim()).filter(Boolean);
  return lista.length ? lista : "*";
}

/**
 * Inicializa Socket.io sobre el servidor HTTP de Express. Llamar una sola vez.
 * @param {import("http").Server} httpServer
 * @param {{ prisma?: object }} [opciones]  prisma se usa para saber la flota de cada conductor
 */
function initSockets(httpServer, { prisma } = {}) {
  prismaRef = prisma || null;
  io = new Server(httpServer, { cors: { origin: origenesPermitidos(), methods: ["GET", "POST"] } });

  io.on("connection", (socket) => {
    // El conductor (celular) envía su token: el servidor busca SU ficha de conductor.
    // Antes recibía el id directamente y cualquiera podía escuchar las alertas de otro.
    socket.on("registrar_conductor", async (token) => {
      try {
        if (typeof token !== "string" || !token) throw new Error("Falta el token");
        const payload = jwt.verify(token, process.env.JWT_SECRET);
        if (String(payload.rol).toLowerCase() !== "conductor") throw new Error("El usuario no es conductor");
        const conductor = prismaRef
          ? await prismaRef.conductores.findUnique({ where: { correo: payload.correo }, select: { id: true } })
          : null;
        if (!conductor) throw new Error("No existe la ficha del conductor");
        socket.join(`conductor:${conductor.id}`);
        socket.emit("registrado", { sala: `conductor:${conductor.id}`, conductor_id: conductor.id });
      } catch (error) {
        socket.emit("registro_rechazado", { error: error.message });
      }
    });

    // El dashboard envía su token. Sin token válido no recibe alertas de flota.
    socket.on("registrar_supervisor", (token) => {
      try {
        if (!token) throw new Error("Falta el token");
        const payload = jwt.verify(token, process.env.JWT_SECRET);
        if (String(payload.rol).toLowerCase() === "conductor") throw new Error("Rol sin acceso a la flota");
        const sala = salaParaUsuario(payload);
        socket.join(sala);
        socket.emit("registrado", { sala });
      } catch (error) {
        socket.emit("registro_rechazado", { error: error.message });
      }
    });
  });

  console.log("[sockets] Canal de alertas en tiempo real listo (salas por flota)");
  return io;
}

/**
 * Envía una alerta al conductor y a los supervisores de SU flota (y a flota:todas).
 */
function emitirAlerta(conductorId, alerta) {
  if (!io) {
    throw new Error("Socket.io no ha sido inicializado. Llama a initSockets() primero.");
  }
  const payload = { ...alerta, alertaId: randomUUID(), timestamp: new Date().toISOString() };
  io.to(`conductor:${conductorId}`).emit("alerta", payload);

  flotaDeConductor(conductorId)
    .catch(() => null)
    .then((flotaId) => {
      io.to(salasSupervision(flotaId)).emit("alerta_flota", { conductorId, flotaId, ...payload });
    });
  return payload;
}

/** Historia 21 — notificación crítica (ya guardada) a los supervisores de la flota. */
function emitirNotificacion(notificacion) {
  if (!io) return;
  flotaDeConductor(notificacion?.conductor_id)
    .catch(() => null)
    .then((flotaId) => io.to(salasSupervision(flotaId)).emit("notificacion", notificacion));
}

module.exports = {
  initSockets,
  emitirAlerta,
  emitirNotificacion,
  salasSupervision,
  salaParaUsuario,
  limpiarCacheFlotas,
  SEVERIDAD,
};
