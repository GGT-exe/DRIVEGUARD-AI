import { useCallback, useEffect, useRef, useState } from 'react'
import { CircleMarker, MapContainer, Polyline, TileLayer, Tooltip, useMap } from 'react-leaflet'
import 'leaflet/dist/leaflet.css'
import { leerJson, formatearHora, etiquetaTipo, riesgoDe, colorEvento, radioEvento } from '../datos'
import LeyendaEventos from '../LeyendaEventos'
import MiVehiculo from '../MiVehiculo'
import { useNotificaciones } from '../contextoNotificaciones'
import { crearDetector, leerMovimiento, pedirPermisoMovimiento } from '../detectorMovimiento'
import { agregaPunto, crearFiltroGps, distanciaMetros } from '../filtroGps'
import { ajustarACalles } from '../ajusteCalles'
import { MENSAJE_CAMARA, apagarCamaraViaje, encenderCamaraViaje, permisoCamara, tomarFotoRapida } from '../camaraViaje'

// Mi viaje — US-02 y US-03 con el celular real (antes solo con el simulador).
//  - GPS del teléfono (Geolocation del navegador): posición, calles en el mapa, ruta y velocidad.
//    Las posiciones se filtran (se descartan las imprecisas) y se suavizan (filtro de Kalman).
//  - Acelerómetro del teléfono (DeviceMotion del navegador): frenadas y aceleraciones bruscas.
//  - Las lecturas van al backend cada segundo; las alertas vuelven en vivo por Socket.io y
//    se marcan en el mapa en el punto donde ocurrieron.
//  - El viaje se guarda en el servidor: si la página se recarga (por ejemplo, el celular la
//    descarta al cambiar de pestaña), la ruta y las marcas se recuperan y el viaje se retoma solo.
//  - US-05: en cada evento se toma una foto con la cámara delantera y otra con la trasera, una tras
//    otra, unidas en una sola imagen que viaja con la lectura; el supervisor la ve en «Cámara».

const CENTRO = [8.2356, -73.3561] // Ocaña, mientras llega la primera ubicación
const INTERVALO_ENVIO_MS = 1000
const PRECISION_MAXIMA_M = 30   // con peor precisión no se usa el GPS para calcular aceleración
const MAX_PUNTOS_RUTA = 5000
const VELOCIDAD_MINIMA_KMH = 8  // detenido: los movimientos son del teléfono en la mano, no del vehículo
const ESPERA_CONFIRMAR_MS = 1500 // el GPS informa la velocidad con ~1 s de retraso
const INTERVALO_DIRECCION_MS = 60000
const UMBRAL_EVENTO_GPS = 3          // m/s²: desde aquí el backend lo cuenta como frenada o arranque
// Una frenada larga dura varios segundos: en la prueba real del 27/11 una misma frenada
// contó dos veces con 7 s de diferencia. Entre dos eventos se esperan 10 s.
const ESPERA_ENTRE_EVENTOS_MS = 10000
const AUSENCIA_AVISO_MS = 10000      // fuera de la pantalla más de esto: se avisa del hueco en la ruta
const CLAVE_VIAJE_ACTIVO = 'driveguard:viajeActivo'
const ESPERA_FOTO_MS = 7000          // dos cámaras, una tras otra; si tardan más, el evento se envía sin foto
const INTERVALO_AJUSTE_CALLES_MS = 30000 // cada cuánto se ajusta a las calles el tramo nuevo de la ruta

// La promesa, o null si tarda más de `ms` (así una cámara lenta no retrasa la alerta).
const conLimite = (promesa, ms) => Promise.race([promesa, new Promise((res) => setTimeout(() => res(null), ms))])

const guardarActivo = (id) => { try { if (id) localStorage.setItem(CLAVE_VIAJE_ACTIVO, id); else localStorage.removeItem(CLAVE_VIAJE_ACTIVO) } catch { /* sin almacenamiento */ } }
const leerActivo = () => { try { return localStorage.getItem(CLAVE_VIAJE_ACTIVO) } catch { return null } }

// Cambio de velocidad (m/s) en los últimos ~3 s según el GPS: negativo = frenó, positivo = aceleró.
function tendenciaVelocidad(historial) {
  if (historial.length < 2) return 0
  const ultimo = historial[historial.length - 1]
  const base = historial.find((x) => ultimo.t - x.t <= 3000) || historial[0]
  return ultimo.v - base.v
}

// Centra el mapa en la primera ubicación y, durante el viaje, sigue al conductor.
// Si el viaje se recuperó y la ubicación aún no llega, muestra la ruta guardada.
function SeguirPosicion({ posicion, seguir, ruta = [] }) {
  const mapa = useMap()
  const centrado = useRef(false)
  const rutaMostrada = useRef(false)
  useEffect(() => {
    if (!posicion) {
      if (!rutaMostrada.current && ruta.length > 1) {
        mapa.fitBounds(ruta, { padding: [30, 30], maxZoom: 17 })
        rutaMostrada.current = true
      }
      return
    }
    if (seguir || !centrado.current) {
      mapa.setView(posicion, Math.max(mapa.getZoom(), 16), { animate: centrado.current })
      centrado.current = true
    }
  }, [posicion, seguir, ruta, mapa])
  return null
}

function mensajeErrorGps(error) {
  if (error?.code === 1) return 'Diste "No permitir" a la ubicación. Actívala en los ajustes del navegador para este sitio y recarga la página.'
  if (error?.code === 2) return 'El teléfono no encuentra la señal GPS. Sal a un lugar abierto y revisa que la ubicación esté encendida.'
  if (error?.code === 3) return 'El GPS tardó demasiado en responder. Seguimos intentando…'
  return 'No se pudo leer la ubicación.'
}

// Calle, barrio y ciudad a partir de las coordenadas (OpenStreetMap Nominatim, gratis).
async function direccionDe([lat, lng]) {
  const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=17&accept-language=es&lat=${lat}&lon=${lng}`)
  if (!r.ok) return ''
  const d = await r.json()
  const a = d.address || {}
  return [a.road, a.neighbourhood || a.suburb || a.quarter, a.city || a.town || a.village || a.municipality]
    .filter(Boolean).join(', ')
}

const ETIQUETA_SENSOR = {
  pendiente: 'Se activa al iniciar el viaje',
  acelerometro: 'Acelerómetro + GPS',
  solo_gps: 'Solo GPS (el acelerómetro no está entregando datos)',
  denegado: 'Solo GPS (no se dio permiso al sensor de movimiento)',
}

// Severidad de una alerta en vivo → nivel de riesgo (para el color de la marca).
const NIVEL_DE_SEVERIDAD = { grave: 'alto', moderado: 'medio', leve: 'bajo' }
const ESPERA_REFRESCAR_MARCAS_MS = 1500   // tras enviar un evento, se relee del servidor para marcarlo
const INTERVALO_MARCAS_MS = 20000         // y cada 20 s, por si se perdió algún aviso en vivo

// Incidentes del servidor (/recorridos/:id/incidentes-mapa) → marcas del mapa.
function aMarcas(incidentes) {
  return (Array.isArray(incidentes) ? incidentes : [])
    .map((i) => ({ clave: `s-${i.id}`, id: i.id, lat: Number(i.lat), lng: Number(i.lng), tipo: i.tipo, nivel: i.nivel_riesgo, cuando: new Date(i.fecha) }))
    .filter((m) => Number.isFinite(m.lat) && Number.isFinite(m.lng))
}

export default function VistaViaje() {
  const { items } = useNotificaciones()
  const [recorrido, setRecorrido] = useState(null)
  const [vehiculoId, setVehiculoId] = useState(null) // US-48: vehículo con el que se hace el viaje
  const [activo, setActivo] = useState(false)
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState('')
  const [aviso, setAviso] = useState('')
  const [info, setInfo] = useState('')
  const [posicion, setPosicion] = useState(null)
  const [precision, setPrecision] = useState(null)
  const [direccion, setDireccion] = useState('')
  const [velocidad, setVelocidad] = useState(0)
  const [ruta, setRuta] = useState([])
  const [marcasGuardadas, setMarcasGuardadas] = useState([])
  const [marcasEn, setMarcasEn] = useState(0) // cuándo se leyeron del servidor las marcas guardadas
  const [cargadoEn, setCargadoEn] = useState(0)
  const [enviadas, setEnviadas] = useState(0)
  const [fallidas, setFallidas] = useState(0)
  const [alertaVisible, setAlertaVisible] = useState(null)
  const [sensor, setSensor] = useState('pendiente')
  const [fuerza, setFuerza] = useState(0)
  const [eventos, setEventos] = useState(0)
  const [camara, setCamara] = useState('pendiente')
  const [fotos, setFotos] = useState(0)
  const [ultimaFoto, setUltimaFoto] = useState(null)

  const watchId = useRef(null)
  const videoCamara = useRef(null)
  const lienzoCamara = useRef(null)
  const camaraLista = useRef(false)
  const esperandoFoto = useRef(false)
  const limiteVelocidad = useRef(80)     // km/h; se lee de los umbrales configurados al abrir
  const encimaDelLimite = useRef(false)
  const activoRef = useRef(false)
  const recorridoRef = useRef(null)
  const anterior = useRef(null)      // { punto, t, v (m/s), precision }
  const historialV = useRef([])      // [{ t, v }] últimos segundos, para saber si frena o acelera
  const filtro = useRef(crearFiltroGps())
  const ultimoPuntoRuta = useRef(null)
  const ultimoEnvio = useRef(0)
  const ultimoEventoGps = useRef(-Infinity)
  const ultimaDireccion = useRef(0)
  const wakeLock = useRef(null)
  const ultimaAlertaVista = useRef(null)
  const detector = useRef(null)
  const sensorActivo = useRef(false)
  const ultimaFuerzaPintada = useRef(0)
  const alMovimientoRef = useRef(null)
  const ocultoDesde = useRef(null)

  useEffect(() => { recorridoRef.current = recorrido }, [recorrido])

  // Límite de velocidad configurado por el administrador (para saber cuándo tomar la foto del exceso).
  useEffect(() => {
    leerJson('/configuracion')
      .then((umbrales) => {
        const fila = (Array.isArray(umbrales) ? umbrales : []).find((u) => u.clave === 'LIMITE_VELOCIDAD')
        if (Number.isFinite(Number(fila?.valor))) limiteVelocidad.current = Number(fila.valor)
      })
      .catch(() => {})
  }, [])

  // ---- Ruta por las calles (OSRM) ----
  // Cada 30 s se ajusta a las calles solo el tramo nuevo de la ruta; el tramo más reciente se
  // dibuja tal como lo midió el GPS hasta el siguiente ajuste. Al cargar otro viaje se empieza de cero.
  const [rutaCalles, setRutaCalles] = useState({ de: 0, puntos: [], hasta: 0 })
  const rutaRef = useRef([])
  const ajusteRef = useRef({ de: 0, puntos: [], hasta: 0, ocupado: false })
  useEffect(() => { rutaRef.current = ruta }, [ruta])

  const ajustarPendiente = useCallback(async (de) => {
    const a = ajusteRef.current
    if (a.de !== de) ajusteRef.current = { de, puntos: [], hasta: 0, ocupado: false }
    const actual = ajusteRef.current
    const r = rutaRef.current
    if (actual.ocupado || r.length - actual.hasta < 3) return
    actual.ocupado = true
    const hasta = r.length
    const { puntos, ajustada } = await ajustarACalles(r.slice(Math.max(0, actual.hasta - 1), hasta))
    actual.ocupado = false
    if (ajusteRef.current !== actual) return // mientras tanto se cargó otro viaje
    actual.puntos = actual.hasta ? [...actual.puntos, ...puntos.slice(1)] : puntos
    actual.hasta = hasta
    if (ajustada || actual.puntos.length) setRutaCalles({ de, puntos: actual.puntos, hasta })
  }, [])

  useEffect(() => {
    ajustarPendiente(cargadoEn)
    const id = setInterval(() => ajustarPendiente(cargadoEn), INTERVALO_AJUSTE_CALLES_MS)
    return () => clearInterval(id)
  }, [cargadoEn, ajustarPendiente])

  // Lo que se dibuja: el tramo ya ajustado a las calles + lo que falta por ajustar.
  const rutaDibujada = rutaCalles.de === cargadoEn && rutaCalles.puntos.length > 1
    ? [...rutaCalles.puntos, ...ruta.slice(Math.max(0, rutaCalles.hasta - 1))]
    : ruta

  const sinGps = typeof navigator === 'undefined' || !('geolocation' in navigator)
  const inseguro = typeof window !== 'undefined' && !window.isSecureContext

  // Ruta y frenadas ya guardadas en el servidor para este viaje.
  const cargarViaje = useCallback(async (rec) => {
    if (!rec) return
    const [gps, incidentes] = await Promise.all([
      leerJson(`/recorridos/${rec.id}/gps`).catch(() => []),
      leerJson(`/recorridos/${rec.id}/incidentes-mapa`).catch(() => []),
    ])
    const puntos = (Array.isArray(gps) ? gps : [])
      .map((p) => [Number(p.lat), Number(p.lng)])
      .filter(([la, ln]) => Number.isFinite(la) && Number.isFinite(ln))
    setRuta(puntos.slice(-MAX_PUNTOS_RUTA))
    ultimoPuntoRuta.current = puntos[puntos.length - 1] || null
    setMarcasGuardadas(aMarcas(incidentes))
    setMarcasEn(Date.now())
    setCargadoEn(Date.now())
  }, [])

  // Vuelve a leer del servidor los eventos del viaje en curso para marcarlos en el mapa.
  // No depende del aviso en vivo: si la conexión en vivo se cortó, el punto igual aparece.
  const refrescarMarcas = useCallback(async () => {
    const rec = recorridoRef.current
    if (!rec) return
    const incidentes = await leerJson(`/recorridos/${rec.id}/incidentes-mapa`).catch(() => null)
    if (!Array.isArray(incidentes) || recorridoRef.current?.id !== rec.id) return
    setMarcasGuardadas(aMarcas(incidentes))
    setMarcasEn(Date.now())
  }, [])

  const mantenerPantalla = useCallback(async () => {
    try {
      if ('wakeLock' in navigator && document.visibilityState === 'visible') {
        wakeLock.current = await navigator.wakeLock.request('screen')
      }
    } catch {
      // Solo significa que la pantalla se puede apagar.
    }
  }, [])

  const enviar = useCallback(async (cuerpo, { evento = false } = {}) => {
    const rec = recorridoRef.current
    if (!rec) return
    try {
      await leerJson('/lecturas', { method: 'POST', body: JSON.stringify({ recorrido_id: rec.id, ...cuerpo }) })
      setEnviadas((n) => n + 1)
      if (evento) setTimeout(() => refrescarMarcas(), ESPERA_REFRESCAR_MARCAS_MS)
      if (cuerpo.imagen) {
        setFotos((n) => n + 1)
        setUltimaFoto(cuerpo.imagen)
      }
    } catch {
      setFallidas((n) => n + 1)
    }
  }, [refrescarMarcas])

  useEffect(() => {
    if (!activo) return undefined
    const id = setInterval(() => refrescarMarcas(), INTERVALO_MARCAS_MS)
    return () => clearInterval(id)
  }, [activo, refrescarMarcas])

  // ---- Cámaras (US-05): el permiso se pide una sola vez, al iniciar el viaje ----
  // La cámara del conductor queda encendida en baja resolución todo el viaje (camaraViaje.js) y cada
  // foto se copia de ella; la de la vía se agrega solo si el permiso quedó guardado en el navegador.
  useEffect(() => { camaraLista.current = camara === 'lista' || camara === 'tomando' }, [camara])

  const prepararCamara = useCallback(async (conToque) => {
    if (conToque) {
      try {
        await encenderCamaraViaje(videoCamara.current)
        setCamara('lista')
      } catch (e) {
        setCamara(e.motivo || 'error')
      }
      return
    }
    // Viaje retomado sin toque: solo se enciende si el permiso ya está guardado (así no pregunta).
    const p = await permisoCamara()
    if (p === 'granted') {
      try {
        await encenderCamaraViaje(videoCamara.current)
        setCamara('lista')
      } catch (e) {
        setCamara(e.motivo || 'error')
      }
      return
    }
    setCamara(p === 'denied' ? 'denegada' : 'preguntar')
  }, [])

  const apagarCamara = useCallback(() => { apagarCamaraViaje(); setCamara('pendiente') }, [])
  useEffect(() => () => apagarCamaraViaje(), []) // al salir de la pantalla se apaga

  // Promesa con la foto del momento (o null si no hay permiso o la cámara falla).
  const tomarFoto = useCallback(async () => {
    if (!camaraLista.current || !videoCamara.current) return null
    setCamara('tomando')
    try {
      const foto = await tomarFotoRapida(videoCamara.current, lienzoCamara.current || undefined)
      setCamara(activoRef.current ? 'lista' : 'pendiente')
      return foto
    } catch (e) {
      setCamara(e.motivo || 'error')
      return null
    }
  }, [])

  // ---- Acelerómetro: frenadas y aceleraciones bruscas ----
  const alEventoSensor = useCallback((magnitud) => {
    // La cámara se enciende ya, en el instante del evento; el envío espera a que el GPS lo confirme.
    const foto = tomarFoto()
    // Se espera un momento para que el GPS refleje el cambio de velocidad.
    setTimeout(async () => {
      if (!activoRef.current || !anterior.current) return
      const vKmh = anterior.current.v * 3.6
      if (vKmh < VELOCIDAD_MINIMA_KMH) return // detenido: fue el teléfono, no el vehículo
      const cambio = tendenciaVelocidad(historialV.current)
      let signo = 0
      if (cambio <= -0.5) signo = -1      // la velocidad bajó: frenada
      else if (cambio >= 0.5) signo = 1   // la velocidad subió: aceleración repentina
      if (!signo) return                  // curva o bache: no se reporta
      const [lat, lng] = anterior.current.punto
      setEventos((n) => n + 1)
      const imagen = await conLimite(foto, ESPERA_FOTO_MS)
      enviar({ velocidad: Math.round(vKmh * 10) / 10, aceleracion: signo * magnitud, lat, lng, ...(imagen ? { imagen } : {}) }, { evento: true })
    }, ESPERA_CONFIRMAR_MS)
  }, [enviar, tomarFoto])

  useEffect(() => {
    alMovimientoRef.current = (e) => {
      const r = detector.current?.muestra(leerMovimiento(e))
      if (!r) return
      if (!sensorActivo.current) { sensorActivo.current = true; setSensor('acelerometro') }
      const ahora = performance.now()
      if (ahora - ultimaFuerzaPintada.current > 250) { ultimaFuerzaPintada.current = ahora; setFuerza(r.horizontal) }
      if (r.evento) alEventoSensor(r.evento.magnitud)
    }
  }, [alEventoSensor])

  const escucharMovimiento = useCallback((e) => alMovimientoRef.current?.(e), [])

  const encenderSensor = useCallback((permiso) => {
    // Siempre se escucha: algunos navegadores responden «denegado» y aun así envían
    // los datos. El estado pasa a «acelerómetro» con la primera lectura real del sensor.
    window.removeEventListener('devicemotion', escucharMovimiento)
    detector.current = crearDetector({ esperaMs: ESPERA_ENTRE_EVENTOS_MS })
    sensorActivo.current = false
    setSensor(permiso === 'denegado' ? 'denegado' : 'solo_gps')
    window.addEventListener('devicemotion', escucharMovimiento)
  }, [escucharMovimiento])

  const apagarSensor = useCallback(() => {
    window.removeEventListener('devicemotion', escucharMovimiento)
    sensorActivo.current = false
    setFuerza(0)
  }, [escucharMovimiento])

  const activar = useCallback((rec, permiso) => {
    recorridoRef.current = rec
    encenderSensor(permiso) // primero el sensor, para que las lecturas usen el acelerómetro
    activoRef.current = true
    setActivo(true)
    guardarActivo(rec.id)
    mantenerPantalla()
  }, [encenderSensor, mantenerPantalla])

  // Al abrir: ¿hay un viaje en curso? Se recupera su ruta y, si estaba activo, se retoma solo.
  useEffect(() => {
    let vigente = true
    leerJson('/viajes/actual')
      .then(async (r) => {
        if (!vigente) return
        const rec = r.recorrido || null
        setRecorrido(rec)
        if (!rec) { guardarActivo(null); return }
        await cargarViaje(rec)
        if (vigente && leerActivo() === rec.id) {
          activar(rec, 'permitido')
          prepararCamara(false)
          setInfo('Retomamos tu viaje donde iba. Si cambiaste de aplicación, el tramo en que la pantalla estuvo fuera no quedó registrado.')
        }
      })
      .catch((e) => setError(e.message))
      .finally(() => { if (vigente) setCargando(false) })
    return () => { vigente = false }
  }, [cargarViaje, activar, prepararCamara])

  // Al volver a la pantalla: se reactiva el bloqueo de pantalla, se avisa del hueco y se sincroniza la ruta.
  useEffect(() => {
    const alCambiar = () => {
      if (document.visibilityState === 'hidden') {
        ocultoDesde.current = Date.now()
        return
      }
      if (!activoRef.current) return
      mantenerPantalla()
      const fuera = ocultoDesde.current ? Date.now() - ocultoDesde.current : 0
      ocultoDesde.current = null
      if (fuera >= AUSENCIA_AVISO_MS) {
        const min = Math.max(1, Math.round(fuera / 60000))
        setInfo(`Estuviste fuera de esta pantalla cerca de ${min} min: en ese tiempo el navegador no deja registrar la ubicación. Mantén «Mi viaje» abierta hasta finalizar.`)
        cargarViaje(recorridoRef.current)
      }
    }
    document.addEventListener('visibilitychange', alCambiar)
    return () => document.removeEventListener('visibilitychange', alCambiar)
  }, [mantenerPantalla, cargarViaje])

  // Alertas en vivo: vibrar y mostrar la más reciente en grande.
  const alertasEnVivo = items.filter((i) => i.origen === 'en_vivo')
  const ultima = alertasEnVivo[0]
  useEffect(() => {
    if (!ultima || ultima.clave === ultimaAlertaVista.current) return
    ultimaAlertaVista.current = ultima.clave
    setAlertaVisible(ultima)
    if (navigator.vibrate) navigator.vibrate(ultima.severidad === 'grave' ? [300, 120, 300, 120, 300] : [250])
    const t = setTimeout(() => setAlertaVisible(null), 8000)
    return () => clearTimeout(t)
  }, [ultima])

  // Marcas del mapa: las guardadas en el servidor + las alertas en vivo que llegaron después de leerlas.
  const idsGuardados = new Set(marcasGuardadas.map((m) => m.id))
  const marcas = [
    ...marcasGuardadas,
    ...alertasEnVivo
      .filter((a) => recorrido && a.recorrido_id === recorrido.id && Number.isFinite(a.lat) && Number.isFinite(a.lng)
        && a.cuando?.getTime?.() > marcasEn && !idsGuardados.has(a.incidente_id))
      .map((a) => ({ clave: a.clave, lat: a.lat, lng: a.lng, tipo: a.tipo, nivel: NIVEL_DE_SEVERIDAD[a.severidad] || 'bajo', cuando: a.cuando })),
  ].sort((a, b) => b.cuando - a.cuando)

  // ---- GPS: se enciende al abrir la pantalla para mostrar dónde estás ----
  const alMoverse = useCallback((pos) => {
    const { latitude, longitude, accuracy, speed } = pos.coords
    const t = pos.timestamp || Date.now()
    const prev = anterior.current
    const crudo = [latitude, longitude]

    const gpsDaVelocidad = Number.isFinite(speed) && speed !== null
    let v = gpsDaVelocidad ? speed : 0
    let a = 0
    if (prev) {
      const dt = (t - prev.t) / 1000
      if (dt > 0.3) {
        if (!gpsDaVelocidad) v = distanciaMetros(prev.punto, crudo) / dt
        if (accuracy <= PRECISION_MAXIMA_M && prev.precision <= PRECISION_MAXIMA_M) {
          a = (v - prev.v) / dt
          if (Math.abs(a) > 15) a = 0 // salto imposible: ruido del GPS
        }
      }
    }

    // Posición filtrada y suavizada (las lecturas de más de 50 m de error no mueven la ruta).
    const f = filtro.current.procesar({ lat: latitude, lng: longitude, precision: accuracy, velocidad: v, t })
    const punto = [f.lat, f.lng]
    anterior.current = { punto, t, v, precision: accuracy }
    historialV.current = [...historialV.current.filter((h) => t - h.t < 6000), { t, v }]

    setPosicion(punto)
    setPrecision(Math.round(accuracy))
    setVelocidad(Math.round(v * 3.6))
    setAviso(f.util ? '' : `Señal GPS débil (±${Math.round(accuracy)} m): esperando una ubicación más precisa…`)

    if (t - ultimaDireccion.current >= INTERVALO_DIRECCION_MS) {
      ultimaDireccion.current = t
      direccionDe(punto).then((d) => { if (d) setDireccion(d) }).catch(() => {})
    }

    if (!activoRef.current) return
    if (f.util && agregaPunto(ultimoPuntoRuta.current, punto, accuracy, v)) {
      ultimoPuntoRuta.current = punto
      setRuta((r) => (r.length >= MAX_PUNTOS_RUTA ? [...r.slice(-MAX_PUNTOS_RUTA + 1), punto] : [...r, punto]))
    }
    // Mientras se toma la foto de un evento, las lecturas siguientes esperan: así la del evento
    // llega primero al servidor (el exceso de velocidad se registra en la primera lectura que pasa el límite).
    if (esperandoFoto.current) return
    if (t - ultimoEnvio.current >= INTERVALO_ENVIO_MS) {
      ultimoEnvio.current = t
      // Con acelerómetro, las frenadas se envían como evento aparte (más precisas que el GPS).
      // Solo con GPS: una misma frenada dura varios segundos; se reporta una vez cada 5 s.
      let aEnviar = sensorActivo.current ? 0 : Math.round(a * 100) / 100
      let esEvento = false
      if (Math.abs(aEnviar) >= UMBRAL_EVENTO_GPS) {
        if (t - ultimoEventoGps.current < ESPERA_ENTRE_EVENTOS_MS) aEnviar = 0
        else { ultimoEventoGps.current = t; esEvento = true }
      }
      // Exceso de velocidad: foto cuando el conductor PASA el límite (igual que la alerta del servidor).
      const kmh = v * 3.6
      const encima = kmh > limiteVelocidad.current
      if (encima && !encimaDelLimite.current) esEvento = true
      encimaDelLimite.current = encima
      const lectura = {
        velocidad: Math.round(kmh * 10) / 10, // km/h
        aceleracion: aEnviar, // m/s²
        // Una ubicación imprecisa no se guarda: la velocidad sí. Un evento sí lleva ubicación:
        // la última buena de la ruta, para poder marcarlo en el mapa.
        ...(f.util ? { lat: f.lat, lng: f.lng }
          : esEvento && ultimoPuntoRuta.current ? { lat: ultimoPuntoRuta.current[0], lng: ultimoPuntoRuta.current[1] } : {}),
      }
      // Un evento espera la foto (≈ 1 s) para que viaje con él; las demás lecturas salen de una vez.
      if (esEvento) {
        esperandoFoto.current = true
        conLimite(tomarFoto(), ESPERA_FOTO_MS)
          .then((imagen) => enviar({ ...lectura, ...(imagen ? { imagen } : {}) }, { evento: true }))
          .finally(() => { esperandoFoto.current = false })
      } else {
        enviar(lectura)
      }
    }
  }, [enviar, tomarFoto])

  useEffect(() => {
    if (sinGps || inseguro) return undefined
    watchId.current = navigator.geolocation.watchPosition(
      alMoverse,
      (e) => setAviso(mensajeErrorGps(e)),
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 }
    )
    return () => {
      if (watchId.current !== null) navigator.geolocation.clearWatch(watchId.current)
      watchId.current = null
    }
  }, [alMoverse, sinGps, inseguro])

  useEffect(() => () => {
    window.removeEventListener('devicemotion', escucharMovimiento)
    wakeLock.current?.release?.().catch(() => {})
  }, [escucharMovimiento])

  // ---- Iniciar / finalizar ----
  const iniciar = async () => {
    setError('')
    setInfo('')
    // iPhone: el permiso del sensor y el de la cámara se piden en el mismo toque del botón.
    const permiso = pedirPermisoMovimiento()
    prepararCamara(true) // única vez que se pide el permiso: la cámara queda lista para todo el viaje
    try {
      const r = await leerJson('/viajes/iniciar', { method: 'POST', body: JSON.stringify(vehiculoId ? { vehiculo_id: vehiculoId } : {}) })
      setRecorrido(r.recorrido)
      if (r.retomado) {
        await cargarViaje(r.recorrido)
      } else {
        setRuta([]); setMarcasGuardadas([]); setCargadoEn(Date.now())
        ultimoPuntoRuta.current = null
        setEnviadas(0); setFallidas(0); setEventos(0); setFotos(0); setUltimaFoto(null)
        encimaDelLimite.current = false
      }
      activar(r.recorrido, await permiso)
    } catch (e) {
      apagarCamara()
      setError(e.message)
    }
  }

  const finalizar = async () => {
    setError('')
    setInfo('')
    activoRef.current = false
    setActivo(false)
    guardarActivo(null)
    apagarSensor()
    apagarCamara()
    wakeLock.current?.release?.().catch(() => {})
    wakeLock.current = null
    try {
      await leerJson(`/viajes/${recorrido.id}/finalizar`, { method: 'POST' })
      setRecorrido(null)
      setSensor('pendiente')
      setInfo('Viaje guardado. Puedes verlo en «Mis viajes».')
    } catch (e) {
      setError(e.message)
    }
  }

  // iPhone: si el viaje se retomó solo, el sensor necesita un toque para volver a dar permiso.
  const reactivarSensor = async () => {
    encenderSensor(await pedirPermisoMovimiento())
  }

  const probarAlerta = async () => {
    if (!posicion) return
    const lectura = { velocidad, aceleracion: -6.5, lat: posicion[0], lng: posicion[1] }
    const imagen = await conLimite(tomarFoto(), ESPERA_FOTO_MS)
    enviar({ ...lectura, ...(imagen ? { imagen } : {}) }, { evento: true })
  }

  if (cargando) return <div className="empty">Cargando…</div>

  return (
    <div className="viaje">
      {(sinGps || inseguro) && (
        <div className="errorbox" role="alert" style={{ margin: '0 0 12px' }}>
          {sinGps
            ? 'Este navegador no permite usar la ubicación.'
            : 'El GPS solo funciona si la página se abre con https:// (o en localhost). Abre la dirección segura del dashboard.'}
        </div>
      )}
      {error && <div className="errorbox" role="alert" style={{ margin: '0 0 12px' }}>{error}</div>}
      {aviso && <div className="errorbox" role="status" style={{ margin: '0 0 12px' }}>{aviso}</div>}
      {info && <div className="okbox" role="status" style={{ margin: '0 0 12px' }} onClick={() => setInfo('')}>{info}</div>}

      {alertaVisible && (
        <div className={`viaje-alerta ${alertaVisible.severidad}`} role="alert" onClick={() => setAlertaVisible(null)}>
          <b>{alertaVisible.titulo}</b>
          <span>{alertaVisible.mensaje}</span>
        </div>
      )}

      <div className="viaje-ubicacion" aria-live="polite">
        <span className={`live-dot ${posicion ? '' : 'off'}`} />
        {posicion
          ? <span><b>Estás en:</b> {direccion || `${posicion[0].toFixed(5)}, ${posicion[1].toFixed(5)}`}</span>
          : <span>Buscando tu ubicación…</span>}
      </div>

      <div className="viaje-estado">
        <div className="kpi">
          <div className="kpi-title">Velocidad</div>
          <div className="kpi-val">{posicion ? velocidad : '—'} <small>km/h</small></div>
        </div>
        <div className="kpi">
          <div className="kpi-title">Precisión GPS</div>
          <div className="kpi-val">{precision ?? '—'} <small>m</small></div>
        </div>
        <div className="kpi">
          <div className="kpi-title">Lecturas enviadas</div>
          <div className="kpi-val">{enviadas}{fallidas > 0 && <small className="viaje-fallas"> · {fallidas} fallidas</small>}</div>
        </div>
      </div>

      <div className="viaje-sensor">
        <span><b>Sensores:</b> {ETIQUETA_SENSOR[sensor]}</span>
        {activo && sensor === 'acelerometro' && (
          <span className="mono">Fuerza {fuerza.toFixed(1)} m/s² · {eventos} evento(s)</span>
        )}
        {activo && sensor !== 'acelerometro' && (
          <button type="button" className="login-link" style={{ padding: 0 }} onClick={reactivarSensor}>Activar sensor de movimiento</button>
        )}
      </div>

      <div className="viaje-camara">
        <div className="viaje-camara-texto">
          <span>
            <b>Cámara:</b> {activo ? (MENSAJE_CAMARA[camara] || MENSAJE_CAMARA.error) : MENSAJE_CAMARA.pendiente}
            {camara === 'tomando' && <span className="viaje-camara-rec" style={{ position: 'static', marginLeft: 6, display: 'inline-flex' }}><span className="live-dot" />FOTO</span>}
          </span>
          {activo && fotos > 0 && <span className="mono">{fotos} foto(s) enviada(s) al supervisor</span>}
          {activo && ['pendiente', 'preguntar', 'error', 'denegada'].includes(camara) && (
            <button type="button" className="login-link" style={{ padding: 0, textAlign: 'left' }} onClick={() => prepararCamara(true)}>Activar cámara</button>
          )}
        </div>
        {activo && ultimaFoto && <img className="viaje-camara-foto" src={ultimaFoto} alt="Última foto tomada en un evento" />}
      </div>
      {/* La cámara se enciende aquí solo un instante para cada foto: no se muestra en pantalla. */}
      <video ref={videoCamara} playsInline muted aria-hidden="true" style={{ position: 'fixed', width: 2, height: 2, opacity: 0, pointerEvents: 'none', left: 0, bottom: 0 }} />
      <canvas ref={lienzoCamara} style={{ display: 'none' }} />

      <MiVehiculo vehiculoId={vehiculoId} onCambiar={setVehiculoId} bloqueado={activo || Boolean(recorrido)} />

      <div className="viaje-acciones">
        {!activo ? (
          <button type="button" className="btn viaje-btn" onClick={iniciar} disabled={sinGps || inseguro}>
            {recorrido ? 'Continuar viaje' : 'Iniciar viaje'}
          </button>
        ) : (
          <button type="button" className="btn danger viaje-btn" onClick={finalizar}>Finalizar viaje</button>
        )}
        {activo && (
          <button type="button" className="btn secondary" onClick={probarAlerta} disabled={!posicion}>
            Probar alerta (simula una frenada brusca)
          </button>
        )}
      </div>

      <div className="panel viaje-mapa">
        <MapContainer center={posicion || CENTRO} zoom={posicion ? 16 : 13} style={{ height: '100%', width: '100%' }} scrollWheelZoom>
          <TileLayer
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            attribution='&copy; OpenStreetMap contributors'
          />
          {rutaDibujada.length > 1 && <Polyline positions={rutaDibujada} pathOptions={{ color: '#3dd68c', weight: 5 }} />}
          {/* «Estás aquí» va primero: los eventos ocurren donde estás y se dibujan encima, no debajo. */}
          {posicion && (
            <CircleMarker center={posicion} radius={10} pathOptions={{ color: '#fff', weight: 3, fillColor: '#3b82f6', fillOpacity: 1 }}>
              <Tooltip direction="top" offset={[0, -10]} permanent>Estás aquí</Tooltip>
            </CircleMarker>
          )}
          {marcas.map((m) => {
            const r = riesgoDe(m.nivel)
            return (
              <CircleMarker
                key={m.clave}
                center={[m.lat, m.lng]}
                radius={radioEvento(m.nivel, 9)}
                pathOptions={{ color: m.nivel === 'alto' ? '#111' : '#fff', weight: m.nivel === 'alto' ? 3 : 2, fillColor: colorEvento(m.tipo, m.nivel), fillOpacity: 1 }}
              >
                <Tooltip direction="top" offset={[0, -8]}>{etiquetaTipo(m.tipo)} · {r.etiqueta} · {formatearHora(m.cuando)}</Tooltip>
              </CircleMarker>
            )
          })}
          <SeguirPosicion posicion={posicion} seguir={activo} ruta={ruta} />
        </MapContainer>
      </div>

      <LeyendaEventos />

      <h3 className="sec">Eventos de este viaje ({marcas.length})</h3>
      {marcas.length > 0 && (
        <div className="viaje-conteo">
          {['alto', 'medio', 'bajo'].map((n) => {
            const total = marcas.filter((m) => (m.nivel || 'bajo') === n).length
            const r = riesgoDe(n)
            return <span key={n} className={`badge ${r.badge}`}>{total} {r.etiqueta.toLowerCase()}{total === 1 ? '' : 's'}</span>
          })}
        </div>
      )}
      <div className="panel">
        {marcas.length === 0 && <div className="empty">Sin eventos. Conduce con cuidado.</div>}
        {marcas.slice(0, 20).map((m) => {
          const r = riesgoDe(m.nivel)
          return (
            <div key={m.clave} className="viaje-fila">
              <i className="punto-evento" style={{ background: colorEvento(m.tipo, m.nivel) }} />
              <span className={`badge ${r.badge}`}>{r.etiqueta}</span>
              <span>{etiquetaTipo(m.tipo)}</span>
              <span className="mono">{formatearHora(m.cuando)}</span>
            </div>
          )
        })}
      </div>
      <p className="field-hint" style={{ marginTop: 10 }}>
        Pon el teléfono fijo en un soporte del vehículo, con la pantalla hacia ti y la cámara trasera libre, mirando la vía, y mantén esta pantalla abierta: si cambias de aplicación o bloqueas el teléfono, el navegador deja de leer la ubicación, los sensores y la cámara hasta que vuelvas. El viaje no se pierde: al volver, sigue donde iba. Las cámaras no graban video ni quedan encendidas: en cada evento (frenada brusca, aceleración repentina o exceso de velocidad) se toma una foto tuya con la cámara delantera y otra de la vía con la trasera, y se apagan.
      </p>
    </div>
  )
}
