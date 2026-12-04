// integracionExterna.js
// US-35 — Integración con sistemas externos mediante API.
//
// Administración (token JWT de administrador):
//   POST /integraciones/clientes                 crea un cliente {nombre, flota_id, limite_por_minuto?, webhook_url?}
//                                                y devuelve la clave (y el secreto del webhook) UNA sola vez
//   GET  /integraciones/clientes                 lista los clientes (sin claves ni secretos)
//   POST /integraciones/clientes/:id/rotar-clave genera una clave nueva; la anterior deja de servir
//   PUT  /integraciones/clientes/:id/desactivar  el cliente ya no puede consultar ni recibe webhooks
//   GET  /integraciones/webhooks                 últimos envíos de webhooks (estado, intentos, código HTTP)
//
// Consulta externa (cabecera x-api-key, solo datos de la flota del cliente):
//   GET /api/externa/v1/incidentes      ?desde=AAAA-MM-DD&hasta=AAAA-MM-DD&limite=100
//   GET /api/externa/v1/niveles-riesgo  nivel de seguridad y de riesgo por conductor
//
// Webhooks: cuando ocurre un evento crítico (Historia 21) se hace POST a la webhook_url
// de cada cliente activo de esa flota, firmado con HMAC-SHA256 en la cabecera
// X-DriveGuard-Firma. Se reintenta hasta 3 veces y cada envío queda en webhook_envios.

const express = require('express');
const { responderError } = require('./manejarError'); // H26 #10
const crypto = require('node:crypto');
const logger = require('./logger');
const { esUuid, enteroAcotado, parsearFecha } = require('./validaciones');
const { registrarAuditoria } = require('./auditoria');
const { calcularEstadoRecorrido } = require('./nivelSeguridad');

const LIMITE_POR_DEFECTO = 60;   // consultas por minuto por cliente
const LIMITE_MAXIMO = 1000;
const VERSION_API = 'v1';
const REINTENTOS_WEBHOOK = 3;
const TIEMPO_MAX_WEBHOOK_MS = 5000;

const hashClave = (clave) => crypto.createHash('sha256').update(String(clave)).digest('hex');
const nuevaClave = () => `dg_${crypto.randomBytes(24).toString('base64url')}`;
const nuevoSecreto = () => crypto.randomBytes(32).toString('hex');
const firmar = (secreto, cuerpo) => `sha256=${crypto.createHmac('sha256', secreto).update(cuerpo).digest('hex')}`;

// Bajo: nivel ≥ 80 · Medio: 50–79 · Alto: < 50 (mismo corte que el umbral NIVEL_SEGURIDAD_BAJO por defecto).
function nivelDeRiesgo(nivelSeguridad) {
  if (nivelSeguridad === null || nivelSeguridad === undefined) return 'sin_datos';
  if (nivelSeguridad >= 80) return 'bajo';
  if (nivelSeguridad >= 50) return 'medio';
  return 'alto';
}

function urlWebhookValida(url) {
  if (!url) return true;
  try {
    const u = new URL(url);
    if (u.protocol === 'https:') return true;
    // http solo fuera de producción (pruebas locales)
    return u.protocol === 'http:' && process.env.NODE_ENV !== 'production';
  } catch {
    return false;
  }
}

function publico(c) {
  return {
    id: c.id, nombre: c.nombre, flota_id: c.flota_id, clave_prefijo: c.clave_prefijo,
    limite_por_minuto: c.limite_por_minuto, webhook_url: c.webhook_url || null,
    activo: c.activo, fecha_registro: c.fecha_registro, ultimo_uso: c.ultimo_uso || null,
  };
}

// Límite de uso por cliente: ventana fija de 1 minuto, en memoria.
function crearLimitador(ahora = () => Date.now()) {
  const ventanas = new Map();
  return {
    consumir(clienteId, limite) {
      const t = ahora();
      let v = ventanas.get(clienteId);
      if (!v || t - v.inicio >= 60_000) {
        v = { inicio: t, cuenta: 0 };
        ventanas.set(clienteId, v);
      }
      v.cuenta += 1;
      return {
        permitido: v.cuenta <= limite,
        restantes: Math.max(0, limite - v.cuenta),
        reintentarEn: Math.ceil((v.inicio + 60_000 - t) / 1000),
      };
    },
    limpiar() { ventanas.clear(); },
  };
}

function crearVerificarClaveCliente(prisma, limitador) {
  return async function verificarClaveCliente(req, res, next) {
    try {
      const clave = req.headers['x-api-key'];
      if (!clave) return res.status(401).json({ error: 'Falta la cabecera x-api-key' });
      const cliente = await prisma.clientes_api.findUnique({ where: { clave_hash: hashClave(clave) } });
      if (!cliente || !cliente.activo) return res.status(401).json({ error: 'Clave de API inválida' });

      const uso = limitador.consumir(cliente.id, cliente.limite_por_minuto);
      res.set('X-RateLimit-Limit', String(cliente.limite_por_minuto));
      res.set('X-RateLimit-Remaining', String(uso.restantes));
      if (!uso.permitido) {
        res.set('Retry-After', String(uso.reintentarEn));
        return res.status(429).json({ error: 'Límite de uso excedido', reintentar_en_segundos: uso.reintentarEn });
      }

      req.clienteApi = cliente;
      prisma.clientes_api.update({ where: { id: cliente.id }, data: { ultimo_uso: new Date() } })
        .catch((e) => logger.warn(`[integracion] No se pudo guardar ultimo_uso: ${e.message}`));
      next();
    } catch (error) {
      responderError(res, error);
    }
  };
}

// undefined = no vino; null = vino con formato inválido.
function fechaParametro(valor, finDeDia) {
  if (valor === undefined || valor === '') return undefined;
  return parsearFecha(String(valor), { finDeDia });
}

async function conductoresDeFlota(prisma, flota_id) {
  return prisma.conductores.findMany({ where: { flota_id }, select: { id: true, nombre: true } });
}

function crearRutasIntegracion({ prisma, verificarToken, verificarRol, limitador = crearLimitador() }) {
  const router = express.Router();
  const soloAdmin = verificarRol('administrador');
  const verificarClaveCliente = crearVerificarClaveCliente(prisma, limitador);

  // ---------------- Administración de clientes ----------------
  router.post('/integraciones/clientes', verificarToken, soloAdmin, async (req, res) => {
    try {
      const nombre = String(req.body?.nombre || '').trim();
      const { flota_id, webhook_url } = req.body || {};
      if (!nombre || nombre.length > 100) return res.status(400).json({ error: 'nombre es obligatorio (máx. 100 caracteres)' });
      if (!esUuid(flota_id)) return res.status(400).json({ error: 'flota_id es obligatorio y debe ser un UUID válido' });
      const flota = await prisma.flotas.findUnique({ where: { id: flota_id } });
      if (!flota) return res.status(404).json({ error: 'La flota no existe' });
      if (!urlWebhookValida(webhook_url)) return res.status(400).json({ error: 'webhook_url debe ser una URL https válida' });
      const limite = enteroAcotado(req.body?.limite_por_minuto, LIMITE_POR_DEFECTO, 1, LIMITE_MAXIMO);

      const clave = nuevaClave();
      const secreto = webhook_url ? nuevoSecreto() : null;
      const cliente = await prisma.clientes_api.create({
        data: {
          nombre, flota_id, limite_por_minuto: limite, clave_hash: hashClave(clave), clave_prefijo: clave.slice(0, 10),
          webhook_url: webhook_url || null, webhook_secreto: secreto, activo: true,
        },
      });
      await registrarAuditoria(prisma, req.usuario.id, 'crear_cliente_api', `${nombre} (flota ${flota.nombre})`);
      res.status(201).json({
        ...publico(cliente),
        clave,
        webhook_secreto: secreto,
        aviso: 'Guarda la clave y el secreto ahora: no se vuelven a mostrar.',
      });
    } catch (error) {
      responderError(res, error);
    }
  });

  router.get('/integraciones/clientes', verificarToken, soloAdmin, async (req, res) => {
    try {
      const clientes = await prisma.clientes_api.findMany({ orderBy: { nombre: 'asc' } });
      res.json(clientes.map(publico));
    } catch (error) {
      responderError(res, error);
    }
  });

  router.post('/integraciones/clientes/:id/rotar-clave', verificarToken, soloAdmin, async (req, res) => {
    try {
      if (!esUuid(req.params.id)) return res.status(400).json({ error: 'id no es un UUID válido' });
      const existe = await prisma.clientes_api.findUnique({ where: { id: req.params.id } });
      if (!existe) return res.status(404).json({ error: 'No existe ese cliente' });
      const clave = nuevaClave();
      const cliente = await prisma.clientes_api.update({
        where: { id: existe.id }, data: { clave_hash: hashClave(clave), clave_prefijo: clave.slice(0, 10) },
      });
      await registrarAuditoria(prisma, req.usuario.id, 'rotar_clave_api', existe.nombre);
      res.json({ ...publico(cliente), clave, aviso: 'La clave anterior ya no funciona.' });
    } catch (error) {
      responderError(res, error);
    }
  });

  router.put('/integraciones/clientes/:id/desactivar', verificarToken, soloAdmin, async (req, res) => {
    try {
      if (!esUuid(req.params.id)) return res.status(400).json({ error: 'id no es un UUID válido' });
      const existe = await prisma.clientes_api.findUnique({ where: { id: req.params.id } });
      if (!existe) return res.status(404).json({ error: 'No existe ese cliente' });
      const cliente = await prisma.clientes_api.update({ where: { id: existe.id }, data: { activo: false } });
      await registrarAuditoria(prisma, req.usuario.id, 'desactivar_cliente_api', existe.nombre);
      res.json(publico(cliente));
    } catch (error) {
      responderError(res, error);
    }
  });

  router.get('/integraciones/webhooks', verificarToken, soloAdmin, async (req, res) => {
    try {
      const take = enteroAcotado(req.query.limite, 50, 1, 200);
      res.json(await prisma.webhook_envios.findMany({ orderBy: { fecha: 'desc' }, take }));
    } catch (error) {
      responderError(res, error);
    }
  });

  // ---------------- Consulta de sistemas externos ----------------
  router.get(`/api/externa/${VERSION_API}/incidentes`, verificarClaveCliente, async (req, res) => {
    try {
      const desde = fechaParametro(req.query.desde, false);
      const hasta = fechaParametro(req.query.hasta, true);
      if (desde === null || hasta === null) return res.status(400).json({ error: 'desde y hasta deben ser fechas válidas (AAAA-MM-DD)' });
      const take = enteroAcotado(req.query.limite, 100, 1, 500);

      const conductores = await conductoresDeFlota(prisma, req.clienteApi.flota_id);
      const nombres = new Map(conductores.map((c) => [c.id, c.nombre]));
      const recorridos = conductores.length
        ? await prisma.recorridos.findMany({ where: { conductor_id: { in: [...nombres.keys()] }, eliminado_en: null }, select: { id: true, conductor_id: true } })
        : [];
      const conductorDe = new Map(recorridos.map((r) => [r.id, r.conductor_id]));

      const fecha = {};
      if (desde) fecha.gte = desde;
      if (hasta) fecha.lte = hasta;
      const incidentes = recorridos.length
        ? await prisma.incidentes.findMany({
          where: { recorrido_id: { in: [...conductorDe.keys()] }, ...(desde || hasta ? { fecha } : {}) },
          orderBy: { fecha: 'desc' },
          take,
        })
        : [];

      res.json({
        version: VERSION_API,
        flota_id: req.clienteApi.flota_id,
        total: incidentes.length,
        incidentes: incidentes.map((i) => ({
          id: i.id, tipo: i.tipo, nivel_riesgo: i.nivel_riesgo, fecha: i.fecha, recorrido_id: i.recorrido_id,
          conductor_id: conductorDe.get(i.recorrido_id) || null,
          conductor: nombres.get(conductorDe.get(i.recorrido_id)) || null,
        })),
      });
    } catch (error) {
      responderError(res, error);
    }
  });

  router.get(`/api/externa/${VERSION_API}/niveles-riesgo`, verificarClaveCliente, async (req, res) => {
    try {
      const conductores = await conductoresDeFlota(prisma, req.clienteApi.flota_id);
      const resultado = [];
      for (const c of conductores) {
        const recorridos = await prisma.recorridos.findMany({
          where: { conductor_id: c.id, eliminado_en: null }, orderBy: { fecha_inicio: 'desc' }, take: 10, select: { id: true, fecha_inicio: true },
        });
        const niveles = [];
        for (const r of recorridos) {
          const ia = await prisma.clasificaciones_ia.findFirst({ where: { recorrido_id: r.id }, orderBy: { fecha: 'desc' } });
          const nivel = ia?.nivel_seguridad ?? (await calcularEstadoRecorrido(prisma, r.id)).nivel_seguridad;
          if (nivel !== null && nivel !== undefined) niveles.push(nivel);
        }
        const promedio = niveles.length ? Math.round(niveles.reduce((a, b) => a + b, 0) / niveles.length) : null;
        resultado.push({
          conductor_id: c.id,
          conductor: c.nombre,
          recorridos_evaluados: niveles.length,
          nivel_seguridad_promedio: promedio,
          nivel_riesgo: nivelDeRiesgo(promedio),
          ultimo_recorrido: recorridos[0]?.fecha_inicio || null,
        });
      }
      resultado.sort((a, b) => (a.nivel_seguridad_promedio ?? 101) - (b.nivel_seguridad_promedio ?? 101));
      res.json({ version: VERSION_API, flota_id: req.clienteApi.flota_id, conductores: resultado });
    } catch (error) {
      responderError(res, error);
    }
  });

  return router;
}

// ---------------- Webhooks de eventos críticos ----------------
async function enviarConReintentos(url, cuerpo, firma, { fetchFn, esperarFn }) {
  let ultimo = { ok: false, codigo: null, detalle: null };
  for (let intento = 1; intento <= REINTENTOS_WEBHOOK; intento++) {
    try {
      const r = await fetchFn(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-DriveGuard-Firma': firma, 'X-DriveGuard-Evento': 'evento_critico' },
        body: cuerpo,
        signal: AbortSignal.timeout(TIEMPO_MAX_WEBHOOK_MS),
      });
      ultimo = { ok: r.ok, codigo: r.status, detalle: r.ok ? null : `HTTP ${r.status}`, intentos: intento };
      if (r.ok || (r.status >= 400 && r.status < 500 && r.status !== 429)) return ultimo; // 4xx: no tiene sentido reintentar
    } catch (error) {
      ultimo = { ok: false, codigo: null, detalle: error.message, intentos: intento };
    }
    if (intento < REINTENTOS_WEBHOOK) await esperarFn(500 * 2 ** (intento - 1));
  }
  return ultimo;
}

/**
 * Avisa a los sistemas externos de la flota del conductor que ocurrió un evento crítico.
 * Nunca lanza error: los fallos quedan en webhook_envios y en el log.
 */
async function notificarWebhooks(prisma, notificacion, {
  fetchFn = globalThis.fetch,
  esperarFn = (ms) => new Promise((r) => setTimeout(r, ms)),
} = {}) {
  try {
    if (!notificacion?.conductor_id) return [];
    const conductor = await prisma.conductores.findUnique({ where: { id: notificacion.conductor_id }, select: { flota_id: true } });
    if (!conductor?.flota_id) return [];
    const clientes = (await prisma.clientes_api.findMany({ where: { flota_id: conductor.flota_id, activo: true } }))
      .filter((c) => c.webhook_url && c.webhook_secreto);

    const cuerpo = JSON.stringify({
      evento: 'evento_critico',
      version: VERSION_API,
      id: notificacion.id,
      tipo: notificacion.tipo,
      severidad: notificacion.severidad,
      mensaje: notificacion.mensaje,
      conductor_id: notificacion.conductor_id,
      recorrido_id: notificacion.recorrido_id,
      flota_id: conductor.flota_id,
      fecha: notificacion.fecha || new Date(),
    });

    const registros = [];
    for (const c of clientes) {
      const r = await enviarConReintentos(c.webhook_url, cuerpo, firmar(c.webhook_secreto, cuerpo), { fetchFn, esperarFn });
      registros.push(await prisma.webhook_envios.create({
        data: {
          cliente_id: c.id, notificacion_id: notificacion.id || null, evento: notificacion.tipo,
          estado: r.ok ? 'entregado' : 'fallido', intentos: r.intentos || REINTENTOS_WEBHOOK,
          codigo_http: r.codigo, detalle: r.detalle,
        },
      }));
      if (!r.ok) logger.warn(`[integracion] Webhook fallido para ${c.nombre}: ${r.detalle}`);
    }
    return registros;
  } catch (error) {
    logger.warn(`[integracion] No se pudieron enviar los webhooks: ${error.message}`);
    return [];
  }
}

module.exports = {
  crearRutasIntegracion,
  crearLimitador,
  notificarWebhooks,
  hashClave,
  firmar,
  nivelDeRiesgo,
  urlWebhookValida,
};
