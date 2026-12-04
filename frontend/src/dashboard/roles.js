// Pestañas del dashboard según el rol del usuario.
// El backend es quien realmente protege cada ruta (middlewareRol.js); esto solo
// decide qué pestañas se muestran para no ofrecer pantallas que darían 403.

export const ROLES = {
  CONDUCTOR: 'conductor',
  SUPERVISOR: 'supervisor',
  GERENTE: 'gerente',
  ADMINISTRADOR: 'administrador',
}

// "admin" y "administrador" son el mismo rol (ver backend/src/middlewareRol.js).
// Un rol desconocido recibe el acceso mínimo (conductor).
export function rolDe(usuario) {
  const rol = String(usuario?.rol || '').trim().toLowerCase()
  if (rol === 'admin' || rol === 'administrador') return ROLES.ADMINISTRADOR
  if (rol === 'gerente') return ROLES.GERENTE
  if (rol === 'supervisor') return ROLES.SUPERVISOR
  return ROLES.CONDUCTOR
}

export const ETIQUETA_ROL = {
  [ROLES.CONDUCTOR]: 'Conductor',
  [ROLES.SUPERVISOR]: 'Supervisor de flota',
  [ROLES.GERENTE]: 'Gerente de flota',
  [ROLES.ADMINISTRADOR]: 'Administrador',
}

const TODOS = [ROLES.SUPERVISOR, ROLES.GERENTE, ROLES.ADMINISTRADOR]
const MONITOREO = [ROLES.CONDUCTOR, ...TODOS]
const GERENCIA = [ROLES.GERENTE, ROLES.ADMINISTRADOR]
const SOLO_ADMIN = [ROLES.ADMINISTRADOR]

const SOLO_CONDUCTOR = [ROLES.CONDUCTOR]

export const PESTANAS = [
  // Modo conductor: el celular envía su GPS y recibe las alertas en vivo.
  { id: 'viaje', etiqueta: 'Mi viaje', icono: 'camion', roles: SOLO_CONDUCTOR, titulo: 'Mi viaje', sub: 'Tu ubicación en el mapa y las alertas de riesgo en tiempo real.' },
  { id: 'misviajes', etiqueta: 'Mis viajes', icono: 'mapa', roles: SOLO_CONDUCTOR, titulo: 'Mis viajes', sub: 'Tus viajes guardados: la ruta, dónde ocurrió cada evento y tu nivel de seguridad.' },
  { id: 'inicio', etiqueta: 'Inicio', icono: 'inicio', roles: MONITOREO, titulo: 'Panel de seguridad de flota', sub: 'Vista general en vivo de la operación.' },
  // Asistente IA: cada rol ve sus datos (conductor: sus viajes; supervisor/gerente: su flota; admin: todas).
  { id: 'asistente', etiqueta: 'Asistente IA', icono: 'ia', roles: MONITOREO, titulo: 'Asistente IA', sub: 'Resumen de la flota y preguntas a la inteligencia artificial sobre los datos.' },
  { id: 'camara', etiqueta: 'Cámara', icono: 'camara', roles: MONITOREO, titulo: 'Monitoreo por cámara', sub: 'Fotos que toma el celular del conductor en cada frenada, aceleración repentina o exceso de velocidad, y registro manual con imagen.' },
  // El mapa de incidentes de la flota es para quien supervisa; el conductor ve su ruta en «Mi viaje».
  { id: 'mapa', etiqueta: 'Mapa', icono: 'mapa', roles: TODOS, titulo: 'Mapa en vivo e incidentes', sub: 'Dónde van ahora los conductores en viaje y dónde ocurrieron los incidentes, por nivel de riesgo.' },
  { id: 'alertas', etiqueta: 'Alertas', icono: 'alerta', roles: MONITOREO, titulo: 'Alertas y notificaciones', sub: 'Alertas en vivo de la flota y notificaciones de eventos críticos.' },
  { id: 'historial', etiqueta: 'Historial', icono: 'historial', roles: MONITOREO, titulo: 'Historial de incidentes', sub: 'Filtra por conductor, tipo de vehículo y fechas.' },
  { id: 'ranking', etiqueta: 'Ranking', icono: 'tendencia', roles: GERENCIA, titulo: 'Ranking y tendencias de riesgo', sub: 'Qué conductores tienen más riesgo y cómo cambian semana a semana.' },
  { id: 'comparativo', etiqueta: 'Comparativo', icono: 'barras', roles: GERENCIA, titulo: 'Comparativo de seguridad', sub: 'Nivel de seguridad por conductor o vehículo.' },
  { id: 'reportes', etiqueta: 'Reportes', icono: 'reporte', roles: GERENCIA, titulo: 'Reportes', sub: 'Consulta y exporta los reportes periódicos en PDF o Excel.' },
  { id: 'umbrales', etiqueta: 'Umbrales', icono: 'ajustes', roles: SOLO_ADMIN, titulo: 'Configuración de umbrales', sub: 'Valores a partir de los cuales el sistema clasifica el riesgo y notifica.' },
  { id: 'auditoria', etiqueta: 'Auditoría', icono: 'escudo', roles: SOLO_ADMIN, titulo: 'Historial de auditoría', sub: 'Quién hizo qué y cuándo en el sistema.' },
  // Flotas: el administrador crea, asigna, edita y elimina; el gerente edita y elimina (si tiene flota, solo la suya).
  { id: 'flotas', etiqueta: 'Flotas', icono: 'camion', roles: GERENCIA, titulo: 'Flotas', sub: 'Crea, edita y elimina flotas y asigna conductores, vehículos y usuarios. Cada flota ve solo sus alertas.' },
  { id: 'usuarios', etiqueta: 'Usuarios', icono: 'usuarios', roles: SOLO_ADMIN, titulo: 'Usuarios y permisos', sub: 'Usuarios del sistema y qué puede hacer cada rol.' },
]

export function pestanasPara(usuario) {
  const rol = rolDe(usuario)
  return PESTANAS.filter((p) => p.roles.includes(rol))
}

export const PERMISOS_POR_ROL = [
  { rol: 'Administrador', desc: 'Acceso total: umbrales, auditoría, usuarios, flotas, reportes y todo el monitoreo. Ve todas las flotas.' },
  { rol: 'Gerente', desc: 'Monitoreo completo, ranking de riesgo, comparativo y reportes (también por correo); edita viajes y edita o elimina flotas. Si tiene flota asignada, solo ve y gestiona esa flota.' },
  { rol: 'Supervisor', desc: 'Cámara, mapa, alertas e historial de incidentes, solo de su flota si tiene una asignada. No ve ranking, comparativos ni reportes.' },
  { rol: 'Conductor', desc: 'Se registra solo desde el login. Mi viaje (su celular envía el GPS y recibe las alertas en vivo), y consulta Inicio, Cámara, Alertas e Historial con sus propios datos. No ve el Mapa de incidentes de la flota ni administra usuarios, umbrales o reportes.' },
]
