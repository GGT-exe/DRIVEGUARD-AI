// ajusteCalles.js — dibuja la ruta del viaje por las calles («map matching»).
//
// El GPS del celular tiene un margen de error de 5 a 50 m; unir los puntos en línea recta
// hacía que la ruta pasara por encima de edificios. OSRM (motor de rutas libre sobre
// OpenStreetMap) recibe los puntos y devuelve el camino por las vías que mejor los explica.
//
// Se usa el servidor público de OSRM, que es gratuito pero solo para poco uso: en la prueba del
// 02/12/2026 aceptó como máximo 10 puntos por consulta (con 12 responde «TooBig») y pide una
// consulta por segundo. Por eso los puntos se adelgazan (uno cada 40 m o más, para que un viaje
// largo no pase de unas 13 consultas) y se envían por tramos de 10. A OSRM solo van coordenadas,
// sin nombres, correos ni identificadores. Si OSRM no responde o no encuentra calles cerca, se
// dibujan los puntos del GPS tal cual.

import { distanciaMetros } from './filtroGps'

const URL_OSRM = 'https://router.project-osrm.org/match/v1/driving/'
const MAX_PUNTOS_POR_PETICION = 10
const SEPARACION_MINIMA_M = 40
const MAX_PUNTOS_POR_VIAJE = 120 // ≈ 13 consultas
const RADIO_BUSQUEDA_M = 30      // cuánto puede estar corrido cada punto respecto a la calle
const PAUSA_ENTRE_PETICIONES_MS = 1100

const pausa = (ms) => new Promise((res) => setTimeout(res, ms))

/** Deja un punto cada SEPARACION_MINIMA_M metros (y siempre el último). */
export function adelgazar(puntos, separacion = SEPARACION_MINIMA_M) {
  const salida = []
  for (const p of puntos) {
    if (!salida.length || distanciaMetros(salida[salida.length - 1], p) >= separacion) salida.push(p)
  }
  const ultimo = puntos[puntos.length - 1]
  if (ultimo && salida[salida.length - 1] !== ultimo) salida.push(ultimo)
  return salida
}

async function ajustarTramo(tramo, fetchImpl) {
  const coords = tramo.map(([la, ln]) => `${ln.toFixed(6)},${la.toFixed(6)}`).join(';')
  const radios = tramo.map(() => RADIO_BUSQUEDA_M).join(';')
  const r = await fetchImpl(`${URL_OSRM}${coords}?geometries=geojson&overview=full&gaps=ignore&tidy=true&radiuses=${radios}`)
  const json = await r.json()
  if (!r.ok || json.code !== 'Ok' || !json.matchings?.length) throw new Error(json.code || `OSRM respondió ${r.status}`)
  return json.matchings.flatMap((m) => m.geometry.coordinates.map(([ln, la]) => [la, ln]))
}

/**
 * Ruta ajustada a las calles. Nunca falla: si un tramo no se puede ajustar, ese tramo queda con
 * los puntos del GPS. Devuelve { puntos: [[lat, lng], ...], ajustada: true si se ajustó algún tramo }.
 */
export async function ajustarACalles(puntos, { fetchImpl = fetch } = {}) {
  if (!Array.isArray(puntos) || puntos.length < 3) return { puntos: puntos || [], ajustada: false }
  // En un viaje largo se separan más los puntos para no pasar de MAX_PUNTOS_POR_VIAJE.
  let largo = 0
  for (let i = 1; i < puntos.length; i++) largo += distanciaMetros(puntos[i - 1], puntos[i])
  const pocos = adelgazar(puntos, Math.max(SEPARACION_MINIMA_M, largo / MAX_PUNTOS_POR_VIAJE))
  if (pocos.length < 2) return { puntos, ajustada: false }
  const salida = []
  let ajustada = false
  // Tramos que comparten un punto, para que la línea quede continua.
  for (let i = 0; i < pocos.length - 1; i += MAX_PUNTOS_POR_PETICION - 1) {
    const tramo = pocos.slice(i, i + MAX_PUNTOS_POR_PETICION)
    let resultado = tramo
    try {
      resultado = await ajustarTramo(tramo, fetchImpl)
      ajustada = true
    } catch {
      // sin conexión, servidor ocupado o sin calles cerca: el tramo queda como lo midió el GPS
    }
    salida.push(...(salida.length ? resultado.slice(1) : resultado))
    if (i + MAX_PUNTOS_POR_PETICION < pocos.length) await pausa(PAUSA_ENTRE_PETICIONES_MS)
  }
  return { puntos: salida, ajustada }
}
