// umbralesLectura.js
// H26 #8 / H22 — umbrales que usa POST /lecturas para detectar frenadas bruscas y excesos.
// Antes estaban fijos en el código (-3 y -5); ahora se leen de configuraciones_umbral,
// es decir, de la pantalla «Umbrales» del administrador. Se guardan en caché 60 s y la
// caché se vacía cuando el administrador guarda un umbral (PUT /configuracion/:clave).

const POR_DEFECTO = {
  UMBRAL_FRENADA_BRUSCA: -3,  // desde aquí es frenada brusca (riesgo bajo)
  UMBRAL_FRENADA_MEDIO: -4.5, // desde aquí el riesgo es medio
  UMBRAL_FRENADA_ALTO: -6,    // desde aquí el riesgo es alto
  LIMITE_VELOCIDAD: 80,       // km/h: por encima es exceso de velocidad
};
const DURACION_CACHE_MS = 60_000;

let cache = null;

async function obtenerUmbralesLectura(prisma, ahora = Date.now()) {
  if (cache && ahora - cache.momento < DURACION_CACHE_MS) return cache.valores;
  const valores = { ...POR_DEFECTO };
  try {
    const filas = await prisma.configuraciones_umbral.findMany({ where: { clave: { in: Object.keys(POR_DEFECTO) } } });
    for (const f of filas) if (Number.isFinite(f.valor)) valores[f.clave] = f.valor;
  } catch {
    // Si la base no responde se usan los valores por defecto: la lectura no se pierde.
  }
  cache = { momento: ahora, valores };
  return valores;
}

function limpiarCacheUmbrales() {
  cache = null;
}

// Devuelve null si no es frenada brusca; si lo es, su nivel de riesgo.
function clasificarFrenada(aceleracion, u) {
  if (typeof aceleracion !== 'number' || aceleracion > u.UMBRAL_FRENADA_BRUSCA) return null;
  if (aceleracion <= u.UMBRAL_FRENADA_ALTO) return 'alto';
  if (aceleracion <= u.UMBRAL_FRENADA_MEDIO) return 'medio';
  return 'bajo';
}

// US-03 — aceleración repentina: mismos umbrales de la frenada, en positivo
// (por defecto desde +3 m/s² bajo, +4,5 medio, +6 alto).
function clasificarAceleracion(aceleracion, u) {
  if (typeof aceleracion !== 'number' || aceleracion < -u.UMBRAL_FRENADA_BRUSCA) return null;
  if (aceleracion >= -u.UMBRAL_FRENADA_ALTO) return 'alto';
  if (aceleracion >= -u.UMBRAL_FRENADA_MEDIO) return 'medio';
  return 'bajo';
}

/**
 * Lo que se guarda en incidentes.umbral_aplicado al clasificar un evento: los umbrales vigentes en
 * ese instante, el valor medido y la clasificación. Así un cambio posterior del umbral no altera
 * el pasado: el evento conserva con qué regla se evaluó.
 */
function umbralAplicado(tipo, umbrales, medido, clasificacion) {
  const claves = tipo === 'exceso_velocidad'
    ? ['LIMITE_VELOCIDAD']
    : ['UMBRAL_FRENADA_BRUSCA', 'UMBRAL_FRENADA_MEDIO', 'UMBRAL_FRENADA_ALTO'];
  return {
    valores: Object.fromEntries(claves.map((k) => [k, umbrales[k]])),
    medido,
    unidad: tipo === 'exceso_velocidad' ? 'km/h' : 'm/s²',
    clasificacion,
    evaluado_en: new Date().toISOString(),
  };
}

// US-22 — rangos permitidos (los mismos de la pantalla ConfiguracionUmbrales.jsx).
// El backend los valida para que un valor fuera de rango nunca se guarde, aunque no venga de la pantalla.
const RANGOS_UMBRAL = {
  NIVEL_SEGURIDAD_BAJO: [0, 100],
  INCIDENTES_REPETIDOS: [1, 50],
  MINUTOS_ENTRE_NOTIFICACIONES: [1, 1440],
  UMBRAL_FRENADA_BRUSCA: [-10, -0.5],
  UMBRAL_FRENADA_MEDIO: [-15, -1],
  UMBRAL_FRENADA_ALTO: [-20, -2],
  LIMITE_VELOCIDAD: [10, 200],
};

// Devuelve el mensaje de error, o null si el valor está dentro del rango.
function validarRangoUmbral(clave, valor) {
  const rango = RANGOS_UMBRAL[clave];
  if (!rango) return null;
  const [min, max] = rango;
  return valor < min || valor > max ? `El valor de ${clave} debe estar entre ${min} y ${max}` : null;
}

module.exports = {
  POR_DEFECTO, RANGOS_UMBRAL, obtenerUmbralesLectura, limpiarCacheUmbrales, clasificarFrenada, clasificarAceleracion, validarRangoUmbral, umbralAplicado,
};
