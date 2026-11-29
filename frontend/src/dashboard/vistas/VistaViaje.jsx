import { useCallback, useEffect, useRef, useState } from 'react'
import { CircleMarker, MapContainer, Polyline, TileLayer, Tooltip, useMap } from 'react-leaflet'
import 'leaflet/dist/leaflet.css'
import { leerJson, formatearHora, etiquetaTipo, riesgoDe } from '../datos'
import { useNotificaciones } from '../contextoNotificaciones'
import { crearDetector, leerMovimiento, pedirPermisoMovimiento } from '../detectorMovimiento'
import { agregaPunto, crearFiltroGps, distanciaMetros } from '../filtroGps'
import { abrirCamaraTrasera, camaraViva, cerrarCamara, fotoDe, MENSAJE_CAMARA } from '../camaraViaje'

// Mi viaje — US-02 y US-03 con el celular real (antes solo con el simulador).
//  - GPS del teléfono (Geolocation del navegador): posición, calles en el mapa, ruta y velocidad.
//    Las posiciones se filtran (se descartan las imprecisas) y se suavizan (filtro de Kalman).
//  - Acelerómetro del teléfono (DeviceMotion del navegador): frenadas y aceleraciones bruscas.
//  - Las lecturas van al backend cada segundo; las alertas vuelven en vivo por Socket.io y
//    se marcan en el mapa en el punto donde ocurrieron.
//  - El viaje se guarda en el servidor: si la página se recarga (por ejemplo, el celular la
//    descarta al cambiar de pestaña), la ruta y las marcas se recuperan y el viaje se retoma solo.
//  - US-05: la cámara trasera queda abierta durante el viaje y, en cada frenada o aceleración
//    brusca, toma una foto sola que viaja con la lectura; el supervisor la ve en «Cámara».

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

export default function VistaViaje() {
  const { items } = useNotificaciones()
  const [recorrido, setRecorrido] = useState(null)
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
  const streamCamara = useRef(null)
  const videoCamara = useRef(null)
  const lienzoCamara = useRef(null)
  const abriendoCamara = useRef(false)
  const camaraCancelada = useRef(false)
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
    setMarcasGuardadas((Array.isArray(incidentes) ? incidentes : [])
      .map((i) => ({ clave: `s-${i.id}`, lat: Number(i.lat), lng: Number(i.lng), tipo: i.tipo, nivel: i.nivel_riesgo, cuando: new Date(i.fecha) }))
      .filter((m) => Number.isFinite(m.lat) && Number.isFinite(m.lng)))
    setCargadoEn(Date.now())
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

  const enviar = useCallback(async (cuerpo) => {
    const rec = recorridoRef.current
    if (!rec) return
    try {
      await leerJson('/lecturas', { method: 'POST', body: JSON.stringify({ recorrido_id: rec.id, ...cuerpo }) })
      setEnviadas((n) => n + 1)
      if (cuerpo.imagen) {
        setFotos((n) => n + 1)
        setUltimaFoto(cuerpo.imagen)
      }
    } catch {
      setFallidas((n) => n + 1)
    }
  }, [])

  // ---- Cámara trasera (US-05): foto automática en cada evento ----
  const encenderCamara = useCallback(async () => {
    if (camaraViva(streamCamara.current) || abriendoCamara.current) return
    abriendoCamara.current = true
    camaraCancelada.current = false
    try {
      const stream = await abrirCamaraTrasera()
      // Si el viaje se finalizó mientras el navegador pedía permiso, no se deja la cámara encendida.
      if (camaraCancelada.current) { cerrarCamara(stream); return }
      cerrarCamara(streamCamara.current)
      streamCamara.current = stream
      setCamara('activa')
    } catch (e) {
      setCamara(e.motivo || 'error')
    } finally {
      abriendoCamara.current = false
    }
  }, [])

  const apagarCamara = useCallback(() => {
    camaraCancelada.current = true
    cerrarCamara(streamCamara.current)
    streamCamara.current = null
    setCamara('pendiente')
  }, [])

  // El <video> de la vista previa recibe el stream cuando la cámara queda activa.
  useEffect(() => {
    const video = videoCamara.current
    if (camara !== 'activa' || !video || !streamCamara.current) return
    if (video.srcObject !== streamCamara.current) video.srcObject = streamCamara.current
    video.play?.().catch(() => {})
  }, [camara, activo])

  // Foto del instante actual (o null si la cámara no está dando imagen).
  const tomarFoto = useCallback(() => {
    if (!camaraViva(streamCamara.current)) return null
    try {
      return fotoDe(videoCamara.current, lienzoCamara.current || undefined)
    } catch {
      return null
    }
  }, [])

  // ---- Acelerómetro: frenadas y aceleraciones bruscas ----
  const alEventoSensor = useCallback((magnitud) => {
    // La foto se toma en el instante del evento; el envío espera a que el GPS lo confirme.
    const foto = tomarFoto()
    // Se espera un momento para que el GPS refleje el cambio de velocidad.
    setTimeout(() => {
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
      enviar({ velocidad: Math.round(vKmh * 10) / 10, aceleracion: signo * magnitud, lat, lng, ...(foto ? { imagen: foto } : {}) })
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
    encenderCamara() // si ya se abrió con el botón, no hace nada
  }, [encenderSensor, mantenerPantalla, encenderCamara])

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
          setInfo('Retomamos tu viaje donde iba. Si cambiaste de aplicación, el tramo en que la pantalla estuvo fuera no quedó registrado.')
        }
      })
      .catch((e) => setError(e.message))
      .finally(() => { if (vigente) setCargando(false) })
    return () => { vigente = false }
  }, [cargarViaje, activar])

  // Al volver a la pantalla: se reactiva el bloqueo de pantalla, se avisa del hueco y se sincroniza la ruta.
  useEffect(() => {
    const alCambiar = () => {
      if (document.visibilityState === 'hidden') {
        ocultoDesde.current = Date.now()
        return
      }
      if (!activoRef.current) return
      mantenerPantalla()
      // Al bloquear el celular o cambiar de aplicación, el navegador suele cortar la cámara.
      if (!camaraViva(streamCamara.current)) encenderCamara()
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
  }, [mantenerPantalla, cargarViaje, encenderCamara])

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

  // Marcas del mapa: las guardadas en el servidor + las alertas que llegaron después de cargarlas.
  const marcas = [
    ...marcasGuardadas,
    ...alertasEnVivo
      .filter((a) => recorrido && a.recorrido_id === recorrido.id && Number.isFinite(a.lat) && Number.isFinite(a.lng) && a.cuando?.getTime?.() > cargadoEn)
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
    if (t - ultimoEnvio.current >= INTERVALO_ENVIO_MS) {
      ultimoEnvio.current = t
      // Con acelerómetro, las frenadas se envían como evento aparte (más precisas que el GPS).
      // Solo con GPS: una misma frenada dura varios segundos; se reporta una vez cada 5 s.
      let aEnviar = sensorActivo.current ? 0 : Math.round(a * 100) / 100
      let foto = null
      if (Math.abs(aEnviar) >= UMBRAL_EVENTO_GPS) {
        if (t - ultimoEventoGps.current < ESPERA_ENTRE_EVENTOS_MS) aEnviar = 0
        else { ultimoEventoGps.current = t; foto = tomarFoto() } // evento: va con foto
      }
      enviar({
        velocidad: Math.round(v * 3.6 * 10) / 10, // km/h
        aceleracion: aEnviar, // m/s²
        // Una ubicación imprecisa no se guarda: la velocidad sí.
        ...(f.util ? { lat: f.lat, lng: f.lng } : {}),
        ...(foto ? { imagen: foto } : {}),
      })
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

  // Al salir de «Mi viaje» (otra pestaña del dashboard) se apaga la cámara.
  useEffect(() => () => {
    camaraCancelada.current = true
    cerrarCamara(streamCamara.current)
    streamCamara.current = null
  }, [])

  // ---- Iniciar / finalizar ----
  const iniciar = async () => {
    setError('')
    setInfo('')
    // iPhone: el permiso del sensor y el de la cámara se piden en el mismo toque del botón.
    const permiso = pedirPermisoMovimiento()
    encenderCamara()
    try {
      const r = await leerJson('/viajes/iniciar', { method: 'POST' })
      setRecorrido(r.recorrido)
      if (r.retomado) {
        await cargarViaje(r.recorrido)
      } else {
        setRuta([]); setMarcasGuardadas([]); setCargadoEn(Date.now())
        ultimoPuntoRuta.current = null
        setEnviadas(0); setFallidas(0); setEventos(0); setFotos(0); setUltimaFoto(null)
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

  const probarAlerta = () => {
    if (!posicion) return
    const foto = tomarFoto()
    enviar({ velocidad, aceleracion: -6.5, lat: posicion[0], lng: posicion[1], ...(foto ? { imagen: foto } : {}) })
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
        {activo && camara === 'activa' && (
          <div className="viaje-camara-vista" aria-label="Vista previa de la cámara trasera">
            <video ref={videoCamara} autoPlay playsInline muted />
            <span className="viaje-camara-rec"><span className="live-dot" />REC</span>
          </div>
        )}
        <div className="viaje-camara-texto">
          <span><b>Cámara:</b> {activo ? (MENSAJE_CAMARA[camara] || MENSAJE_CAMARA.error) : MENSAJE_CAMARA.pendiente}</span>
          {activo && fotos > 0 && <span className="mono">{fotos} foto(s) enviada(s) al supervisor</span>}
          {activo && camara !== 'activa' && (
            <button type="button" className="login-link" style={{ padding: 0, textAlign: 'left' }} onClick={encenderCamara}>Activar cámara</button>
          )}
        </div>
        {activo && ultimaFoto && <img className="viaje-camara-foto" src={ultimaFoto} alt="Última foto tomada en un evento" />}
      </div>
      <canvas ref={lienzoCamara} style={{ display: 'none' }} />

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
          {ruta.length > 1 && <Polyline positions={ruta} pathOptions={{ color: '#3dd68c', weight: 5 }} />}
          {marcas.map((m) => {
            const r = riesgoDe(m.nivel)
            return (
              <CircleMarker key={m.clave} center={[m.lat, m.lng]} radius={9} pathOptions={{ color: '#fff', weight: 2, fillColor: r.color, fillOpacity: 1 }}>
                <Tooltip direction="top" offset={[0, -8]}>{etiquetaTipo(m.tipo)} · {r.etiqueta} · {formatearHora(m.cuando)}</Tooltip>
              </CircleMarker>
            )
          })}
          {posicion && (
            <CircleMarker center={posicion} radius={10} pathOptions={{ color: '#fff', weight: 3, fillColor: '#3b82f6', fillOpacity: 1 }}>
              <Tooltip direction="top" offset={[0, -10]} permanent>Estás aquí</Tooltip>
            </CircleMarker>
          )}
          <SeguirPosicion posicion={posicion} seguir={activo} ruta={ruta} />
        </MapContainer>
      </div>

      <h3 className="sec">Eventos de este viaje ({marcas.length})</h3>
      <div className="panel">
        {marcas.length === 0 && <div className="empty">Sin eventos. Conduce con cuidado.</div>}
        {marcas.slice(0, 20).map((m) => {
          const r = riesgoDe(m.nivel)
          return (
            <div key={m.clave} className="viaje-fila">
              <span className={`badge ${r.badge}`}>{r.etiqueta}</span>
              <span>{etiquetaTipo(m.tipo)}</span>
              <span className="mono">{formatearHora(m.cuando)}</span>
            </div>
          )
        })}
      </div>
      <p className="field-hint" style={{ marginTop: 10 }}>
        Pon el teléfono fijo en un soporte del vehículo, con la cámara trasera mirando hacia la vía, y mantén esta pantalla abierta: si cambias de aplicación o bloqueas el teléfono, el navegador deja de leer la ubicación, los sensores y la cámara hasta que vuelvas. El viaje no se pierde: al volver, sigue donde iba. La cámara no graba video: solo toma una foto en el momento de una frenada o aceleración brusca.
      </p>
    </div>
  )
}
