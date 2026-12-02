import { useEffect, useState } from 'react'
import { etiquetaTipo, formatearFechaHora, leerJson } from '../datos'
import { useCarga } from '../useCarga'
import MapaIncidentes from '../MapaIncidentes'
import { distanciaRutaKm } from '../filtroGps'
import { ajustarACalles } from '../ajusteCalles'

// «Mis viajes» — el conductor ve sus viajes guardados: la ruta completa en el mapa,
// dónde ocurrió cada frenada o exceso, la distancia, la duración y su nivel de seguridad.

function duracion(inicio, fin) {
  if (!inicio || !fin) return '—'
  const min = Math.max(0, Math.round((new Date(fin) - new Date(inicio)) / 60000))
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`
}

function resumenTipos(porTipo) {
  const partes = Object.entries(porTipo || {}).map(([t, n]) => `${n} ${etiquetaTipo(t).toLowerCase()}`)
  return partes.length ? partes.join(' · ') : 'Sin eventos'
}

export default function VistaMisViajes() {
  const viajes = useCarga(() => leerJson('/viajes?limite=50'), [])
  const [elegido, setElegido] = useState(null)
  const [detalle, setDetalle] = useState({ id: null, datos: null, nivel: null, error: '' })

  const lista = Array.isArray(viajes.datos) ? viajes.datos : []
  const seleccionado = elegido || lista[0]?.id || null

  useEffect(() => {
    if (!seleccionado) return undefined
    let vigente = true
    const viaje = lista.find((v) => v.id === seleccionado)
    Promise.all([
      leerJson(`/recorridos/${seleccionado}/gps`).catch(() => []),
      leerJson(`/recorridos/${seleccionado}/incidentes-mapa`).catch(() => []),
      leerJson(`/recorridos/${seleccionado}/nivel-seguridad`).catch(() => null),
    ]).then(([gps, incidentes, nivel]) => {
      if (!vigente) return
      const ruta = (Array.isArray(gps) ? gps : [])
        .map((p) => [Number(p.lat), Number(p.lng)])
        .filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b))
      const inc = (Array.isArray(incidentes) ? incidentes : []).map((i) => ({
        ...i,
        lat: i.lat === null ? null : Number(i.lat),
        lng: i.lng === null ? null : Number(i.lng),
        recorrido_id: seleccionado,
      }))
      const km = distanciaRutaKm((Array.isArray(gps) ? gps : []).map((p) => ({ lat: Number(p.lat), lng: Number(p.lng), timestamp: p.timestamp })))
      setDetalle({ id: seleccionado, datos: [{ recorrido: { id: seleccionado, ...viaje }, ruta, incidentes: inc }], nivel, km, error: '', calles: 'ajustando' })
      // Primero se ve la ruta del GPS; cuando OSRM responde, se cambia por la ruta por las calles.
      ajustarACalles(ruta).then(({ puntos, ajustada }) => {
        if (!vigente) return
        setDetalle((d) => (d.id === seleccionado && d.datos
          ? { ...d, datos: [{ ...d.datos[0], ruta: ajustada ? puntos : d.datos[0].ruta }], calles: ajustada ? 'ajustada' : 'sin_ajuste' }
          : d))
      })
    }).catch((e) => { if (vigente) setDetalle({ id: seleccionado, datos: null, nivel: null, error: e.message }) })
    return () => { vigente = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seleccionado, viajes.datos])

  if (viajes.cargando && !viajes.datos) return <div className="empty">Cargando tus viajes…</div>
  if (viajes.error) return <div className="errorbox" role="alert">{viajes.error}</div>
  if (lista.length === 0) {
    return <div className="panel"><div className="empty">Todavía no tienes viajes. Ve a «Mi viaje» y pulsa «Iniciar viaje».</div></div>
  }

  const viaje = lista.find((v) => v.id === seleccionado)
  const cargado = detalle.id === seleccionado && detalle.datos
  const ruta = cargado ? detalle.datos[0].ruta : []
  const nivel = cargado ? detalle.nivel?.nivel_seguridad : null

  return (
    <div className="misviajes">
      <div className="panel misviajes-lista">
        <div className="panel-head"><h2>Tus viajes ({lista.length})</h2></div>
        {lista.map((v) => (
          <button
            key={v.id}
            type="button"
            className={`misviajes-item ${v.id === seleccionado ? 'activo' : ''}`}
            onClick={() => setElegido(v.id)}
          >
            <b>{formatearFechaHora(v.fecha_inicio)}</b>
            <span>{v.en_curso ? 'En curso' : duracion(v.fecha_inicio, v.fecha_fin)} · {v.total_incidentes} evento(s){v.graves ? ` · ${v.graves} grave(s)` : ''}</span>
          </button>
        ))}
      </div>

      <div>
        {viaje && (
          <div className="viaje-estado">
            <div className="kpi">
              <div className="kpi-title">Distancia</div>
              <div className="kpi-val">{cargado ? detalle.km.toFixed(1) : '—'} <small>km</small></div>
            </div>
            <div className="kpi">
              <div className="kpi-title">Duración</div>
              <div className="kpi-val" style={{ fontSize: 18 }}>{viaje.en_curso ? 'En curso' : duracion(viaje.fecha_inicio, viaje.fecha_fin)}</div>
            </div>
            <div className="kpi">
              <div className="kpi-title">Nivel de seguridad</div>
              <div className="kpi-val">{Number.isFinite(nivel) ? nivel : '—'} <small>/100</small></div>
            </div>
          </div>
        )}
        {viaje && <p className="field-hint" style={{ margin: '0 0 10px' }}>{resumenTipos(viaje.por_tipo)}</p>}
        {detalle.error && <div className="errorbox" role="alert" style={{ margin: '0 0 12px' }}>{detalle.error}</div>}
        <div className="panel">
          {cargado
            ? <MapaIncidentes datos={detalle.datos} recorridoId={seleccionado} alto={420} />
            : <div className="empty">Cargando el recorrido…</div>}
        </div>
        {cargado && ruta.length > 1 && (
          <p className="field-hint" style={{ marginTop: 8 }}>
            {detalle.calles === 'ajustando' ? 'Ajustando la ruta a las calles…'
              : detalle.calles === 'ajustada' ? 'Ruta ajustada a las calles (OpenStreetMap).'
                : 'Ruta tal como la midió el GPS (no se pudo ajustar a las calles).'}
          </p>
        )}
        {cargado && ruta.length === 0 && (
          <p className="field-hint" style={{ marginTop: 8 }}>Este viaje no tiene puntos GPS guardados (por ejemplo, si la ubicación estaba desactivada).</p>
        )}
      </div>
    </div>
  )
}
