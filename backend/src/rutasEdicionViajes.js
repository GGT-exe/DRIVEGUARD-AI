// rutasEdicionViajes.js
// Edición y eliminación de viajes (tabla `recorridos`) con auditoría completa:
// quién, con qué rol, desde qué IP, cuándo, por qué, qué cambió (antes / después) y el impacto
// (lecturas, incidentes, imágenes, puntos GPS y nivel de seguridad antes / después).
//
//   GET    /recorridos/:id/detalle              datos del viaje para editarlo (admin, gerente, supervisor)
//   GET    /recorridos/:id/impacto              qué se oculta o se borra si se elimina (admin)
//   PATCH  /recorridos/:id                      editar conductor, vehículo, fechas y notas + motivo (admin, gerente)
//   DELETE /recorridos/:id                      borrado lógico + motivo (solo admin)
//   POST   /recorridos/:id/restaurar            deshace el borrado lógico + motivo (admin)
//   DELETE /recorridos/:id/definitivo           borra de verdad un viaje ya eliminado + motivo + código (admin)
//   GET    /recorridos/eliminados               viajes eliminados (admin)
//   GET    /recorridos/opciones-edicion         conductores y vehículos que se pueden asignar (admin, gerente)
//   GET    /recorridos/:id/historial-auditoria  línea de tiempo de cambios (solo admin)
//   GET    /recorridos/:id/historial-auditoria/exportar?formato=xlsx|pdf
//
// Las estadísticas (nivel de seguridad, excesos, frenadas, incidentes) no se editan a mano: se
// calculan siempre con calcularEstadoRecorrido a partir de lecturas e incidentes.
// Un usuario con flota asignada solo ve y cambia los viajes de su flota (el administrador, todas).

const express = require('express');
const { z } = require('zod');
const { esUuid } = require('./validaciones');
const { registrarAuditoria, trazaDe } = require('./auditoria');
const { calcularEstadoRecorrido } = require('./nivelSeguridad');
const { responderError } = require('./manejarError');

const ENTIDAD = 'recorrido';
// Acciones sobre viajes que se registraban antes de este módulo (detalle = id del viaje).
const ACCIONES_ANTERIORES = ['iniciar_viaje', 'finalizar_viaje', 'ocultar_viaje', 'mostrar_viaje'];

const ETIQUETA_ACCION = {
  iniciar_viaje: 'Viaje iniciado',
  finalizar_viaje: 'Viaje finalizado',
  ocultar_viaje: 'Ocultado por el conductor',
  mostrar_viaje: 'Mostrado de nuevo por el conductor',
  viaje_editado: 'Viaje editado',
  viaje_eliminado: 'Viaje eliminado',
  viaje_restaurado: 'Viaje restaurado',
  viaje_eliminado_definitivo: 'Viaje borrado definitivamente',
};

const ETIQUETA_CAMPO = {
  conductor_id: 'Conductor', vehiculo_id: 'Vehículo', fecha_inicio: 'Inicio', fecha_fin: 'Fin', notas: 'Notas',
  eliminado_en: 'Eliminado el', motivo_eliminacion: 'Motivo de eliminación',
};

/** Código corto y legible del viaje: VJ- + los 8 primeros caracteres del id. */
const codigoViaje = (id) => `VJ-${String(id || '').slice(0, 8).toUpperCase()}`;

const uuidZ = (campo) => z.string({ error: `${campo} debe ser un UUID` }).refine(esUuid, `${campo} no es un UUID válido`);
const motivoZ = z.string({ error: 'El motivo es obligatorio' }).trim()
  .min(10, 'El motivo debe tener al menos 10 caracteres').max(500, 'El motivo puede tener hasta 500 caracteres');
const fechaZ = (campo) => z.coerce.date({ error: `${campo} no es una fecha válida` })
  .refine((d) => !Number.isNaN(d.getTime()), `${campo} no es una fecha válida`);

const esquemaEdicion = z.object({
  motivo: motivoZ,
  conductor_id: uuidZ('conductor_id').nullable().optional(),
  vehiculo_id: uuidZ('vehiculo_id').nullable().optional(),
  fecha_inicio: fechaZ('fecha_inicio').optional(),
  fecha_fin: fechaZ('fecha_fin').nullable().optional(),
  notas: z.string().trim().max(1000, 'Las notas pueden tener hasta 1000 caracteres').nullable().optional(),
}).strict();

const esquemaMotivo = z.object({ motivo: motivoZ }).passthrough();
const esquemaDefinitivo = z.object({ motivo: motivoZ, confirmacion: z.string({ error: 'Falta la confirmación' }) }).passthrough();

function errorDeZod(resultado) {
  const issue = resultado.error.issues[0];
  if (issue.code === 'unrecognized_keys') return `Campos no editables: ${issue.keys.join(', ')}`;
  return issue.message;
}

// Para comparar y guardar en JSON: fechas en ISO, vacíos como null.
function normalizar(valor) {
  if (valor === undefined || valor === '') return null;
  if (valor instanceof Date) return valor.toISOString();
  return valor;
}

/** Lecturas, incidentes, imágenes y puntos GPS del viaje, con su nivel de seguridad calculado. */
async function impactoDe(prisma, id) {
  const [lecturas, incidentes, imagenes, estado] = await Promise.all([
    prisma.lecturas_sensor.count({ where: { recorrido_id: id } }),
    prisma.incidentes.count({ where: { recorrido_id: id } }),
    prisma.incidentes.count({ where: { recorrido_id: id, imagen_url: { not: null } } }),
    calcularEstadoRecorrido(prisma, id),
  ]);
  let puntos_gps = null; // PostGIS: solo con la base real
  try {
    if (typeof prisma.$queryRaw === 'function') {
      const filas = await prisma.$queryRaw`
        SELECT COUNT(*)::int AS n FROM lecturas_sensor WHERE recorrido_id = ${id}::uuid AND ubicacion IS NOT NULL`;
      puntos_gps = Number(filas?.[0]?.n ?? 0);
    }
  } catch {
    puntos_gps = null;
  }
  return { lecturas, incidentes, imagenes, puntos_gps, nivel_seguridad: estado.nivel_seguridad };
}

/**
 * Cuenta que hace el cambio (id, nombre, correo y rol), copiada dentro del registro de auditoría:
 * así el registro dice quién fue aunque después cambien o se borren los datos del usuario.
 */
async function cuentaDe(prisma, usuario) {
  const u = usuario?.id
    ? await prisma.usuarios.findUnique({ where: { id: usuario.id }, select: { id: true, nombre: true, correo: true, rol: true } }).catch(() => null)
    : null;
  return { id: usuario?.id || null, nombre: u?.nombre || null, correo: u?.correo || usuario?.correo || null, rol: u?.rol || usuario?.rol || null };
}

function crearRutasEdicionViajes({ prisma, verificarToken, verificarRol, flotaDelUsuario }) {
  const router = express.Router();
  const gestores = verificarRol('administrador', 'gerente');
  const lectores = verificarRol('administrador', 'gerente', 'supervisor');
  const soloAdmin = verificarRol('administrador');

  // El viaje (eliminado o no) si existe y el usuario puede verlo por su flota.
  async function viajeVisible(req, res) {
    const { id } = req.params;
    if (!esUuid(id)) { res.status(400).json({ error: 'id no es un UUID válido' }); return null; }
    const viaje = await prisma.recorridos.findUnique({ where: { id } });
    if (!viaje) { res.status(404).json({ error: 'No existe un viaje con ese id' }); return null; }
    const flota = flotaDelUsuario(req.usuario);
    if (flota) {
      const conductor = viaje.conductor_id
        ? await prisma.conductores.findUnique({ where: { id: viaje.conductor_id }, select: { flota_id: true } })
        : null;
      if (conductor?.flota_id !== flota) { res.status(403).json({ error: 'Ese viaje no es de tu flota' }); return null; }
    }
    return viaje;
  }

  async function nombres(viaje) {
    const [conductor, vehiculo] = await Promise.all([
      viaje.conductor_id ? prisma.conductores.findUnique({ where: { id: viaje.conductor_id }, select: { id: true, nombre: true } }) : null,
      viaje.vehiculo_id ? prisma.vehiculos.findUnique({ where: { id: viaje.vehiculo_id }, select: { id: true, placa: true } }) : null,
    ]);
    return { conductor: conductor?.nombre || null, vehiculo: vehiculo?.placa || null };
  }

  const resumenViaje = async (v) => ({
    id: v.id,
    codigo: codigoViaje(v.id),
    conductor_id: v.conductor_id || null,
    vehiculo_id: v.vehiculo_id || null,
    fecha_inicio: v.fecha_inicio || null,
    fecha_fin: v.fecha_fin || null,
    en_curso: !v.fecha_fin,
    notas: v.notas || null,
    eliminado: Boolean(v.eliminado_en),
    eliminado_en: v.eliminado_en || null,
    motivo_eliminacion: v.motivo_eliminacion || null,
    ...(await nombres(v)),
  });

  // Conductores y vehículos que se pueden asignar al editar (de la flota del usuario, o todos).
  router.get('/recorridos/opciones-edicion', verificarToken, gestores, async (req, res) => {
    try {
      const flota = flotaDelUsuario(req.usuario);
      const [conductores, vehiculos] = await Promise.all([
        prisma.conductores.findMany({ where: flota ? { flota_id: flota } : undefined, select: { id: true, nombre: true }, orderBy: { nombre: 'asc' } }),
        prisma.vehiculos.findMany({ where: flota ? { flota_id: flota } : undefined, select: { id: true, placa: true }, orderBy: { placa: 'asc' } }),
      ]);
      res.json({ conductores, vehiculos });
    } catch (error) {
      responderError(res, error);
    }
  });

  router.get('/recorridos/eliminados', verificarToken, soloAdmin, async (req, res) => {
    try {
      const viajes = await prisma.recorridos.findMany({ where: { eliminado_en: { not: null } }, orderBy: { eliminado_en: 'desc' }, take: 100 });
      res.json(await Promise.all(viajes.map(resumenViaje)));
    } catch (error) {
      responderError(res, error);
    }
  });

  router.get('/recorridos/:id/detalle', verificarToken, lectores, async (req, res) => {
    try {
      const viaje = await viajeVisible(req, res);
      if (!viaje) return;
      const estado = await calcularEstadoRecorrido(prisma, viaje.id);
      res.json({ ...(await resumenViaje(viaje)), estadisticas: estado });
    } catch (error) {
      responderError(res, error);
    }
  });

  router.get('/recorridos/:id/impacto', verificarToken, soloAdmin, async (req, res) => {
    try {
      const viaje = await viajeVisible(req, res);
      if (!viaje) return;
      res.json({ codigo: codigoViaje(viaje.id), ...(await impactoDe(prisma, viaje.id)) });
    } catch (error) {
      responderError(res, error);
    }
  });

  // ---- Editar ----
  router.patch('/recorridos/:id', verificarToken, gestores, async (req, res) => {
    try {
      const viaje = await viajeVisible(req, res);
      if (!viaje) return;
      if (viaje.eliminado_en) return res.status(409).json({ error: 'El viaje está eliminado: restáuralo antes de editarlo' });

      const datos = esquemaEdicion.safeParse(req.body || {});
      if (!datos.success) return res.status(400).json({ error: errorDeZod(datos) });
      const { motivo, ...cambios } = datos.data;

      // Solo los campos que de verdad cambian.
      const antes = {};
      const despues = {};
      for (const [campo, valor] of Object.entries(cambios)) {
        const actual = normalizar(viaje[campo]);
        const nuevo = normalizar(valor);
        if (actual !== nuevo) { antes[campo] = actual; despues[campo] = nuevo; }
      }
      if (Object.keys(despues).length === 0) return res.status(400).json({ error: 'No hay cambios para guardar' });

      const inicio = 'fecha_inicio' in despues ? new Date(despues.fecha_inicio) : viaje.fecha_inicio;
      const fin = 'fecha_fin' in despues ? (despues.fecha_fin ? new Date(despues.fecha_fin) : null) : viaje.fecha_fin;
      if (inicio && fin && fin < inicio) return res.status(400).json({ error: 'fecha_fin no puede ser anterior a fecha_inicio' });

      const flota = flotaDelUsuario(req.usuario);
      if (despues.conductor_id) {
        const c = await prisma.conductores.findUnique({ where: { id: despues.conductor_id }, select: { id: true, flota_id: true } });
        if (!c) return res.status(400).json({ error: 'El conductor no existe' });
        if (flota && c.flota_id !== flota) return res.status(400).json({ error: 'El conductor no es de tu flota' });
      }
      if (despues.vehiculo_id) {
        const v = await prisma.vehiculos.findUnique({ where: { id: despues.vehiculo_id }, select: { id: true, flota_id: true } });
        if (!v) return res.status(400).json({ error: 'El vehículo no existe' });
        if (flota && v.flota_id && v.flota_id !== flota) return res.status(400).json({ error: 'El vehículo no es de tu flota' });
      }

      const nivelAntes = (await calcularEstadoRecorrido(prisma, viaje.id)).nivel_seguridad;
      const data = {};
      for (const [campo, valor] of Object.entries(despues)) {
        data[campo] = campo.startsWith('fecha_') && valor ? new Date(valor) : valor;
      }
      const actualizado = await prisma.$transaction(async (tx) => {
        const r = await tx.recorridos.update({ where: { id: viaje.id }, data });
        const impacto = await impactoDe(tx, viaje.id);
        await registrarAuditoria(tx, req.usuario.id, 'viaje_editado', `${codigoViaje(viaje.id)}: ${Object.keys(despues).join(', ')}`, {
          entidad: ENTIDAD, entidad_id: viaje.id, ...trazaDe(req), motivo, antes, despues,
          impacto: { cuenta: await cuentaDe(tx, req.usuario), ...impacto, nivel_seguridad_antes: nivelAntes, nivel_seguridad_despues: impacto.nivel_seguridad },
        }, { estricto: true });
        return r;
      });
      res.json({ ...(await resumenViaje(actualizado)), cambios: { antes, despues } });
    } catch (error) {
      responderError(res, error);
    }
  });

  // ---- Eliminar (borrado lógico) ----
  // Eliminar es solo del administrador: el gerente, el supervisor y el conductor reciben 403.
  router.delete('/recorridos/:id', verificarToken, soloAdmin, async (req, res) => {
    try {
      const viaje = await viajeVisible(req, res);
      if (!viaje) return;
      if (viaje.eliminado_en) return res.status(404).json({ error: 'El viaje ya está eliminado' });
      if (!viaje.fecha_fin) return res.status(409).json({ error: 'El viaje está en curso: el conductor debe finalizarlo antes de eliminarlo' });
      const datos = esquemaMotivo.safeParse(req.body || {});
      if (!datos.success) return res.status(400).json({ error: errorDeZod(datos) });

      const impacto = await impactoDe(prisma, viaje.id);
      const ahora = new Date();
      await prisma.$transaction(async (tx) => {
        await tx.recorridos.update({
          where: { id: viaje.id },
          data: { eliminado_en: ahora, eliminado_por: req.usuario.id, motivo_eliminacion: datos.data.motivo },
        });
        await registrarAuditoria(tx, req.usuario.id, 'viaje_eliminado', codigoViaje(viaje.id), {
          entidad: ENTIDAD, entidad_id: viaje.id, ...trazaDe(req), motivo: datos.data.motivo,
          antes: { eliminado_en: null },
          despues: { eliminado_en: ahora.toISOString() },
          // Nada se borra: lecturas, incidentes e imágenes quedan ocultos junto con el viaje.
          impacto: { cuenta: await cuentaDe(tx, req.usuario), ...impacto, ocultos: true, nivel_seguridad_antes: impacto.nivel_seguridad, nivel_seguridad_despues: null },
        }, { estricto: true });
      });
      res.json({ id: viaje.id, codigo: codigoViaje(viaje.id), eliminado: true, impacto });
    } catch (error) {
      responderError(res, error);
    }
  });

  // ---- Restaurar ----
  router.post('/recorridos/:id/restaurar', verificarToken, soloAdmin, async (req, res) => {
    try {
      const viaje = await viajeVisible(req, res);
      if (!viaje) return;
      if (!viaje.eliminado_en) return res.status(404).json({ error: 'El viaje no está eliminado' });
      const datos = esquemaMotivo.safeParse(req.body || {});
      if (!datos.success) return res.status(400).json({ error: errorDeZod(datos) });

      const impacto = await impactoDe(prisma, viaje.id);
      await prisma.$transaction(async (tx) => {
        await tx.recorridos.update({ where: { id: viaje.id }, data: { eliminado_en: null, eliminado_por: null, motivo_eliminacion: null } });
        await registrarAuditoria(tx, req.usuario.id, 'viaje_restaurado', codigoViaje(viaje.id), {
          entidad: ENTIDAD, entidad_id: viaje.id, ...trazaDe(req), motivo: datos.data.motivo,
          antes: { eliminado_en: normalizar(viaje.eliminado_en), motivo_eliminacion: viaje.motivo_eliminacion || null },
          despues: { eliminado_en: null, motivo_eliminacion: null },
          impacto: { cuenta: await cuentaDe(tx, req.usuario), ...impacto, nivel_seguridad_antes: null, nivel_seguridad_despues: impacto.nivel_seguridad },
        }, { estricto: true });
      });
      res.json({ id: viaje.id, codigo: codigoViaje(viaje.id), eliminado: false });
    } catch (error) {
      responderError(res, error);
    }
  });

  // ---- Borrado definitivo (solo de un viaje ya eliminado, con el código como confirmación) ----
  router.delete('/recorridos/:id/definitivo', verificarToken, soloAdmin, async (req, res) => {
    try {
      const viaje = await viajeVisible(req, res);
      if (!viaje) return;
      if (!viaje.eliminado_en) return res.status(409).json({ error: 'Primero elimina el viaje (borrado lógico); el borrado definitivo es un segundo paso' });
      const datos = esquemaDefinitivo.safeParse(req.body || {});
      if (!datos.success) return res.status(400).json({ error: errorDeZod(datos) });
      if (String(datos.data.confirmacion).trim().toUpperCase() !== codigoViaje(viaje.id)) {
        return res.status(400).json({ error: `Para confirmar escribe el código del viaje: ${codigoViaje(viaje.id)}` });
      }

      const impacto = await impactoDe(prisma, viaje.id);
      const incidentes = await prisma.incidentes.findMany({ where: { recorrido_id: viaje.id }, select: { id: true, tipo: true, imagen_url: true } });
      const ids = incidentes.map((i) => i.id);
      // En la auditoría va la referencia de cada imagen borrada, no la imagen.
      const imagenesEliminadas = incidentes.filter((i) => i.imagen_url).map((i) => ({ incidente_id: i.id, tipo: i.tipo }));

      await prisma.$transaction(async (tx) => {
        const alertas = ids.length ? await tx.alertas_enviadas.deleteMany({ where: { incidente_id: { in: ids } } }) : { count: 0 };
        const inc = await tx.incidentes.deleteMany({ where: { recorrido_id: viaje.id } });
        const lec = await tx.lecturas_sensor.deleteMany({ where: { recorrido_id: viaje.id } });
        await tx.recorridos.delete({ where: { id: viaje.id } });
        await registrarAuditoria(tx, req.usuario.id, 'viaje_eliminado_definitivo', codigoViaje(viaje.id), {
          entidad: ENTIDAD, entidad_id: viaje.id, ...trazaDe(req), motivo: datos.data.motivo,
          antes: {
            conductor_id: viaje.conductor_id || null, vehiculo_id: viaje.vehiculo_id || null,
            fecha_inicio: normalizar(viaje.fecha_inicio), fecha_fin: normalizar(viaje.fecha_fin),
            eliminado_en: normalizar(viaje.eliminado_en), motivo_eliminacion: viaje.motivo_eliminacion || null,
          },
          despues: null,
          impacto: {
            cuenta: await cuentaDe(tx, req.usuario),
            ...impacto, alertas_borradas: alertas.count, incidentes_borrados: inc.count, lecturas_borradas: lec.count,
            imagenes_eliminadas: imagenesEliminadas, nivel_seguridad_antes: impacto.nivel_seguridad, nivel_seguridad_despues: null,
          },
        }, { estricto: true });
      });
      res.json({ id: viaje.id, codigo: codigoViaje(viaje.id), borrado: true, impacto: { ...impacto, imagenes_eliminadas: imagenesEliminadas.length } });
    } catch (error) {
      responderError(res, error);
    }
  });

  // ---- Historial de cambios ----
  async function historialDe(id) {
    const [nuevos, anteriores] = await Promise.all([
      prisma.auditoria.findMany({ where: { entidad: ENTIDAD, entidad_id: id }, orderBy: { fecha: 'asc' } }),
      prisma.auditoria.findMany({ where: { accion: { in: ACCIONES_ANTERIORES }, detalle: id, entidad: null }, orderBy: { fecha: 'asc' } }),
    ]);
    const filas = [...nuevos, ...anteriores].sort((a, b) => new Date(a.fecha) - new Date(b.fecha));
    const idsUsuarios = [...new Set(filas.map((f) => f.usuario_id).filter(Boolean))];
    const usuarios = idsUsuarios.length
      ? await prisma.usuarios.findMany({ where: { id: { in: idsUsuarios } }, select: { id: true, nombre: true, correo: true, rol: true } })
      : [];
    const porId = new Map(usuarios.map((u) => [u.id, u]));
    return filas.map((f) => {
      const u = porId.get(f.usuario_id);
      return {
        id: f.id,
        fecha: f.fecha,
        accion: f.accion,
        etiqueta: ETIQUETA_ACCION[f.accion] || f.accion,
        // La cuenta copiada en el registro manda; si no existe (registros anteriores), se busca el usuario.
        responsable: f.impacto?.cuenta?.nombre || f.impacto?.cuenta?.correo
          ? { nombre: f.impacto.cuenta.nombre, correo: f.impacto.cuenta.correo }
          : u ? { nombre: u.nombre, correo: u.correo } : null,
        rol: f.rol || f.impacto?.cuenta?.rol || u?.rol || null,
        ip: f.ip || null,
        motivo: f.motivo || null,
        antes: f.antes ?? null,
        despues: f.despues ?? null,
        impacto: f.impacto ?? null,
      };
    });
  }

  // Si el viaje ya se borró definitivamente, el administrador todavía puede ver su historial.
  async function viajeParaHistorial(req, res) {
    const { id } = req.params;
    if (!esUuid(id)) { res.status(400).json({ error: 'id no es un UUID válido' }); return null; }
    const existe = await prisma.recorridos.findUnique({ where: { id }, select: { id: true } });
    if (!existe) {
      const rol = String(req.usuario?.rol || '').toLowerCase();
      const hayRastro = await prisma.auditoria.count({ where: { entidad: ENTIDAD, entidad_id: id } });
      if ((rol === 'administrador' || rol === 'admin') && hayRastro) return { id, borrado: true };
      res.status(404).json({ error: 'No existe un viaje con ese id' });
      return null;
    }
    return viajeVisible(req, res);
  }

  // El historial de cambios de un viaje es solo del administrador.
  router.get('/recorridos/:id/historial-auditoria', verificarToken, soloAdmin, async (req, res) => {
    try {
      const viaje = await viajeParaHistorial(req, res);
      if (!viaje) return;
      res.json({ id: viaje.id, codigo: codigoViaje(viaje.id), borrado: Boolean(viaje.borrado), eventos: await historialDe(viaje.id) });
    } catch (error) {
      responderError(res, error);
    }
  });

  router.get('/recorridos/:id/historial-auditoria/exportar', verificarToken, soloAdmin, async (req, res) => {
    try {
      const formato = String(req.query.formato || '').toLowerCase();
      if (!['xlsx', 'pdf'].includes(formato)) return res.status(400).json({ error: 'formato debe ser xlsx o pdf' });
      const viaje = await viajeParaHistorial(req, res);
      if (!viaje) return;
      const eventos = await historialDe(viaje.id);
      const codigo = codigoViaje(viaje.id);
      const filas = eventos.map((e) => filaExportable(codigo, e));
      await registrarAuditoria(prisma, req.usuario.id, 'exportar_historial_viaje', `${codigo} (${formato})`, {
        entidad: ENTIDAD, entidad_id: viaje.id, ...trazaDe(req),
      });
      const nombre = `historial-${codigo}.${formato}`;
      res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
      if (formato === 'xlsx') {
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        return res.send(await historialExcel(codigo, filas));
      }
      res.setHeader('Content-Type', 'application/pdf');
      res.send(await historialPdf(codigo, filas));
    } catch (error) {
      responderError(res, error);
    }
  });

  return router;
}

// ---- Exportación (formato de la plantilla de auditoría de DriveGuard-AI) ----
const fechaCorta = (v) => {
  if (!v) return '—';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return String(v);
  return d.toLocaleString('es-CO', { timeZone: 'America/Bogota', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};

function textoCambios(obj) {
  if (!obj || typeof obj !== 'object') return '—';
  const partes = Object.entries(obj).map(([k, v]) => {
    const valor = v === null || v === undefined ? 'vacío' : /^\d{4}-\d{2}-\d{2}T/.test(String(v)) ? fechaCorta(v) : String(v);
    return `${ETIQUETA_CAMPO[k] || k}: ${valor}`;
  });
  return partes.length ? partes.join('; ') : '—';
}

function textoImpacto(i) {
  if (!i || typeof i !== 'object') return '—';
  const p = [];
  if (i.lecturas !== undefined) p.push(`${i.lecturas} lecturas`);
  if (i.incidentes !== undefined) p.push(`${i.incidentes} incidentes`);
  if (i.imagenes !== undefined) p.push(`${i.imagenes} imágenes`);
  if (i.puntos_gps !== undefined && i.puntos_gps !== null) p.push(`${i.puntos_gps} puntos GPS`);
  if ('nivel_seguridad_antes' in i || 'nivel_seguridad_despues' in i) {
    p.push(`nivel ${i.nivel_seguridad_antes ?? '—'} → ${i.nivel_seguridad_despues ?? '—'}`);
  }
  if (Array.isArray(i.imagenes_eliminadas) && i.imagenes_eliminadas.length) p.push(`${i.imagenes_eliminadas.length} imágenes eliminadas`);
  return p.length ? p.join(' · ') : '—';
}

function filaExportable(codigo, e) {
  return {
    codigo,
    fecha: fechaCorta(e.fecha),
    cambio: e.etiqueta,
    motivo: e.motivo || '—',
    responsable: e.responsable ? `${e.responsable.nombre} (${e.rol || 'sin rol'})` : 'Sistema',
    antes: textoCambios(e.antes),
    despues: textoCambios(e.despues),
    impacto: textoImpacto(e.impacto),
  };
}

const COLUMNAS = [
  { t: 'Código del viaje', k: 'codigo', ancho: 14, w: 58 },
  { t: 'Fecha', k: 'fecha', ancho: 18, w: 62 },
  { t: 'Cambio', k: 'cambio', ancho: 26, w: 70 },
  { t: 'Motivo', k: 'motivo', ancho: 40, w: 90 },
  { t: 'Responsable', k: 'responsable', ancho: 28, w: 75 },
  { t: 'Antes', k: 'antes', ancho: 40, w: 80 },
  { t: 'Después', k: 'despues', ancho: 40, w: 80 },
  { t: 'Impacto', k: 'impacto', ancho: 40, w: 100 },
];

async function historialExcel(codigo, filas) {
  const ExcelJS = require('exceljs');
  const libro = new ExcelJS.Workbook();
  libro.creator = 'DriveGuard-AI';
  const hoja = libro.addWorksheet('Historial de cambios');
  hoja.getCell('A1').value = 'Anticípate al riesgo.';
  hoja.getCell('A1').font = { italic: true, color: { argb: 'FF8B94A3' }, size: 9 };
  hoja.getCell('A2').value = `Historial de cambios del viaje ${codigo}`;
  hoja.getCell('A2').font = { bold: true, size: 15, color: { argb: 'FF12151A' } };
  hoja.getCell('A3').value = `DriveGuard-AI · generado el ${fechaCorta(new Date())} (hora de Colombia)`;
  hoja.getCell('A3').font = { size: 9, color: { argb: 'FF8B94A3' } };
  const cabecera = hoja.getRow(5);
  COLUMNAS.forEach((c, i) => {
    hoja.getColumn(i + 1).width = c.ancho;
    const celda = cabecera.getCell(i + 1);
    celda.value = c.t;
    celda.font = { bold: true, color: { argb: 'FF12151A' } };
    celda.border = { bottom: { style: 'medium', color: { argb: 'FF3DD68C' } } };
  });
  filas.forEach((f, n) => {
    const fila = hoja.getRow(6 + n);
    COLUMNAS.forEach((c, i) => { fila.getCell(i + 1).value = f[c.k]; });
    fila.alignment = { vertical: 'top', wrapText: true };
  });
  if (!filas.length) hoja.getCell('A6').value = 'El viaje no tiene cambios registrados.';
  return Buffer.from(await libro.xlsx.writeBuffer());
}

function historialPdf(codigo, filas) {
  const PDFDocument = require('pdfkit');
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 36 });
    const partes = [];
    doc.on('data', (p) => partes.push(p));
    doc.on('end', () => resolve(Buffer.concat(partes)));
    doc.on('error', reject);

    doc.fontSize(9).font('Helvetica-Oblique').fillColor('#8b94a3').text('Anticípate al riesgo.');
    doc.fontSize(16).font('Helvetica-Bold').fillColor('#12151a').text(`Historial de cambios del viaje ${codigo}`);
    doc.fontSize(9).font('Helvetica').fillColor('#8b94a3').text(`DriveGuard-AI · generado el ${fechaCorta(new Date())} (hora de Colombia)`);
    doc.moveDown(0.8);

    const x0 = 36;
    const total = COLUMNAS.reduce((s, c) => s + c.w, 0);
    const escala = (doc.page.width - 72) / total;
    const anchos = COLUMNAS.map((c) => c.w * escala);
    const encabezado = () => {
      let x = x0;
      const y = doc.y;
      doc.fontSize(8).font('Helvetica-Bold').fillColor('#12151a');
      COLUMNAS.forEach((c, i) => { doc.text(c.t, x + 2, y, { width: anchos[i] - 4 }); x += anchos[i]; });
      doc.moveTo(x0, y + 12).lineTo(x0 + total * escala, y + 12).lineWidth(1.5).strokeColor('#3dd68c').stroke();
      doc.y = y + 16;
    };
    encabezado();
    if (!filas.length) doc.fontSize(9).font('Helvetica').fillColor('#333333').text('El viaje no tiene cambios registrados.', x0);
    filas.forEach((f) => {
      doc.fontSize(8).font('Helvetica');
      const alto = Math.max(...COLUMNAS.map((c, i) => doc.heightOfString(String(f[c.k]), { width: anchos[i] - 4 }))) + 6;
      if (doc.y + alto > doc.page.height - 40) { doc.addPage(); encabezado(); }
      const y = doc.y;
      let x = x0;
      doc.fillColor('#222222');
      COLUMNAS.forEach((c, i) => { doc.text(String(f[c.k]), x + 2, y, { width: anchos[i] - 4 }); x += anchos[i]; });
      doc.moveTo(x0, y + alto - 2).lineTo(x0 + total * escala, y + alto - 2).lineWidth(0.5).strokeColor('#dddddd').stroke();
      doc.y = y + alto;
    });
    doc.end();
  });
}

module.exports = { crearRutasEdicionViajes, codigoViaje, impactoDe, ETIQUETA_ACCION };
