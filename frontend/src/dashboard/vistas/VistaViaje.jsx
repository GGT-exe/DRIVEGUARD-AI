import { useCallback, useEffect, useRef, useState } from 'react'
import { CircleMarker, MapContainer, Polyline, TileLayer, Tooltip, useMap } from 'react-leaflet'
import 'leaflet/dist/leaflet.css'
import { leerJson, formatearHora } from '../datos'
import { useNotificaciones } from '../contextoNotificaciones'
import { crearDetector, leerMovimiento, pedirPermisoMovimiento } from '../detectorMovimiento'

// Mi viaje — US-02 y US-03 con el celular real (antes solo con el simulador).
//  - GPS del teléfono (Geolocation del navegador): posición, calles en el mapa, ruta y velocidad.
//  - Acelerómetro del teléfono (DeviceMotion del navegador): frenadas y aceleraciones bruscas.
//  - Las lecturas van al backend cada segundo; las alertas vuelven en vivo por Socket.io.
// No necesita aplicaciones ni APIs de pago: el mapa es OpenStreetMap.

const CENTRO = [8.2356, -73.3561] // Ocaña, mientras llega la primera ubicación
const INTERVALO_ENVIO_MS = 1000
const PRECISION_MAXIMA_M = 30   // con peor precisión no se usa el GPS para calcular aceleración
const MAX_PUNTOS_RUTA = 2000
const VELOCIDAD_MINIMA_KMH = 8  // detenido: los movimientos son del teléfono en la mano, no del vehículo
const ESPERA_CONFIRMAR_MS = 1500 // el GPS informa la velocidad con ~1 s de retraso
const INTERVALO_DIRECCION_MS = 60000
const UMBRAL_EVENTO_GPS = 3          // m/s²: desde aquí el backend lo cuenta como frenada o arranque
const ESPERA_ENTRE_EVENTOS_MS = 5000

function distanciaMetros([lat1, lng1], [lat2, lng2]) {
  const R = 6371000
  const rad = (g) => (g * Math.PI) / 180
  const dLat = rad(lat2 - lat1)
  const dLng = rad(lng2 - lng1)
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(a))
}

// Cambio de velocidad (m/s) en los últimos ~3 s según el GPS: negativo = frenó, positivo = aceleró.
function tendenciaVelocidad(historial) {
  if (historial.length < 2) return 0
  const ultimo = historial[historial.length - 1]
  const base = historial.find((x) => ultimo.t - x.t <= 3000) || historial[0]
  return ultimo.v - base.v
}

// Centra el mapa en la primera ubicación y, durante el viaje, sigue al conductor.
function SeguirPosicion({ posicion, seguir }) {
  const mapa = useMap()
  const centrado = useRef(false)
  useEffect(() => {
    if (!posicion) return
    if (seguir || !centrado.current) {
      mapa.setView(posicion, Math.max(mapa.getZoom(), 16), { animate: centrado.current })
      centrado.current = true
    }
  }, [posicion, seguir, mapa])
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
  solo_gps: 'Solo GPS (este navegador no entrega el acelerómetro)',
  denegado: 'Solo GPS (no se dio permiso al sensor de movimiento)',
}

export default function VistaViaje() {
  const { items } = useNotificaciones()
  const [recorrido, setRecorrido] = useState(null)
  const [activo, setActivo] = useState(false)
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState('')
  const [aviso, setAviso] = useState('')
  const [posicion, setPosicion] = useState(null)
  const [precision, setPrecision] = useState(null)
  const [direccion, setDireccion] = useState('')
  const [velocidad, setVelocidad] = useState(0)
  const [ruta, setRuta] = useState([])
  const [enviadas, setEnviadas] = useState(0)
  const [fallidas, setFallidas] = useState(0)
  const [alertaVisible, setAlertaVisible] = useState(null)
  const [sensor, setSensor] = useState('pendiente')
  const [fuerza, setFuerza] = useState(0)
  const [eventos, setEventos] = useState(0)

  const watchId = useRef(null)
  const activoRef = useRef(false)
  const recorridoRef = useRef(null)
  const anterior = useRef(null)      // { punto, t, v (m/s), precision }
  const historialV = useRef([])      // [{ t, v }] últimos segundos, para saber si frena o acelera
  const ultimoEnvio = useRef(0)
  const ultimoEventoGps = useRef(-Infinity)
  const ultimaDireccion = useRef(0)
  const wakeLock = useRef(null)
  const ultimaAlertaVista = useRef(null)
  const detector = useRef(null)
  const sensorActivo = useRef(false)
  const ultimaFuerzaPintada = useRef(0)
  const alMovimientoRef = useRef(null)

  useEffect(() => { recorridoRef.current = recorrido }, [recorrido])

  const sinGps = typeof navigator === 'undefined' || !('geolocation' in navigator)
  const inseguro = typeof window !== 'undefined' && !window.isSecureContext

  // ¿Hay un viaje abierto (por ejemplo, si se recargó la página)?
  useEffect(() => {
    leerJson('/viajes/actual')
      .then((r) => setRecorrido(r.recorrido || null))
      .catch((e) => setError(e.message))
      .finally(() => setCargando(false))
  }, [])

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

  const mantenerPantalla = useCallback(async () => {
    try {
      if ('wakeLock' in navigator && document.visibilityState === 'visible') {
        wakeLock.current = await navigator.wakeLock.request('screen')
      }
    } catch {
      // Solo significa que la pantalla se puede apagar.
    }
  }, [])

  useEffect(() => {
    const alVolver = () => { if (activoRef.current) mantenerPantalla() }
    document.addEventListener('visibilitychange', alVolver)
    return () => document.removeEventListener('visibilitychange', alVolver)
  }, [mantenerPantalla])

  const enviar = useCallback(async (cuerpo) => {
    const rec = recorridoRef.current
    if (!rec) return
    try {
      await leerJson('/lecturas', { method: 'POST', body: JSON.stringify({ recorrido_id: rec.id, ...cuerpo }) })
      setEnviadas((n) => n + 1)
    } catch {
      setFallidas((n) => n + 1)
    }
  }, [])

  // ---- GPS: se enciende al abrir la pantalla para mostrar dónde estás ----
  const alMoverse = useCallback((pos) => {
    const { latitude, longitude, accuracy, speed } = pos.coords
    const punto = [latitude, longitude]
    const t = pos.timestamp || Date.now()
    const prev = anterior.current

    const gpsDaVelocidad = Number.isFinite(speed) && speed !== null
    let v = gpsDaVelocidad ? speed : 0
    let a = 0
    if (prev) {
      const dt = (t - prev.t) / 1000
      if (dt > 0.3) {
        if (!gpsDaVelocidad) v = distanciaMetros(prev.punto, punto) / dt
        if (accuracy <= PRECISION_MAXIMA_M && prev.precision <= PRECISION_MAXIMA_M) {
          a = (v - prev.v) / dt
          if (Math.abs(a) > 15) a = 0 // salto imposible: ruido del GPS
        }
      }
    }
    anterior.current = { punto, t, v, precision: accuracy }
    historialV.current = [...historialV.current.filter((h) => t - h.t < 6000), { t, v }]

    setPosicion(punto)
    setPrecision(Math.round(accuracy))
    setVelocidad(Math.round(v * 3.6))
    setAviso('')

    if (t - ultimaDireccion.current >= INTERVALO_DIRECCION_MS) {
      ultimaDireccion.current = t
      direccionDe(punto).then((d) => { if (d) setDireccion(d) }).catch(() => {})
    }

    if (!activoRef.current) return
    setRuta((r) => (r.length >= MAX_PUNTOS_RUTA ? [...r.slice(-MAX_PUNTOS_RUTA + 1), punto] : [...r, punto]))
    if (t - ultimoEnvio.current >= INTERVALO_ENVIO_MS) {
      ultimoEnvio.current = t
      // Con acelerómetro, las frenadas se envían como evento aparte (más precisas que el GPS).
      // Solo con GPS: una misma frenada dura varios segundos; se reporta una vez cada 5 s.
      let aEnviar = sensorActivo.current ? 0 : Math.round(a * 100) / 100
      if (Math.abs(aEnviar) >= UMBRAL_EVENTO_GPS) {
        if (t - ultimoEventoGps.current < ESPERA_ENTRE_EVENTOS_MS) aEnviar = 0
        else ultimoEventoGps.current = t
      }
      enviar({
        velocidad: Math.round(v * 3.6 * 10) / 10, // km/h
        aceleracion: aEnviar, // m/s²
        lat: latitude,
        lng: longitude,
      })
    }
  }, [enviar])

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

  // ---- Acelerómetro: frenadas y aceleraciones bruscas ----
  const alEventoSensor = useCallback((magnitud) => {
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
      enviar({ velocidad: Math.round(vKmh * 10) / 10, aceleracion: signo * magnitud, lat, lng })
    }, ESPERA_CONFIRMAR_MS)
  }, [enviar])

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
    detector.current = crearDetector()
    sensorActivo.current = false
    setSensor(permiso === 'denegado' ? 'denegado' : 'solo_gps')
    window.addEventListener('devicemotion', escucharMovimiento)
  }, [escucharMovimiento])

  const apagarSensor = useCallback(() => {
    window.removeEventListener('devicemotion', escucharMovimiento)
    sensorActivo.current = false
    setFuerza(0)
  }, [escucharMovimiento])

  useEffect(() => () => {
    window.removeEventListener('devicemotion', escucharMovimiento)
    wakeLock.current?.release?.().catch(() => {})
  }, [escucharMovimiento])

  // ---- Iniciar / finalizar ----
  const iniciar = async () => {
    setError('')
    // iPhone: el permiso del sensor se pide en el mismo toque del botón.
    const permiso = pedirPermisoMovimiento()
    try {
      const r = await leerJson('/viajes/iniciar', { method: 'POST' })
      recorridoRef.current = r.recorrido
      setRecorrido(r.recorrido)
      if (!r.retomado) { setRuta([]); setEnviadas(0); setFallidas(0); setEventos(0) }
      encenderSensor(await permiso) // primero el sensor, para que las lecturas usen el acelerómetro
      activoRef.current = true
      setActivo(true)
      mantenerPantalla()
    } catch (e) {
      setError(e.message)
    }
  }

  const finalizar = async () => {
    setError('')
    activoRef.current = false
    setActivo(false)
    apagarSensor()
    wakeLock.current?.release?.().catch(() => {})
    wakeLock.current = null
    try {
      await leerJson(`/viajes/${recorrido.id}/finalizar`, { method: 'POST' })
      setRecorrido(null)
      setSensor('pendiente')
    } catch (e) {
      setError(e.message)
    }
  }

  const probarAlerta = () => {
    if (!posicion) return
    enviar({ velocidad, aceleracion: -6.5, lat: posicion[0], lng: posicion[1] })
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
      </div>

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
          {posicion && (
            <CircleMarker center={posicion} radius={10} pathOptions={{ color: '#fff', weight: 3, fillColor: '#3b82f6', fillOpacity: 1 }}>
              <Tooltip direction="top" offset={[0, -10]} permanent>Estás aquí</Tooltip>
            </CircleMarker>
          )}
          <SeguirPosicion posicion={posicion} seguir={activo} />
        </MapContainer>
      </div>

      <h3 className="sec">Alertas de este viaje ({alertasEnVivo.length})</h3>
      <div className="panel">
        {alertasEnVivo.length === 0 && <div className="empty">Sin alertas. Conduce con cuidado.</div>}
        {alertasEnVivo.slice(0, 10).map((a) => (
          <div key={a.clave} className="viaje-fila">
            <span className={`badge ${a.severidad === 'grave' ? 'bad' : a.severidad === 'moderado' ? 'warn' : 'ok'}`}>{a.severidad}</span>
            <span>{a.mensaje}</span>
            <span className="mono">{formatearHora(a.cuando)}</span>
          </div>
        ))}
      </div>
      <p className="field-hint" style={{ marginTop: 10 }}>
        Pon el teléfono fijo en un soporte del vehículo y mantén esta pantalla abierta: si cambias de aplicación o bloqueas el teléfono, el navegador deja de enviar la ubicación y los sensores.
      </p>
    </div>
  )
}
