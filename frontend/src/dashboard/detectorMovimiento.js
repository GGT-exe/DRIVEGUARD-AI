// detectorMovimiento.js — US-03 con los sensores del celular.
//
// Lee el acelerómetro (evento "devicemotion" del navegador, sin aplicaciones externas)
// y detecta picos de fuerza HORIZONTAL que duran un momento: así una frenada o un
// arranque brusco se distinguen de un hueco o un policía acostado (que son verticales)
// y de un golpe suelto al teléfono (que dura muy poco).
//
// El teléfono puede ir en cualquier posición dentro del vehículo, por eso:
//   1. se estima la gravedad con un filtro pasa-bajos,
//   2. se resta la gravedad para quedarse con la aceleración del movimiento,
//   3. se quita la componente vertical (en la dirección de la gravedad),
//   4. lo que queda es la fuerza horizontal (adelante/atrás/lados).
// Si fue frenada o aceleración lo decide después la velocidad del GPS (baja o sube).

const norma = (v) => Math.hypot(v[0], v[1], v[2])

// Los filtros dependen del TIEMPO y no del número de muestras, porque cada celular
// entrega el sensor a una frecuencia distinta (50, 60, 100 o 200 veces por segundo).
const TAU_GRAVEDAD_S = 2     // la gravedad cambia despacio: una frenada de 1-2 s no la "absorbe"
const TAU_SUAVIZADO_S = 0.15 // quita la vibración del motor sin perder la frenada

export function crearDetector({ umbral = 3, duracionMs = 400, esperaMs = 5000 } = {}) {
  let gravedad = null
  let suavizada = 0
  let inicioPico = null
  let maxPico = 0
  let sumaPico = 0
  let muestrasPico = 0
  let ultimoEvento = -Infinity
  let tAnterior = null

  return {
    /**
     * @param {{conGravedad?: number[]|null, sinGravedad?: number[]|null, t: number}} m  m/s² en x, y, z; t en ms
     * @returns {{ horizontal: number, evento: null | { magnitud: number, t: number } }}
     */
    muestra({ conGravedad, sinGravedad, t }) {
      const dt = tAnterior === null ? 0.02 : Math.min(Math.max((t - tAnterior) / 1000, 0.001), 0.2)
      tAnterior = t
      const kGravedad = dt / (TAU_GRAVEDAD_S + dt)
      const kSuavizado = dt / (TAU_SUAVIZADO_S + dt)

      if (conGravedad) {
        gravedad = gravedad ? gravedad.map((g, i) => g + kGravedad * (conGravedad[i] - g)) : [...conGravedad]
      }
      let lineal = sinGravedad
      if (!lineal && conGravedad && gravedad) lineal = conGravedad.map((a, i) => a - gravedad[i])
      if (!lineal) return { horizontal: suavizada, evento: null }

      let horizontal
      const ng = gravedad ? norma(gravedad) : 0
      if (ng > 5) {
        const u = gravedad.map((g) => g / ng)
        const vertical = lineal[0] * u[0] + lineal[1] * u[1] + lineal[2] * u[2]
        horizontal = norma(lineal.map((a, i) => a - vertical * u[i]))
      } else {
        horizontal = norma(lineal) // sin dato de gravedad: magnitud total
      }
      suavizada += kSuavizado * (horizontal - suavizada)

      let evento = null
      if (suavizada >= umbral) {
        if (inicioPico === null) { inicioPico = t; maxPico = 0; sumaPico = 0; muestrasPico = 0 }
        maxPico = Math.max(maxPico, suavizada)
        sumaPico += horizontal
        muestrasPico += 1
        if (t - inicioPico >= duracionMs && t - ultimoEvento >= esperaMs) {
          // Fuerza real del evento: el promedio sin suavizar del pico (el valor suavizado llega tarde y se queda corto).
          const magnitud = Math.max(maxPico, sumaPico / muestrasPico)
          evento = { magnitud: Math.round(magnitud * 100) / 100, t }
          ultimoEvento = t
          inicioPico = null
        }
      } else {
        inicioPico = null
      }
      return { horizontal: suavizada, evento }
    },
  }
}

// Convierte un evento del navegador al formato del detector.
export function leerMovimiento(e) {
  const v = (x) => (x && Number.isFinite(x.x) && Number.isFinite(x.y) && Number.isFinite(x.z) ? [x.x, x.y, x.z] : null)
  return { conGravedad: v(e.accelerationIncludingGravity), sinGravedad: v(e.acceleration), t: e.timeStamp || performance.now() }
}

// iPhone (Safari) exige pedir permiso al tocar un botón; Android no.
export async function pedirPermisoMovimiento() {
  const DME = typeof window !== 'undefined' ? window.DeviceMotionEvent : undefined
  if (!DME) return 'no_disponible'
  if (typeof DME.requestPermission === 'function') {
    try {
      return (await DME.requestPermission()) === 'granted' ? 'permitido' : 'denegado'
    } catch {
      return 'denegado'
    }
  }
  return 'permitido'
}
