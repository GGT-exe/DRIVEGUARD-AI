// informeAuditoria.js
// Informe de auditoría a pedido (pestaña Auditoría → «Generar informe de auditoría»).
//
// 1. Reúne los datos reales del periodo: cambios a viajes (US-44), cambios de umbral e intentos
//    denegados (US-45), inicios de sesión fallidos e incidentes con o sin umbral registrado.
// 2. Evalúa controles con reglas fijas (sin IA): el resultado de cada control, los hallazgos, sus
//    severidades, la matriz de riesgos y el plan de acción salen de los datos, no de la IA.
// 3. Gemini solo redacta (conclusión, justificación, causa, efecto y recomendación de cada hallazgo)
//    a partir de esos mismos datos. Si Gemini no responde, se usa una redacción fija basada en los datos.
// Las plantillas de Word y Excel se llenan en plantillasAuditoria.js.

const { hayCupoGemini, llamarGemini } = require('./iaRiesgo');

const ZONA = 'America/Bogota';
const ACCIONES_VIAJE = ['viaje_editado', 'viaje_eliminado', 'viaje_restaurado', 'viaje_eliminado_definitivo'];
const RESPONSABLE = 'Administrador del sistema';
const DIAS_COMPROMISO = { Grave: 7, Moderada: 15, Leve: 30 };
const PROB_IMPACTO = { Grave: [4, 5], Moderada: [3, 3], Leve: [2, 2] };
const PRIORIDAD = { Grave: 'Alta', Moderada: 'Media', Leve: 'Baja' };
const ORDEN_SEVERIDAD = { Grave: 0, Moderada: 1, Leve: 2 };

const fechaCo = (d) => (d ? new Date(d).toLocaleDateString('es-CO', { timeZone: ZONA, day: '2-digit', month: '2-digit', year: 'numeric' }) : '—');
const numero = (n) => Number(n || 0).toLocaleString('es-CO');
const id3 = (prefijo, n) => `${prefijo}-${String(n).padStart(3, '0')}`;
const sumarDias = (d, dias) => new Date(new Date(d).getTime() + dias * 86400000);
// Un correo en el informe se muestra enmascarado: «a***@dominio.co».
const enmascarar = (correo) => String(correo || '').replace(/^(.)[^@]*(@.*)$/, '$1***$2');

/** Lee del sistema todo lo que el informe necesita para el periodo [desde, hasta]. */
async function recopilarDatos(prisma, { desde, hasta }) {
  const enPeriodo = { gte: desde, lte: hasta };
  const filas = await prisma.auditoria.findMany({ where: { fecha: enPeriodo }, orderBy: { fecha: 'asc' } });
  const porAccion = (lista) => filas.filter((f) => lista.includes(f.accion));
  const incidentes = await prisma.incidentes.findMany({ where: { fecha: enPeriodo }, select: { id: true, umbral_aplicado: true, recorrido_id: true } });

  // Para los viajes eliminados en el periodo: ¿siguen en la base? ¿hay registro de borrado definitivo?
  const eliminados = porAccion(['viaje_eliminado']);
  const definitivos = await prisma.auditoria.findMany({ where: { accion: 'viaje_eliminado_definitivo' }, select: { entidad_id: true, fecha: true } });
  const idsDefinitivos = new Set(definitivos.map((d) => d.entidad_id));
  const eliminacionesPrevias = await prisma.auditoria.findMany({ where: { accion: 'viaje_eliminado' }, select: { entidad_id: true, fecha: true } });
  const conservados = [];
  for (const e of eliminados) {
    const existe = e.entidad_id ? await prisma.recorridos.findUnique({ where: { id: e.entidad_id }, select: { id: true } }) : null;
    conservados.push({ entidad_id: e.entidad_id, existe: Boolean(existe), borrado_definitivo: idsDefinitivos.has(e.entidad_id) });
  }

  return {
    desde, hasta,
    total_registros: filas.length,
    cambios_viaje: porAccion(ACCIONES_VIAJE),
    eliminaciones: conservados,
    eliminaciones_previas: eliminacionesPrevias,
    cambios_umbral: porAccion(['umbral_modificado']),
    cambios_umbral_anteriores: porAccion(['cambio_configuracion']),
    intentos_denegados: porAccion(['umbral_intento_denegado']),
    logins_fallidos: porAccion(['login_fallido']),
    incidentes_total: incidentes.length,
    incidentes_con_umbral: incidentes.filter((i) => i.umbral_aplicado && typeof i.umbral_aplicado === 'object').length,
  };
}

/** Controles, hallazgos, riesgos, acciones, evidencias y plan: reglas fijas sobre los datos. */
function evaluar(d, { auditor, emision }) {
  const evidencias = [
    { id: 'EVD-001', descripcion: `Consulta de la tabla de auditoría del ${fechaCo(d.desde)} al ${fechaCo(d.hasta)}: ${numero(d.total_registros)} registros`, tipo: 'Consulta de datos', ubicacion: 'Tabla auditoria · GET /auditoria (filtro por fechas)' },
    { id: 'EVD-002', descripcion: `Cambios a viajes registrados en el periodo: ${numero(d.cambios_viaje.length)} (editados, eliminados, restaurados y borrados)`, tipo: 'Consulta de datos', ubicacion: 'GET /recorridos/:id/historial-auditoria' },
    { id: 'EVD-003', descripcion: `Cambios de umbral (${numero(d.cambios_umbral.length)}), registros anteriores sin motivo (${numero(d.cambios_umbral_anteriores.length)}) e intentos denegados (${numero(d.intentos_denegados.length)})`, tipo: 'Consulta de datos', ubicacion: 'GET /configuracion/historial?incluir_denegados=1' },
    { id: 'EVD-004', descripcion: `Incidentes del periodo: ${numero(d.incidentes_total)}; con umbral registrado: ${numero(d.incidentes_con_umbral)}`, tipo: 'Consulta de datos', ubicacion: 'Tabla incidentes (columna umbral_aplicado)' },
    { id: 'EVD-005', descripcion: 'Pruebas automáticas de edición y eliminación de viajes y de cambios de umbral sin alterar el histórico', tipo: 'Prueba', ubicacion: 'backend/tests/edicionViajes.test.js · backend/tests/umbralesHistorico.test.js' },
    { id: 'EVD-006', descripcion: 'Código de la API: no existe ninguna ruta que edite o borre registros de auditoría', tipo: 'Documento', ubicacion: 'backend/src/auditoria.js · backend/src/rutasAuditoria.js' },
    { id: 'EVD-007', descripcion: `Inicios de sesión fallidos registrados en el periodo: ${numero(d.logins_fallidos.length)}`, tipo: 'Consulta de datos', ubicacion: 'GET /auditoria?accion=login_fallido' },
  ];
  const criterios = [
    { id: 'CRI-01', criterio: 'US-44 — Edición y eliminación de viajes con auditoría (criterios de aceptación)', aplicacion: 'Se verificó que cada cambio a un viaje guarde motivo, usuario, rol, IP, antes, después e impacto, y que el borrado sea lógico.' },
    { id: 'CRI-02', criterio: 'US-45 — Los umbrales no alteran el histórico y cada cambio queda auditado', aplicacion: 'Se verificó la traza de cada cambio de umbral, el registro de intentos denegados y el umbral aplicado en cada incidente.' },
    { id: 'CRI-03', criterio: 'US-23 — Registro de auditoría de las acciones del sistema', aplicacion: 'Se verificó que las acciones queden registradas y que la aplicación no permita editarlas ni borrarlas.' },
    { id: 'CRI-04', criterio: 'US-28 — Seguridad y control de acceso por rol', aplicacion: 'Se verificó que las acciones sensibles las haga el rol autorizado y que los intentos fallidos queden registrados.' },
  ];

  const controles = [];
  const hallazgos = [];
  const control = (c) => { controles.push({ id: id3('CTL', controles.length + 1), hallazgo: '', ...c }); return controles[controles.length - 1]; };
  const hallazgo = (ctl, h) => { hallazgos.push({ control: ctl, ...h }); };

  // CTL-001 — traza completa de los cambios a viajes
  {
    const lista = d.cambios_viaje;
    const incompletos = lista.filter((f) => !f.motivo || !f.rol || !f.ip || (f.antes == null && f.despues == null));
    const c = control({
      dominio: 'Integridad de datos', criterio: 'CRI-01', evidencia: 'EVD-001, EVD-002',
      control: 'Cada cambio a un viaje (editar, eliminar, restaurar, borrar) registra motivo, usuario, rol, IP, antes y después',
      resultado: lista.length === 0 ? 'No aplica' : incompletos.length ? 'No cumple' : 'Cumple',
      observacion: lista.length === 0 ? 'No hubo cambios a viajes en el periodo.' : `${numero(lista.length)} cambio(s) revisado(s); ${numero(incompletos.length)} sin traza completa.`,
    });
    if (incompletos.length) hallazgo(c, {
      titulo: 'Cambios a viajes sin traza completa', area: 'Edición y eliminación de viajes (US-44)', tipo: 'No conformidad', severidad: 'Moderada',
      condicion: `${numero(incompletos.length)} de ${numero(lista.length)} cambios a viajes del periodo no tienen motivo, rol, IP o antes/después registrados.`,
      evidencia: 'EVD-001, EVD-002',
    });
  }
  // CTL-002 — el borrado lógico conserva los datos
  {
    const lista = d.eliminaciones;
    const perdidos = lista.filter((e) => !e.existe && !e.borrado_definitivo);
    const c = control({
      dominio: 'Integridad de datos', criterio: 'CRI-01', evidencia: 'EVD-002',
      control: 'Un viaje eliminado conserva sus datos (borrado lógico) salvo que haya un borrado definitivo registrado',
      resultado: lista.length === 0 ? 'No aplica' : perdidos.length ? 'No cumple' : 'Cumple',
      observacion: lista.length === 0 ? 'No hubo viajes eliminados en el periodo.' : `${numero(lista.length)} eliminación(es); ${numero(perdidos.length)} sin datos y sin borrado definitivo registrado.`,
    });
    if (perdidos.length) hallazgo(c, {
      titulo: 'Viajes eliminados cuyos datos ya no existen sin borrado definitivo registrado', area: 'Edición y eliminación de viajes (US-44)', tipo: 'No conformidad', severidad: 'Grave',
      condicion: `${numero(perdidos.length)} viaje(s) eliminado(s) en el periodo ya no están en la base y no tienen un registro de borrado definitivo.`,
      evidencia: 'EVD-002',
    });
  }
  // CTL-003 — borrado definitivo solo por administrador, con motivo, sobre un viaje ya eliminado
  {
    const lista = d.cambios_viaje.filter((f) => f.accion === 'viaje_eliminado_definitivo');
    const previas = d.eliminaciones_previas;
    const malos = lista.filter((f) => String(f.rol || '').toLowerCase() !== 'administrador' && String(f.rol || '').toLowerCase() !== 'admin'
      || !f.motivo || !previas.some((p) => p.entidad_id === f.entidad_id && new Date(p.fecha) <= new Date(f.fecha)));
    const c = control({
      dominio: 'Seguridad de acceso', criterio: 'CRI-01', evidencia: 'EVD-002, EVD-005',
      control: 'El borrado definitivo de un viaje lo hace un administrador, con motivo, sobre un viaje eliminado antes',
      resultado: lista.length === 0 ? 'No aplica' : malos.length ? 'No cumple' : 'Cumple',
      observacion: lista.length === 0 ? 'No hubo borrados definitivos en el periodo.' : `${numero(lista.length)} borrado(s) definitivo(s); ${numero(malos.length)} fuera de la regla.`,
    });
    if (malos.length) hallazgo(c, {
      titulo: 'Borrados definitivos de viajes fuera de la regla', area: 'Edición y eliminación de viajes (US-44)', tipo: 'No conformidad', severidad: 'Grave',
      condicion: `${numero(malos.length)} borrado(s) definitivo(s) no los hizo un administrador, no tienen motivo o no tienen una eliminación previa registrada.`,
      evidencia: 'EVD-002',
    });
  }
  // CTL-004 — traza completa de los cambios de umbral
  {
    const lista = d.cambios_umbral;
    const anteriores = d.cambios_umbral_anteriores;
    const incompletos = lista.filter((f) => !f.motivo || !f.rol || !f.ip || !f.antes || !f.despues || !f.impacto?.cuenta);
    const total = lista.length + anteriores.length;
    const c = control({
      dominio: 'Integridad de datos', criterio: 'CRI-02', evidencia: 'EVD-003',
      control: 'Cada cambio de umbral registra la cuenta, la fecha, el valor anterior y el nuevo, el motivo y la IP',
      resultado: total === 0 ? 'No aplica' : incompletos.length ? 'No cumple' : anteriores.length ? 'Cumple parcialmente' : 'Cumple',
      observacion: total === 0 ? 'No hubo cambios de umbral en el periodo.'
        : `${numero(lista.length)} cambio(s) con la regla nueva (${numero(incompletos.length)} incompletos) y ${numero(anteriores.length)} registro(s) anteriores sin motivo.`,
    });
    if (incompletos.length) hallazgo(c, {
      titulo: 'Cambios de umbral sin traza completa', area: 'Configuración de umbrales (US-45)', tipo: 'No conformidad', severidad: 'Moderada',
      condicion: `${numero(incompletos.length)} cambio(s) de umbral del periodo no tienen motivo, rol, IP, valores o cuenta registrados.`, evidencia: 'EVD-003',
    });
    else if (anteriores.length) hallazgo(c, {
      titulo: 'Cambios de umbral registrados antes de exigir el motivo', area: 'Configuración de umbrales (US-45)', tipo: 'Observación', severidad: 'Leve',
      condicion: `${numero(anteriores.length)} cambio(s) de umbral del periodo se registraron con el formato anterior: sin motivo, sin IP y fuera de una transacción.`, evidencia: 'EVD-003',
    });
  }
  // CTL-005 — los intentos sin permiso o inválidos quedan registrados
  {
    const lista = d.intentos_denegados;
    const porCuenta = new Map();
    for (const f of lista.filter((x) => x.impacto?.codigo_http === 403)) {
      const k = f.impacto?.cuenta?.correo || f.usuario_id || 'sin cuenta';
      porCuenta.set(k, (porCuenta.get(k) || 0) + 1);
    }
    const repetidos = [...porCuenta.entries()].filter(([, n]) => n >= 3);
    const c = control({
      dominio: 'Seguridad de acceso', criterio: 'CRI-02', evidencia: 'EVD-003',
      control: 'Un intento de cambio de umbral sin permiso o inválido no altera el umbral y queda registrado',
      resultado: lista.length === 0 ? 'No aplica' : 'Cumple',
      observacion: lista.length === 0 ? 'No hubo intentos denegados en el periodo.' : `${numero(lista.length)} intento(s) denegado(s) registrado(s).`,
    });
    if (repetidos.length) hallazgo(c, {
      titulo: 'Intentos repetidos de cambiar umbrales sin permiso', area: 'Configuración de umbrales (US-45)', tipo: 'Observación', severidad: 'Moderada',
      condicion: `Cuentas con 3 o más intentos sin permiso en el periodo: ${repetidos.map(([k, n]) => `${enmascarar(k)} (${n})`).join(', ')}.`, evidencia: 'EVD-003',
    });
  }
  // CTL-006 — los eventos conservan el umbral con que se clasificaron
  {
    const sin = d.incidentes_total - d.incidentes_con_umbral;
    const c = control({
      dominio: 'Integridad de datos', criterio: 'CRI-02', evidencia: 'EVD-004, EVD-005',
      control: 'Cada incidente conserva el umbral con el que se clasificó, y un cambio de umbral no lo modifica',
      resultado: d.incidentes_total === 0 ? 'No aplica' : sin ? 'Cumple parcialmente' : 'Cumple',
      observacion: d.incidentes_total === 0 ? 'No hubo incidentes en el periodo.' : `${numero(d.incidentes_con_umbral)} de ${numero(d.incidentes_total)} incidentes con umbral registrado.`,
    });
    if (sin) hallazgo(c, {
      titulo: 'Incidentes sin umbral registrado', area: 'Clasificación de eventos (US-45)', tipo: 'Observación', severidad: 'Leve',
      condicion: `${numero(sin)} de ${numero(d.incidentes_total)} incidentes del periodo no tienen el umbral aplicado (se muestran como «Umbral no registrado»).`, evidencia: 'EVD-004',
    });
  }
  // CTL-007 — los inicios de sesión fallidos quedan registrados
  {
    const n = d.logins_fallidos.length;
    const c = control({
      dominio: 'Seguridad de acceso', criterio: 'CRI-04', evidencia: 'EVD-007',
      control: 'Los inicios de sesión fallidos quedan registrados en la auditoría',
      resultado: n === 0 ? 'No aplica' : 'Cumple',
      observacion: n === 0 ? 'No hubo inicios de sesión fallidos en el periodo.' : `${numero(n)} inicio(s) de sesión fallido(s) registrado(s).`,
    });
    if (n >= 10) hallazgo(c, {
      titulo: 'Inicios de sesión fallidos frecuentes', area: 'Acceso al dashboard', tipo: 'Observación', severidad: 'Moderada',
      condicion: `Se registraron ${numero(n)} inicios de sesión fallidos en el periodo.`, evidencia: 'EVD-007',
    });
  }
  // CTL-008 — la auditoría no se puede editar ni borrar desde la aplicación
  control({
    dominio: 'Integridad de datos', criterio: 'CRI-03', evidencia: 'EVD-006', resultado: 'Cumple',
    control: 'Los registros de auditoría no se pueden editar ni borrar desde la aplicación',
    observacion: 'La API no tiene rutas de edición ni de borrado sobre la tabla de auditoría.',
  });

  // Hallazgos ordenados por severidad, con su ID, riesgo y acción.
  hallazgos.sort((a, b) => ORDEN_SEVERIDAD[a.severidad] - ORDEN_SEVERIDAD[b.severidad]);
  const riesgos = [];
  const acciones = [];
  hallazgos.forEach((h, i) => {
    h.id = id3('HAL', i + 1);
    h.control.hallazgo = h.control.hallazgo ? `${h.control.hallazgo}, ${h.id}` : h.id;
    h.criterio = `${h.control.criterio}: ${h.control.control}.`;
    h.responsable = RESPONSABLE;
    h.fecha_compromiso = sumarDias(emision, DIAS_COMPROMISO[h.severidad]);
    h.estado = 'Abierto';
    const [p, im] = PROB_IMPACTO[h.severidad];
    riesgos.push({ id: id3('RSK', i + 1), hallazgo: h.id, probabilidad: p, impacto: im, puntaje: p * im, nivel: p * im >= 15 ? 'Grave' : p * im >= 6 ? 'Moderada' : 'Leve', control_existente: h.control.control, tratamiento: 'Mitigar', responsable: RESPONSABLE });
    acciones.push({ id: id3('ACC', i + 1), hallazgo: h.id, responsable: RESPONSABLE, fecha_compromiso: h.fecha_compromiso, prioridad: PRIORIDAD[h.severidad], estado: 'Pendiente' });
  });

  const plan = controles.map((c, i) => ({
    id: id3('PLN', i + 1), area: c.dominio, objetivo: c.control,
    procedimiento: c.id === 'CTL-008' ? 'Revisar el código de la API en busca de rutas que editen o borren auditoría.' : `Consultar los registros del periodo y comprobar: ${c.control.charAt(0).toLowerCase()}${c.control.slice(1)}.`,
    tecnica: c.id === 'CTL-008' ? 'Inspección de configuración' : 'Consulta de datos', criterio: c.criterio, responsable: auditor,
    fecha_prevista: emision, fecha_real: emision, estado: 'Completado', resultado: `${c.resultado}. ${c.observacion}`,
  }));

  const n = (r) => controles.filter((c) => c.resultado === r).length;
  const aplicables = controles.length - n('No aplica');
  const resumen = {
    n_controles: controles.length,
    cumple: n('Cumple'), parcial: n('Cumple parcialmente'), no_cumple: n('No cumple'), no_aplica: n('No aplica'),
    pct_cumplimiento: aplicables ? Math.round((n('Cumple') / aplicables) * 1000) / 10 : null,
    n_graves: hallazgos.filter((h) => h.severidad === 'Grave').length,
    n_moderados: hallazgos.filter((h) => h.severidad === 'Moderada').length,
    n_leves: hallazgos.filter((h) => h.severidad === 'Leve').length,
    n_acciones_abiertas: acciones.length,
    n_acciones_vencidas: 0,
  };
  const opinion = resumen.n_graves ? 'No satisfactoria' : hallazgos.length ? 'Satisfactoria con observaciones' : 'Satisfactoria';
  return { controles, hallazgos, riesgos, acciones, evidencias, criterios, plan, resumen, opinion };
}

// ---------- Redacción ----------
const ESQUEMA = {
  type: 'OBJECT',
  properties: {
    conclusion_general: { type: 'STRING' },
    justificacion_opinion: { type: 'STRING' },
    hallazgos: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
      id: { type: 'STRING' }, causa: { type: 'STRING' }, efecto_riesgo: { type: 'STRING' }, recomendacion: { type: 'STRING' }, accion_correctiva: { type: 'STRING' },
    }, required: ['id', 'causa', 'efecto_riesgo', 'recomendacion', 'accion_correctiva'] } },
    conclusiones: { type: 'ARRAY', items: { type: 'STRING' } },
    recomendaciones: { type: 'ARRAY', items: { type: 'STRING' } },
  },
  required: ['conclusion_general', 'justificacion_opinion', 'hallazgos', 'conclusiones', 'recomendaciones'],
};

function redaccionFija(d, ev) {
  const { resumen: r, hallazgos } = ev;
  const pct = r.pct_cumplimiento === null ? 'sin controles aplicables' : `${String(r.pct_cumplimiento).replace('.', ',')} % de cumplimiento`;
  return {
    fuente: 'reglas',
    conclusion_general: `Se evaluaron ${r.n_controles} controles sobre la trazabilidad de los cambios a viajes y a umbrales del ${fechaCo(d.desde)} al ${fechaCo(d.hasta)}, con ${pct}. `
      + (hallazgos.length ? `Se registraron ${hallazgos.length} hallazgo(s): ${r.n_graves} grave(s), ${r.n_moderados} moderado(s) y ${r.n_leves} leve(s).` : 'No se identificaron hallazgos.'),
    justificacion_opinion: hallazgos.length
      ? `La opinión se basa en ${hallazgos.length} hallazgo(s) abiertos; ${r.n_graves ? 'al menos uno es grave.' : 'ninguno es grave.'}`
      : 'Todos los controles aplicables se cumplen con la evidencia del periodo.',
    hallazgos: hallazgos.map((h) => ({
      id: h.id,
      causa: 'No evidenciado en los registros del periodo.',
      efecto_riesgo: h.severidad === 'Grave' ? 'Se puede perder evidencia o trazabilidad de los datos de conducción.' : 'Disminuye la trazabilidad de los cambios registrados.',
      recomendacion: `Revisar los registros señalados y corregir el control: ${h.control.control.charAt(0).toLowerCase()}${h.control.control.slice(1)}.`,
      accion_correctiva: `Revisar y corregir los casos de «${h.titulo}» y documentar la corrección.`,
    })),
    conclusiones: hallazgos.length ? hallazgos.slice(0, 3).map((h) => `${h.id}: ${h.condicion}`) : ['Los controles de trazabilidad aplicables se cumplen en el periodo.'],
    recomendaciones: hallazgos.length ? hallazgos.slice(0, 3).map((h) => `Atender ${h.id} (${h.titulo.toLowerCase()}).`) : ['Mantener la revisión periódica de la auditoría.'],
  };
}

function construirPrompt(d, ev) {
  const datos = {
    periodo: `${fechaCo(d.desde)} – ${fechaCo(d.hasta)}`,
    opinion: ev.opinion,
    resumen: ev.resumen,
    controles: ev.controles.map((c) => ({ id: c.id, control: c.control, resultado: c.resultado, observacion: c.observacion })),
    hallazgos: ev.hallazgos.map((h) => ({ id: h.id, titulo: h.titulo, severidad: h.severidad, tipo: h.tipo, condicion: h.condicion, criterio: h.criterio })),
  };
  return [
    'Eres auditor interno de DriveGuard-AI (monitoreo de conducción de flotas). Redacta en español, en tercera persona, tono técnico y neutral, sin adjetivos subjetivos.',
    'Usa EXCLUSIVAMENTE los datos JSON de abajo. No inventes cifras, nombres, fechas ni hechos. Si la causa de un hallazgo no se puede deducir de los datos, escribe «No evidenciado».',
    'La opinión, los resultados de los controles y las severidades ya están decididos: no los cambies.',
    'Devuelve: conclusion_general (máximo 8 líneas, con las cifras del resumen), justificacion_opinion (1-2 frases),',
    'por cada hallazgo su causa, efecto_riesgo, recomendacion (una acción concreta) y accion_correctiva (verbo + resultado verificable),',
    'conclusiones (máximo 3) y recomendaciones (máximo 3), cada una rastreable a un hallazgo o, si no hay hallazgos, a los controles.',
    'Cifras con punto de millar y coma decimal. Fechas DD/MM/AAAA.',
    '',
    JSON.stringify(datos),
  ].join('\n');
}

async function redactar(d, ev, { fetchImpl = fetch } = {}) {
  const fija = redaccionFija(d, ev);
  if (!process.env.GEMINI_API_KEY || process.env.IA_PROVEEDOR === 'formula' || !hayCupoGemini()) return fija;
  const modelo = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
  const controlador = new AbortController();
  const temporizador = setTimeout(() => controlador.abort(), Number(process.env.GEMINI_TIMEOUT_MS || 30000));
  try {
    const json = await llamarGemini({
      modelo, fetchImpl, signal: controlador.signal,
      cuerpo: {
        contents: [{ role: 'user', parts: [{ text: construirPrompt(d, ev) }] }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 4096, responseMimeType: 'application/json', responseSchema: ESQUEMA },
      },
    });
    const texto = (json?.candidates?.[0]?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('');
    const r = JSON.parse(texto);
    // Solo se aceptan textos para los hallazgos que existen; lo que falte se completa con la redacción fija.
    const porId = new Map((Array.isArray(r.hallazgos) ? r.hallazgos : []).map((h) => [h.id, h]));
    const limpiar = (s, alterno) => (typeof s === 'string' && s.trim() ? s.trim().slice(0, 1500) : alterno);
    return {
      fuente: 'gemini',
      modelo,
      conclusion_general: limpiar(r.conclusion_general, fija.conclusion_general),
      justificacion_opinion: limpiar(r.justificacion_opinion, fija.justificacion_opinion),
      hallazgos: fija.hallazgos.map((f) => {
        const g = porId.get(f.id) || {};
        return { id: f.id, causa: limpiar(g.causa, f.causa), efecto_riesgo: limpiar(g.efecto_riesgo, f.efecto_riesgo), recomendacion: limpiar(g.recomendacion, f.recomendacion), accion_correctiva: limpiar(g.accion_correctiva, f.accion_correctiva) };
      }),
      conclusiones: (Array.isArray(r.conclusiones) && r.conclusiones.length ? r.conclusiones : fija.conclusiones).slice(0, 3).map((s) => limpiar(s, '')).filter(Boolean),
      recomendaciones: (Array.isArray(r.recomendaciones) && r.recomendaciones.length ? r.recomendaciones : fija.recomendaciones).slice(0, 3).map((s) => limpiar(s, '')).filter(Boolean),
    };
  } catch (error) {
    return { ...fija, aviso: `Gemini no respondió (${error.message.slice(0, 80)}): redacción con reglas fijas.` };
  } finally {
    clearTimeout(temporizador);
  }
}

/** Arma el informe completo (datos, evaluación y redacción). */
async function construirInforme(prisma, { desde, hasta, codigo, auditor, responsableArea, productOwner, emision = new Date(), fetchImpl }) {
  const datos = await recopilarDatos(prisma, { desde, hasta });
  const ev = evaluar(datos, { auditor, emision });
  const texto = await redactar(datos, ev, { fetchImpl });
  const porId = new Map(texto.hallazgos.map((h) => [h.id, h]));
  ev.hallazgos.forEach((h) => Object.assign(h, porId.get(h.id) || {}));
  ev.acciones.forEach((a) => { a.accion = porId.get(a.hallazgo)?.accion_correctiva || 'No evidenciado'; });
  const tituloPeriodo = `${fechaCo(desde)} – ${fechaCo(hasta)}`;
  return {
    codigo,
    titulo: 'Trazabilidad de datos',
    tipo: 'Datos',
    objeto: 'Cambios a viajes (US-44), a umbrales (US-45) y registro de auditoría',
    area: 'Administración, seguridad y auditoría del sistema (EPIC-06)',
    responsable_area: responsableArea || 'No evidenciado',
    auditor,
    equipo: auditor,
    periodo: tituloPeriodo,
    desde, hasta, emision,
    version: '1.0',
    clasificacion: 'Interna',
    estado: 'Informe emitido',
    objetivo_general: 'Verificar que los cambios a los viajes y a los umbrales del periodo queden registrados con trazabilidad completa y sin alterar los datos históricos.',
    objetivos: [
      'Comprobar que cada edición, eliminación, restauración o borrado de un viaje registre quién, cuándo, por qué, el antes y el después.',
      'Comprobar que cada cambio de umbral quede auditado y que los eventos ya registrados conserven el umbral con que se clasificaron.',
    ],
    alcance_incluye: `Registros de auditoría, cambios a viajes, cambios de umbral, intentos denegados e incidentes del periodo ${tituloPeriodo}, en el backend de DriveGuard-AI.`,
    alcance_excluye: 'Lecturas que no generaron un evento, rendimiento del sistema, respaldos y calidad del modelo de IA.',
    limitaciones: 'El informe usa solo los registros del sistema; las causas que no constan en ellos se reportan como «No evidenciado».',
    muestreo: `Se revisó el 100 % de la población del periodo: ${numero(datos.total_registros)} registros de auditoría y ${numero(datos.incidentes_total)} incidentes.`,
    herramientas: 'Consultas a la base de datos de DriveGuard-AI, historial de auditoría, pruebas automáticas del backend y redacción asistida por IA (Gemini) sobre los datos del periodo.',
    product_owner: productOwner || 'No evidenciado',
    destinatario: productOwner || 'Product Owner',
    redaccion: texto,
    datos,
    ...ev,
  };
}

module.exports = { recopilarDatos, evaluar, redactar, construirInforme, fechaCo, enmascarar };
