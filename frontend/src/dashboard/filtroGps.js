// filtroGps.js — limpia las posiciones del GPS del celular antes de dibujarlas y enviarlas.
//
// Ninguna librería hace más preciso el GPS: la precisión la da el chip del teléfono (la app ya
// le pide el modo de alta precisión). Lo que sí mejora mucho el recorrido es limpiar los datos:
//   1. Descartar lecturas con un margen de error grande (más de 50 m: típico bajo techo o al arrancar).
//   2. Suavizar con un filtro de Kalman: cada punto nuevo se combina con el anterior según qué tan
//      confiable es cada uno, así la línea no salta de un lado a otro de la calle.
//   3. Ignorar el «temblor» cuando el vehículo está quieto (el GPS se mueve unos metros sin moverte).

export const PRECISION_MAXIMA_RUTA_M = 50
// Más rápido que esto entre dos lecturas es un salto del GPS, no un vehículo (≈ 200 km/h).
// En la prueba real del 27/11 un salto dio 279 km/h.
export const VELOCIDAD_IMPOSIBLE_MS = 55

const METROS_POR_GRADO = 111320

export function distanciaMetros([lat1, lng1], [lat2, lng2]) {
  const R = 6371000
  const rad = (g) => (g * Math.PI) / 180
  const dLat = rad(lat2 - lat1)
  const dLng = rad(lng2 - lng1)
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(a))
}

export function crearFiltroGps() {
  let lat = null
  let lng = null
  let varianza = -1 // en metros², < 0 = sin inicializar
  let tAnterior = null

  return {
    /**
     * @param {{lat:number, lng:number, precision:number, velocidad:number, t:number}} p  precisión en m, velocidad en m/s, t en ms
     * @returns {{ lat:number, lng:number, precision:number, util:boolean }}  util=false: lectura descartada por imprecisa
     */
    procesar({ lat: latM, lng: lngM, precision, velocidad = 0, t }) {
      const prec = Math.max(precision || 1, 1)
      if (prec > PRECISION_MAXIMA_RUTA_M) {
        return { lat: lat ?? latM, lng: lng ?? lngM, precision: prec, util: false }
      }
      if (varianza < 0) {
        lat = latM
        lng = lngM
        varianza = prec * prec
        tAnterior = t
        return { lat, lng, precision: prec, util: true }
      }
      // Cuánto puede haberse movido desde la última lectura (más rápido = más incertidumbre).
      const dt = Math.max((t - tAnterior) / 1000, 0)
      // Salto imposible: se descarta sin mover la posición (a los 30 s se acepta igual, por si fue un viaje sin señal).
      if (dt > 0 && dt < 30 && distanciaMetros([lat, lng], [latM, lngM]) / dt > VELOCIDAD_IMPOSIBLE_MS) {
        return { lat, lng, precision: Math.sqrt(varianza), util: false }
      }
      tAnterior = t
      const q = Math.max(3, velocidad || 0) // m/s
      varianza += dt * q * q
      const k = varianza / (varianza + prec * prec)
      lat += k * (latM - lat)
      lng += k * (lngM - lng)
      varianza = (1 - k) * varianza
      return { lat, lng, precision: Math.sqrt(varianza), util: true }
    },
  }
}

// ¿Vale la pena agregar este punto a la ruta? Evita la «estrella» de puntos cuando el vehículo está quieto.
// precision: margen de error que informa el GPS (sin suavizar), en metros. velocidad en m/s.
export function agregaPunto(ultimo, nuevo, precision, velocidad) {
  if (!ultimo) return true
  const d = distanciaMetros(ultimo, nuevo)
  if ((velocidad || 0) < 1 && d < Math.max(8, precision || 0)) return false
  return d >= 2
}

// Distancia total de una ruta guardada [{lat, lng, timestamp}], sin contar los saltos imposibles del GPS.
export function distanciaRutaKm(puntos) {
  let metros = 0
  let previo = null
  for (const p of puntos) {
    if (!Number.isFinite(p.lat) || !Number.isFinite(p.lng)) continue
    if (previo) {
      const d = distanciaMetros([previo.lat, previo.lng], [p.lat, p.lng])
      const dt = (new Date(p.timestamp) - new Date(previo.timestamp)) / 1000
      if (dt > 0 && d / dt > VELOCIDAD_IMPOSIBLE_MS) continue // salto: se ignora este punto
      metros += d
    }
    previo = p
  }
  return metros / 1000
}

export { METROS_POR_GRADO }
