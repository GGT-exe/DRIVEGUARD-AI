// Conductores en vivo: dónde va cada conductor con un viaje abierto, actualizado cada 10 s.
// Se puede elegir un conductor para seguirlo en el mapa con el tramo reciente de su ruta.
// Lo ven el supervisor, el gerente y el administrador (con flota asignada, solo su flota).
import { useEffect, useMemo, useRef, useState } from 'react'
import { CircleMarker, MapContainer, Polyline, TileLayer, Tooltip, useMap } from 'react-leaflet'
import 'leaflet/dist/leaflet.css'
import { leerJson, formatearHora } from './datos'

const CENTRO = [8.2356, -73.3561] // Ocaña, mientras no haya conductores en viaje
const CADA_MS = 10000
const ESTADO = {
  en_movimiento: { texto: 'En vivo', color: '#3DD68C' },
  sin_senal: { texto: 'Sin señal', color: '#F5A623' },
  sin_ubicacion: { texto: 'Sin ubicación todavía', color: '#8B94A3' },
}

function hace(segundos) {
  if (segundos == null) return '—'
  if (segundos < 60) return `hace ${segundos} s`
  const min = Math.round(segundos / 60)
  return min < 60 ? `hace ${min} min` : `hace ${Math.floor(min / 60)} h ${min % 60} min`
}

// Encuadra a todos los conductores; con uno elegido, lo sigue (sin cambiar el zoom que puso el usuario).
function Encuadre({ puntos, seguido }) {
  const mapa = useMap()
  const yaEncuadrado = useRef('')
  const clave = puntos.map((p) => p.join(',')).join(';')
  useEffect(() => {
    if (seguido) {
      mapa.setView(seguido, Math.max(mapa.getZoom(), 15), { animate: true })
      return
    }
    if (!puntos.length || yaEncuadrado.current === clave) return
    yaEncuadrado.current = clave
    if (puntos.length === 1) mapa.setView(puntos[0], 15)
    else mapa.fitBounds(puntos, { padding: [40, 40], maxZoom: 16 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clave, seguido?.[0], seguido?.[1], mapa])
  return null
}

export default function MapaEnVivo() {
  const [datos, setDatos] = useState(null)
  const [error, setError] = useState('')
  const [elegido, setElegido] = useState('') // conductor_id; '' = todos

  useEffect(() => {
    let vigente = true
    const cargar = () => leerJson('/flota/en-vivo')
      .then((r) => { if (vigente) { setDatos(r); setError('') } })
      .catch((e) => { if (vigente) setError(e.message) })
    cargar()
    const id = setInterval(cargar, CADA_MS)
    return () => { vigente = false; clearInterval(id) }
  }, [])

  const conductores = useMemo(() => datos?.conductores || [], [datos])
  const visibles = elegido ? conductores.filter((c) => c.conductor_id === elegido) : conductores
  const conUbicacion = visibles.filter((c) => c.ultima)
  const puntos = conUbicacion.map((c) => [c.ultima.lat, c.ultima.lng])
  const seguido = elegido && conUbicacion[0] ? [conUbicacion[0].ultima.lat, conUbicacion[0].ultima.lng] : null
  // Si el conductor elegido terminó su viaje, se vuelve a «todos».
  const sigueEnViaje = !elegido || conductores.some((c) => c.conductor_id === elegido)

  return (
    <section className="envivo">
      <div className="envivo-cabecera">
        <h3 className="sec" style={{ margin: 0 }}>Conductores en vivo</h3>
        <label className="field envivo-selector">Conductor
          <select className="select" value={sigueEnViaje ? elegido : ''} onChange={(e) => setElegido(e.target.value)}>
            <option value="">Todos los que están en viaje ({conductores.length})</option>
            {conductores.map((c) => (
              <option key={c.conductor_id} value={c.conductor_id}>{c.conductor}{c.vehiculo ? ` · ${c.vehiculo}` : ''}</option>
            ))}
          </select>
        </label>
        <span className="field-hint">Se actualiza cada 10 s{datos?.generado ? ` · última: ${formatearHora(datos.generado)}` : ''}</span>
      </div>
      {error && <div className="errorbox" role="alert">{error}</div>}

      <div className="panel">
        <div className="mapbox" style={{ height: 380 }}>
          <MapContainer center={CENTRO} zoom={13} scrollWheelZoom={false} style={{ height: '100%', width: '100%' }}>
            <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" attribution='&copy; OpenStreetMap contributors' />
            <Encuadre puntos={puntos} seguido={seguido} />
            {visibles.map((c) => (c.ruta.length > 1 && (elegido || visibles.length <= 5) ? (
              <Polyline key={`r-${c.recorrido_id}`} positions={c.ruta} pathOptions={{ color: '#3DD68C', weight: 4, opacity: 0.8 }} />
            ) : null))}
            {conUbicacion.map((c) => (
              <CircleMarker
                key={c.recorrido_id}
                center={[c.ultima.lat, c.ultima.lng]}
                radius={elegido ? 11 : 9}
                pathOptions={{ color: '#12151A', weight: 2, fillColor: ESTADO[c.estado]?.color || '#3DD68C', fillOpacity: 1 }}
                eventHandlers={{ click: () => setElegido(c.conductor_id) }}
              >
                <Tooltip permanent direction="top" offset={[0, -8]}>
                  {c.conductor}{c.ultima.velocidad != null ? ` · ${Math.round(c.ultima.velocidad)} km/h` : ''}
                </Tooltip>
              </CircleMarker>
            ))}
          </MapContainer>
        </div>
      </div>

      {datos && conductores.length === 0 && (
        <div className="empty" style={{ marginTop: 10 }}>Ningún conductor tiene un viaje en curso. Cuando un conductor pulse «Iniciar viaje» en su celular, aparecerá aquí.</div>
      )}
      {conductores.length > 0 && (
        <div className="envivo-lista">
          {conductores.map((c) => {
            const e = ESTADO[c.estado] || ESTADO.en_movimiento
            return (
              <button type="button" key={c.recorrido_id} className={`envivo-tarjeta${elegido === c.conductor_id ? ' activa' : ''}`}
                onClick={() => setElegido(elegido === c.conductor_id ? '' : c.conductor_id)}>
                <span className="envivo-punto" style={{ background: e.color }} />
                <span className="envivo-texto">
                  <b>{c.conductor}</b>
                  <span>{c.vehiculo || 'Sin vehículo registrado'}</span>
                  <span>{e.texto} · {hace(c.segundos_desde_ultima)}{c.ultima?.velocidad != null ? ` · ${Math.round(c.ultima.velocidad)} km/h` : ''}</span>
                  <span>Viaje desde las {formatearHora(c.inicio)} · {c.incidentes} evento(s)</span>
                </span>
              </button>
            )
          })}
        </div>
      )}
    </section>
  )
}
