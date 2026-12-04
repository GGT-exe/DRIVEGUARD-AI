// rutasAuditoria.js
// Historia 23 — consulta del historial de auditoría (solo administrador).
//   GET /auditoria?usuario_id=&accion=&desde=AAAA-MM-DD&hasta=AAAA-MM-DD&pagina=1&limite=50
//   GET /usuarios   (lista para el filtro "usuario" de la vista)
//   POST /auditoria/informe { desde, hasta, responsable_area?, product_owner? }
//        Informe de auditoría a pedido: llena las plantillas de DriveGuard-AI (Word y Excel) con los
//        datos reales del periodo; Gemini redacta solo con esos datos (ver informeAuditoria.js).

const express = require('express');
const { consultarAuditoria, registrarAuditoria, trazaDe } = require('./auditoria');
const { parsearFecha } = require('./validaciones');
const { construirInforme } = require('./informeAuditoria');
const { llenarExcel, llenarWord, marcadoresPendientes } = require('./plantillasAuditoria');

const DIAS_MAXIMOS_INFORME = 366;
const { manejarError } = require('./manejarError');

function crearRutasAuditoria({ prisma, verificarToken, verificarRol }) {
  const router = express.Router();

  router.get('/auditoria', verificarToken, verificarRol('administrador'), async (req, res) => {
    try {
      const resultado = await consultarAuditoria(prisma, req.query);
      if (resultado.error) {
        return res.status(400).json({ error: resultado.error });
      }
      res.json(resultado);
    } catch (error) {
      manejarError(error, 'GET /auditoria');
      res.status(500).json({ error: 'No se pudo consultar el historial de auditoría' });
    }
  });

  router.post('/auditoria/informe', verificarToken, verificarRol('administrador'), async (req, res) => {
    try {
      // El periodo se toma en hora de Colombia (UTC-5): de las 00:00 de «desde» a las 23:59 de «hasta».
      const dia = /^\d{4}-\d{2}-\d{2}$/;
      const desde = dia.test(req.body?.desde || '') ? new Date(`${req.body.desde}T00:00:00-05:00`) : parsearFecha(req.body?.desde);
      const hasta = dia.test(req.body?.hasta || '') ? new Date(`${req.body.hasta}T23:59:59.999-05:00`) : parsearFecha(req.body?.hasta, { finDeDia: true });
      if (!desde || !hasta) return res.status(400).json({ error: 'Elige el periodo: desde y hasta en formato AAAA-MM-DD' });
      if (desde > hasta) return res.status(400).json({ error: 'desde no puede ser posterior a hasta' });
      if ((hasta - desde) / 86400000 > DIAS_MAXIMOS_INFORME) return res.status(400).json({ error: `El periodo puede tener hasta ${DIAS_MAXIMOS_INFORME} días` });
      const texto = (v) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 120) : null);

      // Código consecutivo del año: AUD-AAAA-###.
      const emision = new Date();
      const anio = emision.getFullYear();
      const previos = await prisma.auditoria.count({ where: { accion: 'generar_informe_auditoria', fecha: { gte: new Date(Date.UTC(anio, 0, 1)) } } });
      const codigo = `AUD-${anio}-${String(previos + 1).padStart(3, '0')}`;
      const yo = await prisma.usuarios.findUnique({ where: { id: req.usuario.id }, select: { nombre: true, rol: true } }).catch(() => null);
      const auditor = `${yo?.nombre || req.usuario.correo} (administrador)`;

      const informe = await construirInforme(prisma, {
        desde, hasta, codigo, auditor, emision,
        responsableArea: texto(req.body?.responsable_area), productOwner: texto(req.body?.product_owner),
      });
      const [word, excel] = await Promise.all([llenarWord(informe), llenarExcel(informe)]);
      const pendientes = await marcadoresPendientes(word);

      await registrarAuditoria(prisma, req.usuario.id, 'generar_informe_auditoria', `${codigo}: ${req.body.desde} a ${req.body.hasta}`, {
        entidad: 'informe_auditoria', ...trazaDe(req),
        impacto: { codigo, opinion: informe.opinion, ...informe.resumen, redaccion: informe.redaccion.fuente },
      });

      res.json({
        codigo,
        opinion: informe.opinion,
        resumen: informe.resumen,
        hallazgos: informe.hallazgos.map((h) => ({ id: h.id, titulo: h.titulo, severidad: h.severidad })),
        redaccion: informe.redaccion.fuente,
        aviso: informe.redaccion.aviso || null,
        marcadores_sin_llenar: pendientes,
        archivos: [
          { nombre: `Informe_Auditoria_${codigo}.docx`, tipo: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', base64: word.toString('base64') },
          { nombre: `Auditoria_${codigo}.xlsx`, tipo: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', base64: excel.toString('base64') },
        ],
      });
    } catch (error) {
      manejarError(error, 'POST /auditoria/informe');
      res.status(500).json({ error: 'No se pudo generar el informe de auditoría' });
    }
  });

  router.get('/usuarios', verificarToken, verificarRol('administrador'), async (req, res) => {
    try {
      const usuarios = await prisma.usuarios.findMany({
        select: { id: true, nombre: true, correo: true, rol: true, activo: true, flota_id: true },
        orderBy: { nombre: 'asc' },
      });
      res.json(usuarios);
    } catch (error) {
      manejarError(error, 'GET /usuarios');
      res.status(500).json({ error: 'No se pudo consultar la lista de usuarios' });
    }
  });

  return router;
}

module.exports = { crearRutasAuditoria };
