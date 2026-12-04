require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');                                    // US-28: cabeceras de seguridad
const rateLimit = require('express-rate-limit');                      // US-28: límite de peticiones
const http = require('http');
const { PrismaClient } = require('@prisma/client');
const PDFDocument = require('pdfkit');       // HU-20: exportar reportes en PDF
const ExcelJS = require('exceljs');          // HU-20: exportar reportes en Excel
const cron = require('node-cron');           // HU-17: job periódico
const { initSockets, emitirAlerta, emitirNotificacion, SEVERIDAD } = require('./sockets'); // Historia 11 y 21
const jwt = require('jsonwebtoken');          // Historia 18
const { hashPassword, verificarPassword } = require('./auth');        // Historia 18
const { verificarToken } = require('./middlewareAuth');               // Historia 18
const { verificarTokenOClave } = require('./middlewareSimulador');    // US-28: token JWT o clave del simulador

const app = express();
const server = http.createServer(app); // reemplaza el uso directo de app.listen()
const prisma = new PrismaClient();
const { verificarRol } = require('./middlewareRol');
const { registrarAuditoria, auditar } = require('./auditoria');
const { iniciarMonitoreo, Sentry } = require('./monitoreo');
const logger = require('./logger');
const { manejarError, responderError } = require('./manejarError');
const { evaluarRecorrido } = require('./notificaciones');             // Historia 21
const { enviarCorreoNotificacion } = require('./correo');             // Historia 21
const { crearRutasNotificaciones } = require('./rutasNotificaciones'); // Historia 21
const { crearRutasAuditoria } = require('./rutasAuditoria');          // Historia 23
const { crearRutasUsuarios } = require('./rutasUsuarios');            // US-19
const { crearRutasViaje, coordenadasValidas, cruzaLimiteVelocidad } = require('./rutasViaje'); // modo conductor (celular)
const { normalizarRol } = require('./middlewareRol');
const { opcionesOrigen } = require('./origenes');                                // CORS
const { crearRutasRecuperacion } = require('./rutasRecuperacion');             // recuperar contraseña
const { crearRutasAsistente } = require('./asistenteIa');                       // Asistente IA
const { crearRutasFotos, fotoValida } = require('./rutasFotos');                 // US-05: fotos de emergencia del celular
const { crearRutasEdicionViajes } = require('./rutasEdicionViajes');      // edición y eliminación de viajes con auditoría
const { calcularEstadoRecorrido, LIMITE_VELOCIDAD } = require('./nivelSeguridad'); // H27
const { enteroAcotado, esUuid } = require('./validaciones');                  // H27
const { crearRutasRanking } = require('./ranking');                             // US-30
const { crearRutasReportesAutomaticos, enviarReporteAutomatico } = require('./reportesAutomaticos'); // US-31
const { transportePorDefecto } = require('./correo');                           // US-31
const { clasificarRecorrido, estadoIa } = require('./iaRiesgo');                // US-32 / US-38
const { crearRutasFlotas } = require('./rutasFlotas');                          // US-34
const { crearRutasIntegracion, notificarWebhooks } = require('./integracionExterna'); // US-35
const { obtenerUmbralesLectura, limpiarCacheUmbrales, clasificarFrenada, clasificarAceleracion, validarRangoUmbral } = require('./umbralesLectura'); // H26 #8, US-22

// US-34: un usuario asignado a una flota (que no sea administrador) solo ve esa flota.
function flotaDelUsuario(usuario) {
  const rol = String(usuario?.rol || '').toLowerCase();
  if (rol === 'admin' || rol === 'administrador') return null;
  return usuario?.flota_id || null;
}

// Busca la cuenta por correo tal como se escribió y, si no, en minúsculas.
async function buscarUsuarioPorCorreo(correo) {
  const texto = String(correo || '').trim();
  if (!texto) return null;
  return (await prisma.usuarios.findUnique({ where: { correo: texto } }))
    || (texto !== texto.toLowerCase() ? prisma.usuarios.findUnique({ where: { correo: texto.toLowerCase() } }) : null);
}

async function obtenerConductorUsuario(prisma, usuario) {
  if (usuario?.rol !== 'conductor') return null;
  return prisma.conductores.findUnique({
    where: { correo: usuario.correo },
    select: { id: true },
  });
}

iniciarMonitoreo();

// ======================================================
// US-28 — endurecimiento de seguridad
// ======================================================
// Render (y cualquier proxy) pone la IP real del cliente en X-Forwarded-For.
app.set('trust proxy', 1);
app.use(helmet());

// CORS: en producción define CORS_ORIGIN con el/los dominios del dashboard,
// separados por coma (ej. https://driveguard.onrender.com,http://localhost:5173).
// Sin CORS_ORIGIN se permite cualquier origen (útil en desarrollo).
// Además se permiten siempre los dashboards del proyecto en Render (ver src/origenes.js).
app.use(cors({ origin: opcionesOrigen }));
app.use(express.json({ limit: '10mb' }));

// Límite general por IP. Se desactiva con RATE_LIMIT_DISABLED=1 (lo usan las pruebas).
const limitesActivos = process.env.RATE_LIMIT_DISABLED !== '1';
const RUTAS_SIMULADOR = ['/lecturas', '/gps', '/incidentes'];
const limiteGeneral = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 600,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skip: (req) => !limitesActivos || (req.method === 'POST' && RUTAS_SIMULADOR.includes(req.path)),
  message: { error: 'Demasiadas peticiones, intenta de nuevo en unos minutos' },
});
// Login y registro: muy estrictos para frenar fuerza bruta.
const limiteAutenticacion = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skip: () => !limitesActivos,
  message: { error: 'Demasiados intentos, espera 15 minutos antes de volver a intentar' },
});
// Rutas que alimenta el simulador/sensores: más holgado, pero también limitado.
const limiteSimulador = rateLimit({
  windowMs: 60 * 1000,
  // US-34: con varias flotas detrás de una misma IP el límite se sube con RATE_LIMIT_SIMULADOR.
  limit: Number(process.env.RATE_LIMIT_SIMULADOR || 1200),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skip: () => !limitesActivos,
  message: { error: 'Demasiadas lecturas por minuto' },
});
app.use(limiteGeneral);

initSockets(server, { prisma }); // Socket.io con salas por flota (US-34)

// Solo para pruebas: deshabilitada en producción y limitada a administradores.
const bloquearEnProduccion = (req, res, next) =>
  process.env.NODE_ENV === 'production' ? res.sendStatus(404) : next();
app.post('/test-alerta/:conductorId', bloquearEnProduccion, verificarToken, verificarRol('administrador'), (req, res) => {
  emitirAlerta(req.params.conductorId, {
    severidad: SEVERIDAD.GRAVE,
    tipo: 'frenada_brusca',
    mensaje: 'Alerta de prueba',
  });
  res.sendStatus(200);
});

app.get('/', (req, res) => {
  res.send('DriveGuard API activa');
});

// ======================================================
// HU-19: permisos por rol. verificarToken (middlewareAuth.js) ya deja
// req.usuario = { id, correo, rol } disponible; esto solo revisa el rol.
// ======================================================
// Usa el mismo verificador que H22 (middlewareRol.js), que trata "admin" y
// "administrador" como el mismo rol.
const requireRol = verificarRol;

// ============================================================
// Historia 18 — registro e inicio de sesión seguro al dashboard
// ============================================================

// Registro público: crea únicamente conductores. Los roles privilegiados se
// administran fuera de este endpoint.
app.post('/registro', limiteAutenticacion, async (req, res) => {
  try {
    const nombre = String(req.body?.nombre || '').trim();
    const correo = String(req.body?.correo || '').trim().toLowerCase();
    const contrasena = String(req.body?.contrasena || '');
    if (!nombre || !correo || !contrasena) {
      return res.status(400).json({ error: 'nombre, correo y contrasena son obligatorios' });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) {
      return res.status(400).json({ error: 'El correo no es válido' });
    }
    if (contrasena.length < 8) {
      return res.status(400).json({ error: 'La contraseña debe tener al menos 8 caracteres' });
    }
    // Antes un correo repetido terminaba en "Error interno del servidor".
    if (await buscarUsuarioPorCorreo(correo)) {
      return res.status(409).json({ error: 'Ya existe una cuenta con ese correo. Inicia sesión o usa «¿Olvidaste tu contraseña?».' });
    }
    const hash = await hashPassword(contrasena);
    const usuario = await prisma.usuarios.create({
      // El registro público nunca puede crear roles privilegiados.
      data: { nombre, correo, contrasena_hash: hash, rol: 'conductor', activo: true },
    });
    // La ficha de conductor puede existir de antes (datos de prueba o del simulador).
    await prisma.conductores.upsert({
      where: { correo },
      update: { nombre, contrasena_hash: hash },
      create: { nombre, correo, contrasena_hash: hash },
    });
    // Historia 23 — el registro es público, así que se guarda el nuevo usuario como actor.
    await registrarAuditoria(prisma, usuario.id, 'registro_usuario', `${usuario.correo} (${usuario.rol})`);
    res.status(201).json({ id: usuario.id, nombre: usuario.nombre, rol: usuario.rol });
  } catch (error) {
    responderError(res, error);
  }
});

app.post('/login', limiteAutenticacion, async (req, res) => {
  try {
    const correo = String(req.body?.correo || '').trim();
    const contrasena = String(req.body?.contrasena || '');

    if (!correo || !contrasena) {
      return res.status(400).json({ error: 'correo y contrasena son obligatorios' });
    }

    // Acepta el correo con o sin mayúsculas (las cuentas nuevas se guardan en minúsculas).
    const usuario = await buscarUsuarioPorCorreo(correo);

    // Mismo mensaje de error tanto si el correo no existe como si la
    // contraseña está mal — así no le damos pistas a quien intenta adivinar.
    if (!usuario || !usuario.activo) {
      await registrarAuditoria(prisma, null, 'login_fallido', correo);
      return res.status(401).json({ error: 'Credenciales inválidas' });
    }

    const passwordValida = await verificarPassword(contrasena, usuario.contrasena_hash);
    if (!passwordValida) {
      await registrarAuditoria(prisma, usuario.id, 'login_fallido', correo);
      return res.status(401).json({ error: 'Credenciales inválidas' });
    }

    if (usuario.rol === 'conductor') {
      await prisma.conductores.upsert({
        where: { correo: usuario.correo },
        update: { nombre: usuario.nombre, contrasena_hash: usuario.contrasena_hash },
        create: { nombre: usuario.nombre, correo: usuario.correo, contrasena_hash: usuario.contrasena_hash },
      });
    }

    const token = jwt.sign(
      { id: usuario.id, correo: usuario.correo, rol: usuario.rol, flota_id: usuario.flota_id || null },
      process.env.JWT_SECRET,
      { expiresIn: '8h' }
    );

    // Historia 23 — quién inició sesión y cuándo.
    await registrarAuditoria(prisma, usuario.id, 'login', usuario.correo);

    res.json({
      token,
      usuario: { id: usuario.id, nombre: usuario.nombre, correo: usuario.correo, rol: usuario.rol, flota_id: usuario.flota_id || null }
    });
  } catch (error) {
    responderError(res, error);
  }
});

// «¿Olvidaste tu contraseña?» — código por correo y restablecimiento
app.use(crearRutasRecuperacion({ prisma, obtenerTransporte: transportePorDefecto, buscarUsuarioPorCorreo, limite: limiteAutenticacion }));

// Historia 21 — centro de notificaciones (listar, marcar como leída)
app.use(crearRutasNotificaciones({ prisma, verificarToken }));

// Historia 23 — historial de auditoría (GET /auditoria) y lista de usuarios para el filtro
app.use(crearRutasAuditoria({ prisma, verificarToken, verificarRol }));

// US-19 — el administrador crea usuarios con cualquier rol, cambia roles y desactiva
app.use(crearRutasUsuarios({ prisma, verificarToken, verificarRol }));

// Modo conductor: el celular inicia y finaliza su recorrido y envía GPS + velocidad a /lecturas
app.use(crearRutasViaje({ prisma, verificarToken }));

// Asistente IA: resumen de la flota y preguntas en lenguaje natural (Gemini o respuesta con los datos)
app.use(crearRutasAsistente({ prisma, verificarToken }));

// US-30 — ranking y tendencias de riesgo por conductor (gerente / administrador)
app.use(crearRutasRanking({ prisma, verificarToken, verificarRol }));

// US-31 — reporte de la flota en PDF/Excel, suscripción por correo e historial de envíos
app.use(crearRutasReportesAutomaticos({ prisma, verificarToken, verificarRol, obtenerTransporte: transportePorDefecto }));

// US-34 — flotas
app.use(crearRutasFlotas({ prisma, verificarToken, verificarRol }));

// US-35 — API para sistemas externos (clave por cliente, límite de uso y webhooks)
app.use(crearRutasIntegracion({ prisma, verificarToken, verificarRol }));

// US-05 — fotos de emergencia tomadas por el celular del conductor (lista y foto de cada incidente)
app.use(crearRutasFotos({ prisma, verificarToken, flotaDelUsuario, obtenerConductorUsuario }));

// Editar, eliminar, restaurar y auditar viajes (administrador / gerente).
app.use(crearRutasEdicionViajes({ prisma, verificarToken, verificarRol, flotaDelUsuario }));

// Lista los umbrales configurables para cualquier usuario autenticado.
app.get('/configuracion', verificarToken, async (req, res) => {
  try {
    const umbrales = await prisma.configuraciones_umbral.findMany({
      orderBy: { clave: 'asc' }
    });
    res.json(umbrales);
  } catch (error) {
    responderError(res, error);
  }
});

// Solo el administrador puede actualizar un umbral.
app.put('/configuracion/:clave', verificarToken, verificarRol('administrador'), async (req, res) => {
  try {
    const { clave } = req.params;
    const { valor } = req.body;

    if (valor === undefined || valor === null || isNaN(Number(valor))) {
      return res.status(400).json({ error: "'valor' es obligatorio y debe ser numérico" });
    }

    const anterior = await prisma.configuraciones_umbral.findUnique({ where: { clave } });
    if (!anterior) {
      return res.status(404).json({ error: `No existe un umbral con la clave '${clave}'` });
    }
    // US-22 — fuera de rango se rechaza y se conserva el valor anterior.
    const fueraDeRango = validarRangoUmbral(clave, Number(valor));
    if (fueraDeRango) {
      return res.status(400).json({ error: fueraDeRango, valor_actual: anterior.valor });
    }

    const actualizado = await prisma.configuraciones_umbral.update({
      where: { clave },
      data: { valor: Number(valor), actualizado_por: req.usuario.id }
    });

    limpiarCacheUmbrales(); // H26 #8: /lecturas usa el valor nuevo de inmediato

    await registrarAuditoria(
      prisma,
      req.usuario.id,
      'cambio_configuracion',
      `${clave}: ${anterior.valor} -> ${actualizado.valor}`
    );

    res.json(actualizado);
  } catch (error) {
    responderError(res, error);
  }
});

// ======================================================
// Endpoints existentes
// ======================================================

app.get('/conductores', verificarToken, async (req, res) => {
  try {
    const conductor = await obtenerConductorUsuario(prisma, req.usuario);
    const flota = flotaDelUsuario(req.usuario);
    const where = req.usuario.rol === 'conductor'
      ? conductor ? { id: conductor.id } : { id: '__sin_conductor__' }
      : flota ? { flota_id: flota } : undefined;
    const conductores = await prisma.conductores.findMany({
      where,
      select: { id: true, nombre: true },
    });
    res.json(conductores);
  } catch (error) {
    responderError(res, error);
  }
});

app.get('/recorridos', verificarToken, async (req, res) => {
  try {
    // H27: antes devolvía TODOS los recorridos sin límite. Ahora se pagina
    // (?limite=100&pagina=1, máximo 500) y se ordena del más reciente al más antiguo.
    const limite = enteroAcotado(req.query.limite, 100, 1, 500);
    const pagina = enteroAcotado(req.query.pagina, 1, 1, 1000000);
    const conductor = await obtenerConductorUsuario(prisma, req.usuario);
    const flota = flotaDelUsuario(req.usuario);
    const where = req.usuario.rol === 'conductor'
      ? conductor ? { conductor_id: conductor.id } : { conductor_id: '__sin_conductor__' }
      : flota ? { conductores: { flota_id: flota } } : {};
    const recorridos = await prisma.recorridos.findMany({
      where: { ...where, eliminado_en: null }, // los viajes eliminados no se listan
      orderBy: { fecha_inicio: 'desc' },
      skip: (pagina - 1) * limite,
      take: limite,
    });
    res.json(recorridos);
  } catch (error) {
    responderError(res, error);
  }
});

// Endpoint para crear un incidente con la imagen capturada (cámara del dashboard).
// Si trae recorrido_id, el incidente queda ligado al recorrido (así aparece en el
// mapa y cuenta para el nivel de seguridad) y se avisa en tiempo real a los
// supervisores y se evalúan los eventos críticos de la Historia 21.
app.post('/incidentes', limiteSimulador, verificarTokenOClave, async (req, res) => {
  try {
    const { imagen, tipo, nivel_riesgo, recorrido_id } = req.body;

    if (recorrido_id && !esUuid(recorrido_id)) {
      return res.status(400).json({ error: 'recorrido_id no es un UUID válido' });
    }
    if (imagen !== undefined && imagen !== null && !fotoValida(imagen)) {
      return res.status(400).json({ error: 'imagen debe ser una foto JPEG, PNG o WEBP en base64 (data:image/...) de hasta 1,5 MB' });
    }

    const nuevoIncidente = await prisma.incidentes.create({
      data: {
        imagen_url: imagen,
        tipo: tipo || 'deteccion_camara',
        nivel_riesgo: nivel_riesgo || 'medio',
        ...(recorrido_id ? { recorrido_id } : {})
      }
    });

    if (recorrido_id) {
      const recorrido = await prisma.recorridos.findUnique({
        where: { id: recorrido_id },
        select: { conductor_id: true }
      });
      const conductor_id = recorrido && recorrido.conductor_id;
      if (conductor_id) {
        const severidad = nuevoIncidente.nivel_riesgo === 'alto' ? SEVERIDAD.GRAVE
          : nuevoIncidente.nivel_riesgo === 'bajo' ? SEVERIDAD.LEVE : SEVERIDAD.MODERADA;
        try {
          emitirAlerta(conductor_id, {
            tipo: nuevoIncidente.tipo,
            severidad,
            mensaje: `Incidente registrado por cámara: ${nuevoIncidente.tipo}`,
            recorrido_id,
            incidente_id: nuevoIncidente.id,
            con_foto: Boolean(nuevoIncidente.imagen_url),
          });
        } catch (error) {
          manejarError(error, 'emitirAlerta /incidentes', { recorrido_id });
        }
      }
      evaluarRecorrido(prisma, { recorrido_id, conductor_id }, {
        emitir: emitirNotificacion,
        enviarCorreo: (notificacion) => enviarCorreoNotificacion(prisma, notificacion),
        avisarExternos: (notificacion) => notificarWebhooks(prisma, notificacion), // US-35
      }).catch((error) => manejarError(error, 'evaluarRecorrido', { recorrido_id }));
    }

    res.json(nuevoIncidente);
  } catch (error) {
    responderError(res, error);
  }
});

// Recibe una lectura de sensor (velocidad, aceleracion) desde el simulador.
// H26 #8: los umbrales se leen de la pantalla «Umbrales» (configuraciones_umbral).
app.post('/lecturas', limiteSimulador, verificarTokenOClave, async (req, res) => {
  try {
    const { velocidad, aceleracion, recorrido_id, lat, lng, imagen } = req.body;
    let { conductor_id } = req.body;
    // US-05: foto que tomó el celular en el momento del evento (opcional). Si no es una
    // imagen válida, la lectura se guarda igual, sin foto.
    const foto = imagen ? fotoValida(imagen) : null;
    if (imagen && !foto) logger.warn('[lecturas] Se ignoró una foto que no es una imagen válida o es demasiado grande');

    // Modo conductor desde el celular: solo puede escribir en sus propios recorridos,
    // y el conductor que recibe la alerta sale del token (no de lo que envíe el cliente).
    if (req.usuario && normalizarRol(req.usuario.rol) === 'conductor') {
      const conductor = await obtenerConductorUsuario(prisma, req.usuario);
      const propio = conductor && esUuid(recorrido_id) && await prisma.recorridos.findFirst({
        where: { id: recorrido_id, conductor_id: conductor.id },
        select: { id: true },
      });
      if (!propio) return res.status(403).json({ error: 'Ese recorrido no es tuyo o no existe' });
      conductor_id = conductor.id;
    }

    const ubicacion = coordenadasValidas(lat, lng);
    if ((lat !== undefined || lng !== undefined) && !ubicacion) {
      return res.status(400).json({ error: 'lat debe estar entre -90 y 90 y lng entre -180 y 180' });
    }

    const nuevaLectura = await prisma.lecturas_sensor.create({
      data: {
        velocidad: velocidad,
        aceleracion: aceleracion,
        recorrido_id: recorrido_id || null,
      },
    });
    // GPS del celular: la ubicación va en la misma lectura (PostGIS no se puede escribir con Prisma).
    if (ubicacion && typeof prisma.$executeRaw === 'function') {
      await prisma.$executeRaw`
        UPDATE lecturas_sensor SET ubicacion = ST_SetSRID(ST_MakePoint(${ubicacion.lng}, ${ubicacion.lat}), 4326)
        WHERE id = ${nuevaLectura.id}::uuid
      `;
    }

    console.log('Lectura guardada:', nuevaLectura);

    // Historia 21 — si esta lectura es un evento de riesgo, al final se evalúa el recorrido.
    const umbrales = await obtenerUmbralesLectura(prisma);
    let huboEventoRiesgo = typeof velocidad === 'number' && velocidad > umbrales.LIMITE_VELOCIDAD;

    // Exceso de velocidad: un incidente y una alerta cuando el conductor PASA el límite
    // (no en cada lectura mientras sigue por encima).
    if (recorrido_id && cruzaLimiteVelocidad(recorrido_id, velocidad, umbrales.LIMITE_VELOCIDAD)) {
      const nivelRiesgo = velocidad >= umbrales.LIMITE_VELOCIDAD + 20 ? 'alto' : 'medio';
      // US-05: el celular también toma la foto al pasar el límite.
      const incidenteExceso = await prisma.incidentes.create({
        data: {
          recorrido_id, tipo: 'exceso_velocidad', nivel_riesgo: nivelRiesgo, fecha: new Date(),
          ...(foto ? { imagen_url: foto } : {}),
        },
      });
      if (conductor_id) {
        emitirAlerta(conductor_id, {
          tipo: 'exceso_velocidad',
          severidad: nivelRiesgo === 'alto' ? SEVERIDAD.GRAVE : SEVERIDAD.MODERADA,
          mensaje: `Exceso de velocidad: ${Math.round(velocidad)} km/h (límite ${umbrales.LIMITE_VELOCIDAD})${foto ? ' (con foto)' : ''}`,
          recorrido_id,
          incidente_id: incidenteExceso.id,
          con_foto: Boolean(foto),
          ...(ubicacion || {}),
        });
      }
    }

    const nivelFrenada = clasificarFrenada(aceleracion, umbrales);
    if (nivelFrenada) {
      const nivelRiesgo = nivelFrenada;
      const tipo = 'frenada_brusca';
      const fecha = new Date();

      const camposObligatorios = { tipo, recorrido_id, nivelRiesgo, fecha };
      const camposFaltantes = Object.entries(camposObligatorios)
        .filter(([_, valor]) => valor === null || valor === undefined || valor === '')
        .map(([nombre]) => nombre);

      if (camposFaltantes.length > 0) {
        console.error(`🚨 ALERTA: Incidente rechazado por campos incompletos: ${camposFaltantes.join(', ')}`);
      } else {
        const nuevoIncidente = await prisma.incidentes.create({
          data: {
            recorrido_id: recorrido_id,
            tipo: tipo,
            nivel_riesgo: nivelRiesgo,
            fecha: fecha,
            ...(foto ? { imagen_url: foto } : {}),
          },
        });

        console.log('⚠️  Incidente detectado y guardado:', { ...nuevoIncidente, imagen_url: foto ? '(foto)' : null });
        huboEventoRiesgo = true;

        // Historia 11 — avisar al conductor en tiempo real por Socket.io.
        if (conductor_id) {
          emitirAlerta(conductor_id, {
            tipo: tipo,
            severidad: nivelRiesgo === 'alto' ? SEVERIDAD.GRAVE : nivelRiesgo === 'medio' ? SEVERIDAD.MODERADA : SEVERIDAD.LEVE,
            mensaje: foto ? 'Frenada brusca detectada (con foto)' : 'Frenada brusca detectada',
            recorrido_id,
            incidente_id: nuevoIncidente.id,
            con_foto: Boolean(foto),
            ...(ubicacion || {}),
          });
        }
      }
    }

    // US-03 — aceleración repentina (el celular la detecta con el acelerómetro).
    const nivelArranque = recorrido_id ? clasificarAceleracion(aceleracion, umbrales) : null;
    if (nivelArranque) {
      const incidenteArranque = await prisma.incidentes.create({
        data: {
          recorrido_id, tipo: 'aceleracion_repentina', nivel_riesgo: nivelArranque, fecha: new Date(),
          ...(foto ? { imagen_url: foto } : {}),
        },
      });
      huboEventoRiesgo = true;
      if (conductor_id) {
        emitirAlerta(conductor_id, {
          tipo: 'aceleracion_repentina',
          severidad: nivelArranque === 'alto' ? SEVERIDAD.GRAVE : nivelArranque === 'medio' ? SEVERIDAD.MODERADA : SEVERIDAD.LEVE,
          mensaje: foto ? 'Aceleración repentina detectada (con foto)' : 'Aceleración repentina detectada',
          recorrido_id,
          incidente_id: incidenteArranque.id,
          con_foto: Boolean(foto),
          ...(ubicacion || {}),
        });
      }
    }

    // Historia 21 — evaluar eventos críticos (nivel bajo / incidentes repetidos) y notificar
    // al gerente por el dashboard y por correo. No bloquea la respuesta al sensor.
    if (recorrido_id && huboEventoRiesgo) {
      evaluarRecorrido(prisma, { recorrido_id, conductor_id }, {
        emitir: emitirNotificacion,
        enviarCorreo: (notificacion) => enviarCorreoNotificacion(prisma, notificacion),
        avisarExternos: (notificacion) => notificarWebhooks(prisma, notificacion), // US-35
      }).catch((error) => manejarError(error, 'evaluarRecorrido', { recorrido_id }));
    }

    res.status(201).json(nuevaLectura);
  } catch (error) {
    responderError(res, error);
  }
});

// US-09 y US-10: nivel de seguridad y comportamiento anormal del recorrido
app.get('/recorridos/:id/nivel-seguridad', verificarToken, async (req, res) => {
  try {
    const { id } = req.params;
    if (req.usuario.rol === 'conductor') {
      const conductor = await obtenerConductorUsuario(prisma, req.usuario);
      const recorrido = conductor && await prisma.recorridos.findFirst({
        where: { id, conductor_id: conductor.id },
        select: { id: true },
      });
      if (!recorrido) return res.status(403).json({ error: 'No tienes acceso a este recorrido' });
    }

    // H27: la base de datos cuenta (4 COUNT en paralelo, con índice) en vez de
    // traer todas las lecturas a memoria. La respuesta es idéntica a la anterior.
    const estado = await calcularEstadoRecorrido(prisma, id);

    if (estado.total_lecturas === 0) {
      return res.json({
        recorrido_id: id,
        nivel_seguridad: null,
        mensaje: 'No hay lecturas de sensor para este recorrido'
      });
    }

    // US-38: la clasificación la hace la IA (Gemini, con respaldo en el modelo
    // local v2). Con IA_PROVEEDOR=formula vuelve al cálculo anterior.
    const ia = await clasificarRecorrido(prisma, id, { estado });
    const clasificacion = ia.riesgoso ? 'anormal' : estado.total_incidentes > 0 ? 'riesgo_aislado' : 'normal';

    res.json({
      recorrido_id: id,
      total_lecturas: estado.total_lecturas,
      excesos_velocidad: estado.excesos_velocidad,
      frenadas_bruscas: estado.frenadas_bruscas,
      nivel_seguridad: ia.nivel_seguridad,
      nivel_formula: estado.nivel_seguridad,
      total_incidentes: estado.total_incidentes,
      comportamiento_anormal: ia.riesgoso,
      clasificacion,
      ia: {
        fuente: ia.fuente,
        modelo: ia.modelo,
        nivel_riesgo: ia.nivel_riesgo,
        confianza: ia.confianza,
        explicacion: ia.explicacion,
        respaldo: ia.respaldo,
      },
    });
  } catch (error) {
    responderError(res, error);
  }
});

// US-38 — estado del proveedor de IA (admin) y clasificación de los recorridos recientes
app.get('/ia/estado', verificarToken, verificarRol('administrador'), (req, res) => {
  res.json(estadoIa());
});

app.get('/ia/recorridos-recientes', verificarToken, verificarRol('supervisor', 'gerente', 'administrador'), async (req, res) => {
  try {
    const limite = enteroAcotado(req.query.limite, 6, 1, 12);
    const flota = flotaDelUsuario(req.usuario);
    const recorridos = await prisma.recorridos.findMany({
      where: { ...(flota ? { conductores: { flota_id: flota } } : {}), eliminado_en: null },
      orderBy: { fecha_inicio: 'desc' },
      take: limite,
      select: { id: true, conductor_id: true, fecha_inicio: true, fecha_fin: true, conductores: { select: { nombre: true } } },
    });
    const resultados = [];
    // En serie (no en paralelo) para respetar el cupo por minuto de Gemini.
    for (const r of recorridos) {
      const estado = await calcularEstadoRecorrido(prisma, r.id);
      if (estado.total_lecturas === 0) {
        resultados.push({ recorrido_id: r.id, conductor: r.conductores?.nombre || null, fecha_inicio: r.fecha_inicio, en_curso: !r.fecha_fin, ia: null });
        continue;
      }
      const ia = await clasificarRecorrido(prisma, r.id, { estado });
      resultados.push({
        recorrido_id: r.id,
        conductor: r.conductores?.nombre || null,
        fecha_inicio: r.fecha_inicio,
        en_curso: !r.fecha_fin,
        total_lecturas: estado.total_lecturas,
        total_incidentes: estado.total_incidentes,
        nivel_formula: estado.nivel_seguridad,
        ia,
      });
    }
    res.json({ proveedor: estadoIa().proveedor, resultados });
  } catch (error) {
    responderError(res, error);
  }
});

// Recibe coordenadas GPS y las guarda como punto geografico (PostGIS)
app.post('/gps', limiteSimulador, verificarTokenOClave, async (req, res) => {
  try {
    const { lat, lng, recorrido_id } = req.body;
    if (!esUuid(recorrido_id) || !coordenadasValidas(lat, lng)) {
      return res.status(400).json({ error: 'recorrido_id (UUID), lat y lng válidos son obligatorios' });
    }
    if (req.usuario && normalizarRol(req.usuario.rol) === 'conductor') {
      const conductor = await obtenerConductorUsuario(prisma, req.usuario);
      const propio = conductor && await prisma.recorridos.findFirst({ where: { id: recorrido_id, conductor_id: conductor.id }, select: { id: true } });
      if (!propio) return res.status(403).json({ error: 'Ese recorrido no es tuyo o no existe' });
    }

    await prisma.$executeRaw`
      INSERT INTO lecturas_sensor (recorrido_id, ubicacion)
      VALUES (${recorrido_id}::uuid, ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326))
    `;

    console.log(`GPS guardado: lat=${lat}, lng=${lng}`);
    res.status(201).json({ mensaje: 'Ubicacion guardada correctamente' });
  } catch (error) {
    responderError(res, error);
  }
});

// Coordenadas GPS de un recorrido (para el mapa - Historia 14)
app.get('/recorridos/:id/gps', verificarToken, async (req, res) => {
  try {
    const { id } = req.params;
    if (req.usuario.rol === 'conductor') {
      const conductor = await obtenerConductorUsuario(prisma, req.usuario);
      const recorrido = conductor && await prisma.recorridos.findFirst({
        where: { id, conductor_id: conductor.id },
        select: { id: true },
      });
      if (!recorrido) return res.status(403).json({ error: 'No tienes acceso a este recorrido' });
    }

    const puntos = await prisma.$queryRaw`
      SELECT
        ST_Y(ubicacion::geometry) AS lat,
        ST_X(ubicacion::geometry) AS lng,
        timestamp
      FROM lecturas_sensor
      WHERE recorrido_id = ${id}::uuid
        AND ubicacion IS NOT NULL
      ORDER BY timestamp ASC
    `;

    res.json(puntos);
  } catch (error) {
    responderError(res, error);
  }
});

// HU-13: Historial de incidentes con filtros (conductor, vehiculo, fechas)
// Optimizada: EXPLAIN ANALYZE confirmó Nested Loop + Index Scan, ~0.3ms con datos de prueba.
app.get('/incidentes/historial', verificarToken, async (req, res) => {
  try {
    const { conductor_id, fecha_inicio, fecha_fin, tipo_vehiculo, placa } = req.query;
    const condiciones = [];
    const valores = [];
    let idx = 1;

    condiciones.push('r.eliminado_en IS NULL'); // los viajes eliminados no aparecen en el historial
    let query = `
      SELECT i.id, c.nombre AS conductor, v.tipo AS tipo_vehiculo, v.placa,
             i.tipo, i.nivel_riesgo, i.fecha
      FROM incidentes i
      JOIN recorridos r ON i.recorrido_id = r.id
      JOIN conductores c ON r.conductor_id = c.id
      LEFT JOIN vehiculos v ON r.vehiculo_id = v.id
    `;
    if (req.usuario.rol === 'conductor') {
      condiciones.push(`r.conductor_id = (SELECT id FROM conductores WHERE correo = $${idx++})`);
      valores.push(req.usuario.correo);
    }
    const flotaUsuario = flotaDelUsuario(req.usuario); // US-34
    if (flotaUsuario) {
      condiciones.push(`c.flota_id = $${idx++}::uuid`);
      valores.push(flotaUsuario);
    }

    // Prisma envía los parámetros como texto: PostgreSQL necesita la conversión
    // explícita a uuid / timestamp o responde "operator does not exist".
    if (conductor_id) {
      if (!esUuid(conductor_id)) return res.status(400).json({ error: 'conductor_id no es un UUID válido' });
      condiciones.push(`c.id = $${idx++}::uuid`); valores.push(conductor_id);
    }
    if (fecha_inicio) {
      if (isNaN(new Date(fecha_inicio).getTime())) return res.status(400).json({ error: 'fecha_inicio no es válida. Usa el formato AAAA-MM-DD' });
      condiciones.push(`i.fecha >= $${idx++}::timestamp`); valores.push(fecha_inicio);
    }
    if (fecha_fin) {
      if (isNaN(new Date(fecha_fin).getTime())) return res.status(400).json({ error: 'fecha_fin no es válida. Usa el formato AAAA-MM-DD' });
      condiciones.push(`i.fecha <= $${idx++}::timestamp`); valores.push(fecha_fin);
    }
    if (tipo_vehiculo) { condiciones.push(`v.tipo = $${idx++}`); valores.push(tipo_vehiculo); }
    if (placa) { condiciones.push(`v.placa = $${idx++}`); valores.push(placa); }

    if (condiciones.length > 0) query += ' WHERE ' + condiciones.join(' AND ');
    query += ' ORDER BY i.fecha DESC';

    const resultado = await prisma.$queryRawUnsafe(query, ...valores);
    res.json(resultado);
  } catch (error) {
    responderError(res, error);
  }
});

// HU-15: Nivel de seguridad promedio de un conductor (COUNT(i.id), no COUNT(*),
// para no contar la fila fantasma del LEFT JOIN cuando no hay incidentes; y
// total_recorridos para distinguir "sin historial" de "historial perfecto").
app.get('/reportes/nivel-seguridad/:conductor_id', verificarToken, async (req, res) => {
  try {
    const { conductor_id } = req.params;

    if (!esUuid(conductor_id)) {
      return res.status(400).json({ error: 'conductor_id no es un UUID válido' });
    }
    // Un conductor solo puede ver su propio nivel de seguridad.
    if (req.usuario.rol === 'conductor') {
      const propio = await obtenerConductorUsuario(prisma, req.usuario);
      if (!propio || propio.id !== conductor_id) {
        return res.status(403).json({ error: 'No tienes acceso a este conductor' });
      }
    }

    const resultado = await prisma.$queryRaw`
      SELECT
          c.nombre AS conductor,
          COUNT(DISTINCT r.id) AS total_recorridos,
          COUNT(i.id) AS total_incidentes,
          GREATEST(
              100
              - (COUNT(i.id) FILTER (WHERE i.nivel_riesgo = 'alto') * 10)
              - (COUNT(i.id) FILTER (WHERE i.nivel_riesgo = 'medio') * 5),
              0
          ) AS nivel_seguridad_promedio
      FROM conductores c
      LEFT JOIN recorridos r ON r.conductor_id = c.id AND r.eliminado_en IS NULL
      LEFT JOIN incidentes i ON i.recorrido_id = r.id
      WHERE c.id = ${conductor_id}::uuid
      GROUP BY c.nombre
    `;

    if (resultado.length === 0) {
      return res.status(404).json({ mensaje: 'Conductor no encontrado.' });
    }

    const fila = resultado[0];

    if (Number(fila.total_recorridos) === 0) {
      return res.json({
        conductor: fila.conductor,
        nivel_seguridad_promedio: null,
        total_incidentes: 0,
        mensaje: 'No hay historial suficiente para calcular el nivel de seguridad de este conductor.',
      });
    }

    res.json(fila);
  } catch (error) {
    responderError(res, error);
  }
});

app.get('/vehiculos/tipos', verificarToken, async (req, res) => {
  try {
    const tipos = await prisma.vehiculos.findMany({
      distinct: ['tipo'],
      select: { tipo: true },
    });
    res.json(tipos.map(t => t.tipo));
  } catch (error) {
    responderError(res, error);
  }
});

// Incidentes de un recorrido con coordenadas, para pintarlos en el mapa (Historia 14)
app.get('/recorridos/:id/incidentes-mapa', verificarToken, async (req, res) => {
  try {
    const { id } = req.params;
    if (req.usuario.rol === 'conductor') {
      const conductor = await obtenerConductorUsuario(prisma, req.usuario);
      const recorrido = conductor && await prisma.recorridos.findFirst({
        where: { id, conductor_id: conductor.id },
        select: { id: true },
      });
      if (!recorrido) return res.status(403).json({ error: 'No tienes acceso a este recorrido' });
    }
    const incidentes = await prisma.$queryRaw`
      SELECT
        i.id,
        i.tipo,
        i.nivel_riesgo,
        i.fecha,
        (SELECT ST_Y(ls.ubicacion::geometry) FROM lecturas_sensor ls WHERE ls.recorrido_id = i.recorrido_id AND ls.ubicacion IS NOT NULL ORDER BY ABS(EXTRACT(EPOCH FROM (ls.timestamp - i.fecha))) LIMIT 1) AS lat,
        (SELECT ST_X(ls.ubicacion::geometry) FROM lecturas_sensor ls WHERE ls.recorrido_id = i.recorrido_id AND ls.ubicacion IS NOT NULL ORDER BY ABS(EXTRACT(EPOCH FROM (ls.timestamp - i.fecha))) LIMIT 1) AS lng
      FROM incidentes i
      WHERE i.recorrido_id = ${id}::uuid
      ORDER BY i.fecha ASC
    `;
    res.json(incidentes);
  } catch (error) {
    responderError(res, error);
  }
});

// ============================================================
// HU-16: Comparación del nivel de seguridad entre conductores o vehículos
// Usa la MISMA fórmula que US-09 (/recorridos/:id/nivel-seguridad)
// Filtros: ?por=conductor|vehiculo  &fecha_inicio=AAAA-MM-DD  &fecha_fin=AAAA-MM-DD
// ============================================================
function calcularNivelSeguridad(lecturas) {
  if (lecturas.length === 0) return null;

  const LIMITE_VELOCIDAD = 80;
  const LIMITE_FRENADA_BRUSCA = -4;

  let excesosVelocidad = 0;
  let frenadasBruscas = 0;

  lecturas.forEach(lectura => {
    if (lectura.velocidad !== null && lectura.velocidad > LIMITE_VELOCIDAD) excesosVelocidad++;
    if (lectura.aceleracion !== null && lectura.aceleracion < LIMITE_FRENADA_BRUSCA) frenadasBruscas++;
  });

  let nivel = 100 - (excesosVelocidad * 5) - (frenadasBruscas * 10);
  if (nivel < 0) nivel = 0;

  return { nivel, excesosVelocidad, frenadasBruscas };
}

app.get('/comparacion/nivel-seguridad', verificarToken, verificarRol('administrador', 'gerente', 'supervisor'), async (req, res) => {
  try {
    const por = req.query.por || 'conductor';

    if (por !== 'conductor' && por !== 'vehiculo') {
      return res.status(400).json({ error: "El parámetro 'por' debe ser 'conductor' o 'vehiculo'" });
    }

    const { fecha_inicio, fecha_fin } = req.query;
    const filtroFecha = {};

    if (fecha_inicio) {
      const desde = new Date(fecha_inicio);
      if (isNaN(desde.getTime())) {
        return res.status(400).json({ error: "fecha_inicio no es válida. Usa el formato AAAA-MM-DD" });
      }
      filtroFecha.gte = desde;
    }

    if (fecha_fin) {
      const hasta = new Date(fecha_fin);
      if (isNaN(hasta.getTime())) {
        return res.status(400).json({ error: "fecha_fin no es válida. Usa el formato AAAA-MM-DD" });
      }
      if (fecha_fin.length === 10) hasta.setUTCHours(23, 59, 59, 999);
      filtroFecha.lte = hasta;
    }

    if (filtroFecha.gte && filtroFecha.lte && filtroFecha.gte > filtroFecha.lte) {
      return res.status(400).json({ error: "fecha_inicio no puede ser posterior a fecha_fin" });
    }

    const where = Object.keys(filtroFecha).length > 0 ? { fecha_inicio: filtroFecha, eliminado_en: null } : { eliminado_en: null };
    const flotaComparacion = flotaDelUsuario(req.usuario); // US-34
    if (flotaComparacion) where.conductores = { flota_id: flotaComparacion };

    const recorridos = await prisma.recorridos.findMany({
      where,
      select: {
        id: true,
        conductor_id: true,
        vehiculo_id: true,
        conductores: { select: { nombre: true } },
        vehiculos: { select: { placa: true, tipo: true, marca: true, modelo: true } },
        lecturas_sensor: { select: { velocidad: true, aceleracion: true } },
        _count: { select: { incidentes: true } }
      }
    });

    const UMBRAL_NIVEL_BAJO = 50;
    const UMBRAL_INCIDENTES = 3;

    const grupos = {};

    recorridos.forEach(recorrido => {
      const clave = por === 'conductor' ? recorrido.conductor_id : recorrido.vehiculo_id;
      if (!clave) return;

      if (!grupos[clave]) {
        grupos[clave] = {
          id: clave,
          nombre: por === 'conductor'
            ? (recorrido.conductores?.nombre || 'Sin nombre')
            : (recorrido.vehiculos?.placa || 'Sin placa'),
          detalle: por === 'vehiculo' && recorrido.vehiculos
            ? { tipo: recorrido.vehiculos.tipo, marca: recorrido.vehiculos.marca, modelo: recorrido.vehiculos.modelo }
            : undefined,
          total_recorridos: 0,
          recorridos_evaluados: 0,
          suma_niveles: 0,
          excesos_velocidad: 0,
          frenadas_bruscas: 0,
          total_incidentes: 0,
          recorridos_anormales: 0
        };
      }

      const grupo = grupos[clave];
      const totalIncidentes = recorrido._count.incidentes;

      grupo.total_recorridos++;
      grupo.total_incidentes += totalIncidentes;

      const resultado = calcularNivelSeguridad(recorrido.lecturas_sensor);
      if (resultado === null) return;

      grupo.recorridos_evaluados++;
      grupo.suma_niveles += resultado.nivel;
      grupo.excesos_velocidad += resultado.excesosVelocidad;
      grupo.frenadas_bruscas += resultado.frenadasBruscas;

      if (resultado.nivel < UMBRAL_NIVEL_BAJO || totalIncidentes >= UMBRAL_INCIDENTES) {
        grupo.recorridos_anormales++;
      }
    });

    const resultados = Object.values(grupos)
      .map(grupo => {
        const { suma_niveles, ...resto } = grupo;
        return {
          ...resto,
          nivel_seguridad_promedio: grupo.recorridos_evaluados > 0
            ? Math.round((suma_niveles / grupo.recorridos_evaluados) * 10) / 10
            : null
        };
      })
      .sort((a, b) => {
        if (a.nivel_seguridad_promedio === null) return 1;
        if (b.nivel_seguridad_promedio === null) return -1;
        return b.nivel_seguridad_promedio - a.nivel_seguridad_promedio;
      })
      .map((item, index) => ({ posicion: index + 1, ...item }));

    res.json({
      comparacion_por: por,
      filtros: { fecha_inicio: fecha_inicio || null, fecha_fin: fecha_fin || null },
      total: resultados.length,
      resultados
    });
  } catch (error) {
    responderError(res, error);
  }
});

// ============================================================
// HU-20: Exportación de reportes de seguridad en PDF o Excel
// Lee reportes_seguridad (la llena el job de HU-17, más abajo)
// Uso: /reportes/exportar?formato=pdf|excel  (opcionales: &conductor_id=...&fecha_inicio=...&fecha_fin=...)
// Solo admin/gerente pueden exportar (HU-19: permisos por rol)
// ============================================================
function formatearFecha(fecha) {
  if (!fecha) return '-';
  return new Date(fecha).toISOString().slice(0, 10);
}

function formatearNivel(nivel) {
  if (nivel === null || nivel === undefined) return '-';
  return Math.round(nivel * 10) / 10;
}

app.get('/reportes/exportar', verificarToken, requireRol('admin', 'gerente'),
  auditar(prisma, 'exportar_reporte', (req) => `formato=${req.query.formato || ''}${req.query.conductor_id ? ` conductor=${req.query.conductor_id}` : ''}`),
  async (req, res) => {
  try {
    const formato = (req.query.formato || '').toLowerCase();
    const { conductor_id, fecha_inicio, fecha_fin } = req.query;

    if (formato !== 'pdf' && formato !== 'excel') {
      return res.status(400).json({ error: "El parámetro 'formato' debe ser 'pdf' o 'excel'" });
    }

    const where = {};
    if (conductor_id) where.conductor_id = conductor_id;

    if (fecha_inicio) {
      const desde = new Date(fecha_inicio);
      if (isNaN(desde.getTime())) {
        return res.status(400).json({ error: 'fecha_inicio no es válida. Usa el formato AAAA-MM-DD' });
      }
      where.periodo_inicio = { gte: desde };
    }

    if (fecha_fin) {
      const hasta = new Date(fecha_fin);
      if (isNaN(hasta.getTime())) {
        return res.status(400).json({ error: 'fecha_fin no es válida. Usa el formato AAAA-MM-DD' });
      }
      if (fecha_fin.length === 10) hasta.setUTCHours(23, 59, 59, 999);
      where.periodo_fin = { lte: hasta };
    }

    const reportes = await prisma.reportes_seguridad.findMany({
      where,
      include: { conductores: { select: { nombre: true } } },
      orderBy: { fecha_generacion: 'desc' }
    });

    const filas = reportes.map(r => ({
      conductor: r.conductores?.nombre || 'Sin conductor',
      periodo_inicio: formatearFecha(r.periodo_inicio),
      periodo_fin: formatearFecha(r.periodo_fin),
      nivel: formatearNivel(r.nivel_seguridad_promedio),
      incidentes: r.total_incidentes ?? 0,
      generado: formatearFecha(r.fecha_generacion)
    }));

    const hoy = formatearFecha(new Date());
    const textoFiltros = [
      conductor_id ? `Conductor: ${filas[0]?.conductor || conductor_id}` : null,
      fecha_inicio ? `Desde: ${fecha_inicio}` : null,
      fecha_fin ? `Hasta: ${fecha_fin}` : null
    ].filter(Boolean).join('   ') || 'Sin filtros (todos los reportes)';

    // ---------------- EXCEL ----------------
    if (formato === 'excel') {
      const libro = new ExcelJS.Workbook();
      libro.creator = 'DriveGuard-AI';
      const hoja = libro.addWorksheet('Reportes de seguridad');

      hoja.columns = [
        { header: 'Conductor', key: 'conductor', width: 28 },
        { header: 'Periodo inicio', key: 'periodo_inicio', width: 16 },
        { header: 'Periodo fin', key: 'periodo_fin', width: 16 },
        { header: 'Nivel de seguridad promedio', key: 'nivel', width: 28 },
        { header: 'Total incidentes', key: 'incidentes', width: 18 },
        { header: 'Fecha de generación', key: 'generado', width: 20 }
      ];

      hoja.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
      hoja.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2563EB' } };

      if (filas.length === 0) {
        hoja.addRow({ conductor: 'No hay reportes para los filtros seleccionados' });
      } else {
        filas.forEach(fila => hoja.addRow(fila));
      }

      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="reporte-seguridad-${hoy}.xlsx"`);
      await libro.xlsx.write(res);
      return res.end();
    }

    // ---------------- PDF ----------------
    const doc = new PDFDocument({ size: 'A4', margin: 40 });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="reporte-seguridad-${hoy}.pdf"`);
    doc.pipe(res);

    doc.fontSize(18).font('Helvetica-Bold').text('DriveGuard-AI — Reporte de seguridad');
    doc.moveDown(0.3);
    doc.fontSize(10).font('Helvetica').fillColor('#555555')
      .text(`Generado el ${hoy}`)
      .text(textoFiltros)
      .text(`Total de reportes: ${filas.length}`);
    doc.fillColor('black').moveDown(1);

    const columnas = [
      { titulo: 'Conductor', clave: 'conductor', ancho: 150 },
      { titulo: 'Periodo inicio', clave: 'periodo_inicio', ancho: 80 },
      { titulo: 'Periodo fin', clave: 'periodo_fin', ancho: 80 },
      { titulo: 'Nivel prom.', clave: 'nivel', ancho: 65 },
      { titulo: 'Incidentes', clave: 'incidentes', ancho: 60 },
      { titulo: 'Generado', clave: 'generado', ancho: 80 }
    ];
    const ALTO_FILA = 20;
    const X_INICIO = 40;

    const dibujarFila = (valores, y, esEncabezado) => {
      if (esEncabezado) {
        doc.rect(X_INICIO, y, 515, ALTO_FILA).fill('#2563eb');
        doc.fillColor('white').font('Helvetica-Bold');
      } else {
        doc.fillColor('black').font('Helvetica');
      }
      let x = X_INICIO;
      columnas.forEach(col => {
        doc.fontSize(9).text(String(valores[col.clave] ?? col.titulo), x + 4, y + 6, {
          width: col.ancho - 8,
          height: ALTO_FILA - 8,
          ellipsis: true,
          lineBreak: false
        });
        x += col.ancho;
      });
      if (!esEncabezado) {
        doc.moveTo(X_INICIO, y + ALTO_FILA).lineTo(X_INICIO + 515, y + ALTO_FILA)
          .strokeColor('#dddddd').stroke();
      }
    };

    const encabezado = {};
    columnas.forEach(col => { encabezado[col.clave] = col.titulo; });

    let y = doc.y;
    dibujarFila(encabezado, y, true);
    y += ALTO_FILA;

    if (filas.length === 0) {
      doc.fillColor('black').font('Helvetica').fontSize(10)
        .text('No hay reportes para los filtros seleccionados.', X_INICIO, y + 10);
    } else {
      filas.forEach(fila => {
        if (y + ALTO_FILA > doc.page.height - 50) {
          doc.addPage();
          y = 40;
          dibujarFila(encabezado, y, true);
          y += ALTO_FILA;
        }
        dibujarFila(fila, y, false);
        y += ALTO_FILA;
      });
    }

    doc.end();
  } catch (error) {
    console.error(error);
    if (!res.headersSent) {
      responderError(res, error);
    } else {
      res.end();
    }
  }
});

// ======================================================
// HU-17: Reportes periódicos de seguridad vial
// Llena la tabla reportes_seguridad que lee /reportes/exportar arriba.
// ======================================================

async function generarReportesSemanal() {
  const conductores = await prisma.conductores.findMany();
  const hoy = new Date();
  const haceUnaSemana = new Date(hoy.getTime() - 7 * 24 * 60 * 60 * 1000);

  for (const conductor of conductores) {
    const stats = await prisma.$queryRaw`
      SELECT COUNT(i.id) AS total,
             COUNT(i.id) FILTER (WHERE i.nivel_riesgo = 'alto') AS altos,
             COUNT(i.id) FILTER (WHERE i.nivel_riesgo = 'medio') AS medios
      FROM recorridos r
      LEFT JOIN incidentes i ON i.recorrido_id = r.id
        AND i.fecha BETWEEN ${haceUnaSemana} AND ${hoy}
      WHERE r.conductor_id = ${conductor.id}::uuid AND r.eliminado_en IS NULL
    `;
    const { total, altos, medios } = stats[0];
    const nivel = Math.max(0, 100 - Number(altos) * 10 - Number(medios) * 5);

    await prisma.reportes_seguridad.create({
      data: {
        periodo_inicio: haceUnaSemana,
        periodo_fin: hoy,
        conductor_id: conductor.id,
        total_incidentes: Number(total),
        nivel_seguridad_promedio: nivel,
      },
    });
  }
  console.log(`[reportePeriodico] Reporte generado para ${conductores.length} conductores`);
}

// Todos los lunes a las 6am genera el reporte semanal automáticamente
cron.schedule('0 6 * * 1', generarReportesSemanal, { timezone: process.env.TZ_REPORTES || 'America/Bogota' });

// US-31 — reporte de la flota en PDF y Excel, enviado por correo a quienes lo pidieron.
// Por defecto los lunes a las 7:00 (hora de Colombia). Se cambia con REPORTE_AUTOMATICO_CRON.
if (process.env.REPORTE_AUTOMATICO_CRON !== 'off') {
  cron.schedule(process.env.REPORTE_AUTOMATICO_CRON || '0 7 * * 1', () => {
    enviarReporteAutomatico(prisma, { transporte: transportePorDefecto(), origen: 'automatico' })
      .catch((error) => manejarError(error, 'reporte automático'));
  }, { timezone: process.env.TZ_REPORTES || 'America/Bogota' });
}

// Forzar la generación manualmente (pruebas / admin)
app.post('/reportes/generar-ahora', verificarToken, requireRol('admin'),
  auditar(prisma, 'generar_reportes', 'generación manual de reportes periódicos'),
  async (req, res) => {
  try {
    await generarReportesSemanal();
    res.json({ mensaje: 'Reporte generado manualmente' });
  } catch (error) {
    responderError(res, error);
  }
});

// Consulta de reportes por período (sin exportar archivo, solo JSON)
app.get('/reportes/periodico', verificarToken, verificarRol('administrador', 'gerente', 'supervisor'), async (req, res) => {
  try {
    const { conductor_id, desde, hasta } = req.query;
    const where = {};
    if (conductor_id) where.conductor_id = conductor_id;
    if (desde && hasta) where.periodo_inicio = { gte: new Date(desde) };

    const reportes = await prisma.reportes_seguridad.findMany({
      where,
      orderBy: { periodo_inicio: 'desc' },
    });
    res.json(reportes);
  } catch (error) {
    responderError(res, error);
  }
});

if (process.env.NODE_ENV === 'production') {
  Sentry.setupExpressErrorHandler(app);
}

process.on('unhandledRejection', (error) => {
  manejarError(error, 'unhandledRejection');
});
process.on('uncaughtException', (error) => {
  manejarError(error, 'uncaughtException');
});

const PORT = process.env.PORT || 4000;
server.listen(PORT, () => {
  console.log(`Servidor corriendo en http://localhost:${PORT}`);
  avisarSiBaseInterna();
});

// En el computador, la URL INTERNA de Render (host dpg-…-a, sin dominio) no conecta:
// avisa qué cambiar en lugar de fallar en cada petición sin explicación.
function avisarSiBaseInterna() {
  try {
    const host = new URL(process.env.DATABASE_URL || '').hostname;
    if (/^dpg-[a-z0-9]+-a$/.test(host) && !process.env.RENDER) {
      console.warn('\n⚠️  DATABASE_URL es la URL INTERNA de Render y solo funciona dentro de Render.');
      console.warn('   En tu computador usa la "External Database URL": Render → driveguard-db → Connect → External.');
      console.warn('   Termina en algo como .oregon-postgres.render.com\n');
    }
  } catch {
    // DATABASE_URL vacía o con otro formato: Prisma ya da su propio error.
  }
}

// Se exporta para poder probar el servidor completo (npm test).
module.exports = { app, server };
