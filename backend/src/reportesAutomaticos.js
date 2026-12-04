// reportesAutomaticos.js
// US-31 — Reportes automáticos.
//   - Diseño del reporte (docs/US-31-diseno-reportes.md): resumen de la flota,
//     incidentes por tipo y nivel, y los conductores con más riesgo (ranking US-30).
//   - Se genera en PDF y Excel y se crea solo cada semana (cron en server.js).
//   - Se envía por correo a los gerentes/administradores que lo pidieron
//     (usuarios.recibir_reportes = true) y cada envío queda registrado en
//     envios_reporte y en la auditoría.
//
// Rutas:
//   GET  /reportes/flota?formato=pdf|excel|json&desde=AAAA-MM-DD&hasta=AAAA-MM-DD   (gerente, admin)
//   GET  /reportes/suscripcion           ¿recibo el reporte por correo?          (gerente, admin)
//   PUT  /reportes/suscripcion {recibir}  activar / desactivar                    (gerente, admin)
//   GET  /reportes/envios                 historial de envíos                     (gerente, admin)
//   POST /reportes/enviar-ahora           genera y envía ya                        (admin)

const logger = require('./logger');
const { normalizarRol } = require('./middlewareRol');
const { registrarAuditoria } = require('./auditoria');
const { obtenerRanking } = require('./ranking');
const { parsearFecha } = require('./validaciones');

const ROLES_REPORTE = ['gerente', 'administrador'];
const ETIQUETA_TIPO = {
  frenada_brusca: 'Frenada brusca', deteccion_camara: 'Detección por cámara', exceso_velocidad: 'Exceso de velocidad',
  distraccion: 'Distracción', proximidad: 'Proximidad peligrosa', accidente: 'Accidente', choque: 'Choque',
};

function fechaTexto(d) {
  return new Date(d).toISOString().slice(0, 10);
}

/** Resumen de la flota en un periodo (por defecto, los últimos 7 días). */
async function construirResumenFlota(prisma, { desde, hasta, flota_id, ahora = new Date() } = {}) {
  const fin = hasta || ahora;
  const inicio = desde || new Date(fin.getTime() - 7 * 86400000);
  const valores = [inicio, fin];
  let filtroFlota = '';
  if (flota_id) {
    valores.push(flota_id);
    filtroFlota = ` AND c.flota_id = $3::uuid`;
  }

  const [porTipo, totales, ranking] = await Promise.all([
    prisma.$queryRawUnsafe(`
      SELECT COALESCE(i.tipo, 'sin_tipo') AS tipo,
             COUNT(*)::int AS total,
             COUNT(*) FILTER (WHERE i.nivel_riesgo = 'alto')::int AS altos,
             COUNT(*) FILTER (WHERE i.nivel_riesgo = 'medio')::int AS medios,
             COUNT(*) FILTER (WHERE i.nivel_riesgo = 'bajo')::int AS bajos
      FROM incidentes i
      JOIN recorridos r ON r.id = i.recorrido_id
      JOIN conductores c ON c.id = r.conductor_id
      WHERE i.fecha BETWEEN $1::timestamp AND $2::timestamp AND r.eliminado_en IS NULL${filtroFlota}
      GROUP BY 1 ORDER BY 2 DESC`, ...valores),
    prisma.$queryRawUnsafe(`
      SELECT COUNT(DISTINCT r.id)::int AS recorridos,
             COUNT(DISTINCT r.conductor_id)::int AS conductores_activos
      FROM recorridos r
      JOIN conductores c ON c.id = r.conductor_id
      WHERE r.fecha_inicio BETWEEN $1::timestamp AND $2::timestamp AND r.eliminado_en IS NULL${filtroFlota}`, ...valores),
    obtenerRanking(prisma, { periodo: 'semana', periodos: 4, flota_id, ahora: fin }),
  ]);

  const incidentes = porTipo.reduce(
    (s, f) => ({ total: s.total + f.total, altos: s.altos + f.altos, medios: s.medios + f.medios, bajos: s.bajos + f.bajos }),
    { total: 0, altos: 0, medios: 0, bajos: 0 }
  );
  const conNivel = ranking.ranking.filter((r) => r.nivel_seguridad_promedio !== null);
  return {
    periodo: { desde: fechaTexto(inicio), hasta: fechaTexto(fin) },
    flota_id: flota_id || null,
    resumen: {
      recorridos: totales[0]?.recorridos || 0,
      conductores_activos: totales[0]?.conductores_activos || 0,
      incidentes,
      nivel_seguridad_promedio: conNivel.length
        ? Math.round((conNivel.reduce((s, r) => s + r.nivel_seguridad_promedio, 0) / conNivel.length) * 10) / 10
        : null,
    },
    incidentes_por_tipo: porTipo.map((f) => ({ ...f, etiqueta: ETIQUETA_TIPO[f.tipo] || String(f.tipo).replace(/_/g, ' ') })),
    conductores_mayor_riesgo: ranking.ranking.slice(0, 5).map((r) => ({
      posicion: r.posicion, conductor: r.conductor, puntaje_riesgo: r.puntaje_riesgo, categoria: r.categoria,
      tendencia: r.tendencia, incidentes: r.incidentes,
    })),
  };
}

const TEXTO_TENDENCIA = { empeora: 'Empeora', mejora: 'Mejora', estable: 'Estable', sin_datos: 'Sin datos' };

async function generarExcel(r) {
  const ExcelJS = require('exceljs');
  const libro = new ExcelJS.Workbook();
  libro.creator = 'DriveGuard-AI';
  const encabezado = (hoja) => {
    hoja.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    hoja.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2563EB' } };
  };

  const h1 = libro.addWorksheet('Resumen');
  h1.columns = [{ header: 'Indicador', key: 'k', width: 34 }, { header: 'Valor', key: 'v', width: 22 }];
  encabezado(h1);
  [
    ['Periodo', `${r.periodo.desde} a ${r.periodo.hasta}`],
    ['Recorridos', r.resumen.recorridos],
    ['Conductores activos', r.resumen.conductores_activos],
    ['Nivel de seguridad promedio', r.resumen.nivel_seguridad_promedio ?? '-'],
    ['Incidentes', r.resumen.incidentes.total],
    ['Incidentes de riesgo alto', r.resumen.incidentes.altos],
    ['Incidentes de riesgo medio', r.resumen.incidentes.medios],
    ['Incidentes de riesgo bajo', r.resumen.incidentes.bajos],
  ].forEach(([k, v]) => h1.addRow({ k, v }));

  const h2 = libro.addWorksheet('Incidentes por tipo');
  h2.columns = [
    { header: 'Tipo', key: 'etiqueta', width: 26 }, { header: 'Total', key: 'total', width: 10 },
    { header: 'Alto', key: 'altos', width: 10 }, { header: 'Medio', key: 'medios', width: 10 }, { header: 'Bajo', key: 'bajos', width: 10 },
  ];
  encabezado(h2);
  r.incidentes_por_tipo.forEach((f) => h2.addRow(f));

  const h3 = libro.addWorksheet('Mayor riesgo');
  h3.columns = [
    { header: '#', key: 'posicion', width: 6 }, { header: 'Conductor', key: 'conductor', width: 28 },
    { header: 'Puntaje de riesgo', key: 'puntaje_riesgo', width: 18 }, { header: 'Categoría', key: 'categoria', width: 12 },
    { header: 'Tendencia', key: 'tendencia', width: 12 }, { header: 'Incidentes', key: 'incidentes', width: 12 },
  ];
  encabezado(h3);
  r.conductores_mayor_riesgo.forEach((f) => h3.addRow({ ...f, tendencia: TEXTO_TENDENCIA[f.tendencia] || f.tendencia }));

  return Buffer.from(await libro.xlsx.writeBuffer());
}

function generarPdf(r) {
  const PDFDocument = require('pdfkit');
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40 });
    const partes = [];
    doc.on('data', (p) => partes.push(p));
    doc.on('end', () => resolve(Buffer.concat(partes)));
    doc.on('error', reject);

    doc.fontSize(18).font('Helvetica-Bold').fillColor('#111111').text('DriveGuard-AI — Reporte de la flota');
    doc.fontSize(10).font('Helvetica').fillColor('#555555').text(`Periodo: ${r.periodo.desde} a ${r.periodo.hasta}`);
    doc.moveDown();

    doc.fontSize(13).font('Helvetica-Bold').fillColor('#111111').text('1. Resumen de la flota');
    doc.fontSize(10).font('Helvetica');
    const n = r.resumen;
    [
      `Recorridos: ${n.recorridos}   ·   Conductores activos: ${n.conductores_activos}`,
      `Nivel de seguridad promedio: ${n.nivel_seguridad_promedio ?? 'sin lecturas'} / 100`,
      `Incidentes: ${n.incidentes.total} (alto ${n.incidentes.altos}, medio ${n.incidentes.medios}, bajo ${n.incidentes.bajos})`,
    ].forEach((t) => doc.text(t));
    doc.moveDown();

    const tabla = (titulo, columnas, filas, vacio) => {
      doc.fontSize(13).font('Helvetica-Bold').fillColor('#111111').text(titulo);
      doc.moveDown(0.3);
      let y = doc.y;
      let x = 40;
      doc.rect(40, y, 515, 18).fill('#2563eb');
      doc.fillColor('white').fontSize(9).font('Helvetica-Bold');
      columnas.forEach((c) => { doc.text(c.t, x + 4, y + 5, { width: c.w - 8, lineBreak: false }); x += c.w; });
      y += 18;
      doc.font('Helvetica').fillColor('black');
      if (!filas.length) { doc.text(vacio, 44, y + 5); y += 18; }
      filas.forEach((f) => {
        x = 40;
        columnas.forEach((c) => { doc.text(String(f[c.k] ?? '-'), x + 4, y + 5, { width: c.w - 8, lineBreak: false, ellipsis: true }); x += c.w; });
        y += 18;
        doc.moveTo(40, y).lineTo(555, y).strokeColor('#dddddd').stroke();
      });
      doc.x = 40; doc.y = y + 12;
    };

    tabla('2. Incidentes por tipo', [
      { t: 'Tipo', k: 'etiqueta', w: 195 }, { t: 'Total', k: 'total', w: 80 }, { t: 'Alto', k: 'altos', w: 80 },
      { t: 'Medio', k: 'medios', w: 80 }, { t: 'Bajo', k: 'bajos', w: 80 },
    ], r.incidentes_por_tipo, 'Sin incidentes en el periodo.');

    tabla('3. Conductores con más riesgo', [
      { t: '#', k: 'posicion', w: 35 }, { t: 'Conductor', k: 'conductor', w: 180 }, { t: 'Puntaje', k: 'puntaje_riesgo', w: 75 },
      { t: 'Categoría', k: 'categoria', w: 75 }, { t: 'Tendencia', k: 'tendencia', w: 80 }, { t: 'Incidentes', k: 'incidentes', w: 70 },
    ], r.conductores_mayor_riesgo.map((f) => ({ ...f, tendencia: TEXTO_TENDENCIA[f.tendencia] || f.tendencia })), 'Sin recorridos en el periodo.');

    doc.fontSize(8).fillColor('#777777').text('Puntaje de riesgo 0–100 (más alto = más riesgo). Generado automáticamente por DriveGuard-AI.', 40, doc.y);
    doc.end();
  });
}

async function destinatariosReporte(prisma) {
  const usuarios = await prisma.usuarios.findMany({
    where: { activo: true, recibir_reportes: true },
    select: { correo: true, rol: true },
  });
  return usuarios.filter((u) => u.correo && ROLES_REPORTE.includes(normalizarRol(u.rol))).map((u) => u.correo);
}

/**
 * Genera el reporte (PDF + Excel) y lo envía a quienes lo pidieron. Nunca lanza.
 * Siempre deja una fila en envios_reporte con el resultado.
 */
async function enviarReporteAutomatico(prisma, { transporte, origen = 'automatico', usuario_id = null, ahora = new Date() } = {}) {
  let registro = { estado: 'error', destinatarios: '', detalle: '' };
  let resumen = null;
  try {
    resumen = await construirResumenFlota(prisma, { ahora });
    const destinatarios = await destinatariosReporte(prisma);
    if (!transporte) {
      registro = { estado: 'smtp_no_configurado', destinatarios: destinatarios.join(', '), detalle: 'Falta configurar el correo (BREVO_API_KEY o SMTP_HOST): el reporte se generó pero no se envió' };
    } else if (destinatarios.length === 0) {
      registro = { estado: 'sin_destinatarios', destinatarios: '', detalle: 'Ningún gerente activó "Recibir reportes por correo"' };
    } else {
      const [pdf, excel] = await Promise.all([generarPdf(resumen), generarExcel(resumen)]);
      const nombre = `reporte-flota-${resumen.periodo.hasta}`;
      await transporte.sendMail({
        from: process.env.SMTP_FROM || process.env.SMTP_USER || 'driveguard@localhost',
        to: destinatarios.join(', '),
        subject: `[DriveGuard AI] Reporte de la flota ${resumen.periodo.desde} a ${resumen.periodo.hasta}`,
        text: [
          `Resumen del ${resumen.periodo.desde} al ${resumen.periodo.hasta}:`,
          `- Recorridos: ${resumen.resumen.recorridos}`,
          `- Incidentes: ${resumen.resumen.incidentes.total} (${resumen.resumen.incidentes.altos} de riesgo alto)`,
          `- Nivel de seguridad promedio: ${resumen.resumen.nivel_seguridad_promedio ?? 'sin lecturas'}`,
          '', 'Adjuntos: el reporte completo en PDF y Excel.',
          process.env.DASHBOARD_URL ? `Dashboard: ${process.env.DASHBOARD_URL}` : '',
        ].join('\n'),
        attachments: [
          { filename: `${nombre}.pdf`, content: pdf, contentType: 'application/pdf' },
          { filename: `${nombre}.xlsx`, content: excel, contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
        ],
      });
      registro = { estado: 'enviado', destinatarios: destinatarios.join(', '), detalle: `${destinatarios.length} destinatario(s), PDF y Excel adjuntos` };
    }
  } catch (error) {
    logger.error(`[reportes] Falló el reporte automático: ${error.message}`);
    registro = { ...registro, estado: 'error', detalle: error.message.slice(0, 300) };
  }

  let envio = null;
  try {
    envio = await prisma.envios_reporte.create({
      data: {
        origen,
        estado: registro.estado,
        destinatarios: registro.destinatarios,
        detalle: registro.detalle,
        periodo_inicio: resumen ? new Date(resumen.periodo.desde) : null,
        periodo_fin: resumen ? new Date(resumen.periodo.hasta) : null,
      },
    });
  } catch (error) {
    logger.error(`[reportes] No se pudo registrar el envío: ${error.message}`);
  }
  await registrarAuditoria(prisma, usuario_id, 'envio_reporte', `${origen}: ${registro.estado} ${registro.destinatarios}`.trim());
  logger.info(`[reportes] Reporte ${origen}: ${registro.estado}`);
  return { ...registro, envio_id: envio?.id || null, resumen };
}

function crearRutasReportesAutomaticos({ prisma, verificarToken, verificarRol, obtenerTransporte }) {
  const express = require('express');
  const { responderError } = require('./manejarError'); // H26 #10
  const router = express.Router();
  const soloGerencia = verificarRol('gerente', 'administrador');

  router.get('/reportes/flota', verificarToken, soloGerencia, async (req, res) => {
    try {
      const formato = String(req.query.formato || 'json').toLowerCase();
      if (!['json', 'pdf', 'excel'].includes(formato)) return res.status(400).json({ error: "formato debe ser 'json', 'pdf' o 'excel'" });
      const desde = req.query.desde ? parsearFecha(req.query.desde) : null;
      const hasta = req.query.hasta ? parsearFecha(req.query.hasta, { finDeDia: true }) : null;
      if ((req.query.desde && !desde) || (req.query.hasta && !hasta)) return res.status(400).json({ error: 'Fechas con formato AAAA-MM-DD' });
      if (desde && hasta && desde > hasta) return res.status(400).json({ error: 'desde no puede ser posterior a hasta' });

      const resumen = await construirResumenFlota(prisma, { desde, hasta, flota_id: req.usuario.flota_id || null });
      await registrarAuditoria(prisma, req.usuario.id, 'exportar_reporte', `reporte de flota ${formato}`);
      if (formato === 'json') return res.json(resumen);
      const nombre = `reporte-flota-${resumen.periodo.hasta}`;
      if (formato === 'pdf') {
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${nombre}.pdf"`);
        return res.send(await generarPdf(resumen));
      }
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${nombre}.xlsx"`);
      return res.send(await generarExcel(resumen));
    } catch (error) {
      responderError(res, error);
    }
  });

  router.get('/reportes/suscripcion', verificarToken, soloGerencia, async (req, res) => {
    try {
      const u = await prisma.usuarios.findUnique({ where: { id: req.usuario.id }, select: { recibir_reportes: true, correo: true } });
      if (!u) return res.status(404).json({ error: 'Usuario no encontrado' });
      res.json({ recibir_reportes: Boolean(u.recibir_reportes), correo: u.correo });
    } catch (error) {
      responderError(res, error);
    }
  });

  router.put('/reportes/suscripcion', verificarToken, soloGerencia, async (req, res) => {
    try {
      if (typeof req.body?.recibir !== 'boolean') return res.status(400).json({ error: "'recibir' debe ser true o false" });
      const u = await prisma.usuarios.update({ where: { id: req.usuario.id }, data: { recibir_reportes: req.body.recibir } });
      await registrarAuditoria(prisma, req.usuario.id, 'suscripcion_reportes', req.body.recibir ? 'activó' : 'desactivó');
      res.json({ recibir_reportes: Boolean(u.recibir_reportes), correo: u.correo });
    } catch (error) {
      responderError(res, error);
    }
  });

  router.get('/reportes/envios', verificarToken, soloGerencia, async (req, res) => {
    try {
      const envios = await prisma.envios_reporte.findMany({ orderBy: { fecha: 'desc' }, take: 30 });
      res.json(envios);
    } catch (error) {
      responderError(res, error);
    }
  });

  router.post('/reportes/enviar-ahora', verificarToken, verificarRol('administrador'), async (req, res) => {
    const resultado = await enviarReporteAutomatico(prisma, { transporte: obtenerTransporte(), origen: 'manual', usuario_id: req.usuario.id });
    const { resumen, ...sinResumen } = resultado;
    res.status(resultado.estado === 'error' ? 500 : 200).json(sinResumen);
  });

  return router;
}

module.exports = {
  construirResumenFlota,
  generarPdf,
  generarExcel,
  destinatariosReporte,
  enviarReporteAutomatico,
  crearRutasReportesAutomaticos,
};
