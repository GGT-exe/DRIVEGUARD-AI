// rutasUmbrales.js
// Cambio de umbrales con auditoría completa, sin alterar el pasado.
//
//   PUT /configuracion/:clave   { valor, motivo }   solo administrador
//   GET /configuracion/historial?clave=&usuario_id=&incluir_denegados=1   solo administrador
//
// Reglas:
//  - El cambio y su registro de auditoría van en la misma transacción.
//  - Si el valor no cambia, no se toca nada ni se audita.
//  - Si no hay permiso, el valor no es válido o falta el motivo, el umbral no cambia y el intento
//    queda registrado como «umbral_intento_denegado».
//  - El nuevo valor solo aplica a lecturas posteriores: cada incidente y notificación guardó en
//    `umbral_aplicado` el umbral con que se evaluó, y el nivel de seguridad, el ranking y el
//    comparativo usan valores fijos (nivelSeguridad.js), así que el histórico no varía.
//  - La aplicación no tiene ninguna ruta que edite o borre registros de auditoría.

const express = require('express');
const { z } = require('zod');
const { registrarAuditoria, trazaDe } = require('./auditoria');
const { normalizarRol } = require('./middlewareRol');
const { POR_DEFECTO: POR_DEFECTO_LECTURA, limpiarCacheUmbrales, validarRangoUmbral } = require('./umbralesLectura');
const { UMBRALES_POR_DEFECTO: POR_DEFECTO_NOTIFICACION } = require('./notificaciones');

// Umbrales conocidos: si la base aún no tiene la fila (p. ej. producción recién creada), el primer
// cambio la crea partiendo del valor por defecto que el sistema ya estaba usando.
const VALOR_POR_DEFECTO = { ...POR_DEFECTO_LECTURA, ...POR_DEFECTO_NOTIFICACION };
const { responderError } = require('./manejarError');

const ACCIONES = ['umbral_modificado', 'cambio_configuracion', 'umbral_intento_denegado'];
const ZONA = 'America/Bogota';

const esquema = z.object({
  valor: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() !== '' ? Number(v.replace(',', '.')) : v),
    z.number({ error: "'valor' es obligatorio y debe ser numérico" }).finite("'valor' debe ser un número finito"),
  ),
  motivo: z.string({ error: 'El motivo es obligatorio' }).trim()
    .min(10, 'El motivo debe tener al menos 10 caracteres').max(500, 'El motivo puede tener hasta 500 caracteres'),
}).passthrough();

// Las tres frenadas deben ir en orden: brusca > medio > alto (más negativo = más grave).
const ORDEN_FRENADA = ['UMBRAL_FRENADA_BRUSCA', 'UMBRAL_FRENADA_MEDIO', 'UMBRAL_FRENADA_ALTO'];

function fechaColombia(valor) {
  const d = valor ? new Date(valor) : null;
  if (!d || Number.isNaN(d.getTime())) return null;
  return d.toLocaleString('es-CO', { timeZone: ZONA, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function crearRutasUmbrales({ prisma, verificarToken }) {
  const router = express.Router();

  async function cuentaDe(usuario) {
    const u = usuario?.id
      ? await prisma.usuarios.findUnique({ where: { id: usuario.id }, select: { id: true, nombre: true, correo: true, rol: true } }).catch(() => null)
      : null;
    return { id: usuario?.id || null, nombre: u?.nombre || null, correo: u?.correo || usuario?.correo || null, rol: normalizarRol(u?.rol || usuario?.rol) || null };
  }

  router.put('/configuracion/:clave', verificarToken, async (req, res) => {
    const { clave } = req.params;
    try {
      const traza = trazaDe(req);
      const cuenta = await cuentaDe(req.usuario);
      const denegar = async (status, error, extra = {}) => {
        await registrarAuditoria(prisma, req.usuario.id, 'umbral_intento_denegado', `${clave}: ${error}`, {
          entidad: 'umbral', ...traza,
          motivo: typeof req.body?.motivo === 'string' ? req.body.motivo.trim().slice(0, 500) || null : null,
          despues: { clave, valor_intentado: req.body?.valor ?? null },
          impacto: { cuenta, razon: error, codigo_http: status },
        });
        return res.status(status).json({ error, ...extra });
      };

      if (cuenta.rol !== 'administrador') return denegar(403, 'No tienes permisos para esta acción');
      const guardado = await prisma.configuraciones_umbral.findUnique({ where: { clave } });
      if (!guardado && !(clave in VALOR_POR_DEFECTO)) return denegar(404, `No existe un umbral con la clave '${clave}'`);
      const anterior = guardado || { id: null, clave, valor: VALOR_POR_DEFECTO[clave], por_defecto: true };

      const datos = esquema.safeParse(req.body || {});
      if (!datos.success) return denegar(400, datos.error.issues[0].message, { valor_actual: anterior.valor });
      const { valor, motivo } = datos.data;

      // US-22 — fuera de rango se rechaza y se conserva el valor anterior.
      const fueraDeRango = validarRangoUmbral(clave, valor);
      if (fueraDeRango) return denegar(400, fueraDeRango, { valor_actual: anterior.valor });
      if (ORDEN_FRENADA.includes(clave)) {
        const actuales = {
          ...Object.fromEntries(ORDEN_FRENADA.map((k) => [k, VALOR_POR_DEFECTO[k]])),
          ...Object.fromEntries((await prisma.configuraciones_umbral.findMany({ where: { clave: { in: ORDEN_FRENADA } } }))
            .map((f) => [f.clave, f.valor])),
        };
        const v = { ...actuales, [clave]: valor };
        const [b, m, a] = ORDEN_FRENADA.map((k) => v[k]);
        if ((Number.isFinite(b) && Number.isFinite(m) && m >= b) || (Number.isFinite(m) && Number.isFinite(a) && a >= m)) {
          return denegar(400, 'Las frenadas deben ir en orden: brusca > riesgo medio > riesgo alto (más negativo = más grave)', { valor_actual: anterior.valor });
        }
      }

      if (valor === anterior.valor) return res.json({ ...anterior, sin_cambios: true });

      const ahora = new Date();
      const { actualizado, auditoria } = await prisma.$transaction(async (tx) => {
        const actualizado = guardado
          ? await tx.configuraciones_umbral.update({ where: { clave }, data: { valor, actualizado_por: req.usuario.id } })
          : await tx.configuraciones_umbral.create({ data: { clave, valor, actualizado_por: req.usuario.id } });
        const auditoria = await registrarAuditoria(tx, req.usuario.id, 'umbral_modificado', `${clave}: ${anterior.valor} -> ${valor}`, {
          entidad: 'umbral', entidad_id: guardado?.id || actualizado.id, ...traza, motivo,
          antes: { clave, valor: anterior.valor, ...(guardado ? {} : { origen: 'valor por defecto (no estaba guardado)' }) },
          despues: { clave, valor },
          impacto: { cuenta, fecha_utc: ahora.toISOString(), aplica_a: 'Solo lecturas nuevas; el historial no se modifica' },
        }, { estricto: true });
        return { actualizado, auditoria };
      });

      limpiarCacheUmbrales(); // /lecturas usa el valor nuevo de inmediato (solo para lo que llegue después)
      res.json({ ...actualizado, auditoria_id: auditoria?.id || null });
    } catch (error) {
      responderError(res, error);
    }
  });

  router.get('/configuracion/historial', verificarToken, async (req, res) => {
    try {
      if (normalizarRol(req.usuario?.rol) !== 'administrador') return res.status(403).json({ error: 'No tienes permisos para esta acción' });
      const { clave, usuario_id } = req.query;
      const acciones = req.query.incluir_denegados === '1' ? ACCIONES : ACCIONES.filter((a) => a !== 'umbral_intento_denegado');
      const filas = await prisma.auditoria.findMany({
        where: { accion: { in: acciones }, ...(usuario_id ? { usuario_id: String(usuario_id) } : {}) },
        orderBy: { fecha: 'desc' },
        take: 500,
      });
      const ids = [...new Set(filas.map((f) => f.usuario_id).filter(Boolean))];
      const usuarios = ids.length
        ? await prisma.usuarios.findMany({ where: { id: { in: ids } }, select: { id: true, nombre: true, correo: true, rol: true } })
        : [];
      const porId = new Map(usuarios.map((u) => [u.id, u]));

      const resultados = filas.map((f) => {
        const u = porId.get(f.usuario_id);
        let fila = {
          clave: f.antes?.clave || f.despues?.clave || null,
          anterior: f.antes?.valor ?? null,
          nuevo: f.despues?.valor ?? f.despues?.valor_intentado ?? null,
          motivo: f.motivo || null,
        };
        if (f.accion === 'cambio_configuracion') {
          // Registro anterior a esta regla: «CLAVE: a -> b», sin motivo.
          const m = /^(\w+):\s*(.+?)\s*->\s*(.+)$/.exec(f.detalle || '');
          fila = { clave: m?.[1] || null, anterior: m ? Number(m[2]) : null, nuevo: m ? Number(m[3]) : null, motivo: null };
        }
        if (f.accion === 'umbral_intento_denegado' && !fila.clave) fila.clave = String(f.detalle || '').split(':')[0] || null;
        return {
          id: f.id,
          accion: f.accion,
          fecha: f.fecha,
          fecha_colombia: fechaColombia(f.fecha),
          cuenta: {
            id: f.usuario_id || null,
            nombre: u?.nombre || f.impacto?.cuenta?.nombre || null,
            correo: u?.correo || f.impacto?.cuenta?.correo || null,
            rol: f.rol || u?.rol || f.impacto?.cuenta?.rol || null,
          },
          ...fila,
          motivo_registrado: f.accion !== 'cambio_configuracion',
          razon: f.impacto?.razon || null,
          ip: f.ip || null,
        };
      }).filter((r) => !clave || r.clave === clave);
      res.json({ zona_horaria: ZONA, resultados });
    } catch (error) {
      responderError(res, error);
    }
  });

  return router;
}

module.exports = { crearRutasUmbrales, fechaColombia };
