import { useState } from 'react'
import { useNotificaciones } from '../contextoNotificaciones'
import { descargarArchivo, formatearFechaHora, leerJson } from '../datos'
import { useCarga } from '../useCarga'
import { rolDe, ROLES } from '../roles'

const ESTADO_ENVIO = {
  enviado: { texto: 'Enviado', badge: 'ok' },
  sin_destinatarios: { texto: 'Sin destinatarios', badge: 'warn' },
  smtp_no_configurado: { texto: 'Correo no configurado', badge: 'warn' },
  error: { texto: 'Error', badge: 'bad' },
}

// US-31 — reporte de la flota (PDF/Excel), suscripción por correo e historial de envíos.
function ReporteAutomatico({ esAdmin }) {
  const suscripcion = useCarga(() => leerJson('/reportes/suscripcion'), [])
  const envios = useCarga(() => leerJson('/reportes/envios'), [])
  const [trabajando, setTrabajando] = useState(false)
  const [mensaje, setMensaje] = useState(null)

  const correr = async (accion, textoOk) => {
    setTrabajando(true)
    setMensaje(null)
    try {
      const r = await accion()
      setMensaje({ tipo: 'ok', texto: typeof textoOk === 'function' ? textoOk(r) : textoOk })
      suscripcion.recargar()
      envios.recargar()
    } catch (err) {
      setMensaje({ tipo: 'error', texto: err.message })
    } finally {
      setTrabajando(false)
    }
  }

  const recibe = Boolean(suscripcion.datos?.recibir_reportes)
  const lista = Array.isArray(envios.datos) ? envios.datos : []

  return (
    <div className="panel" style={{ gridColumn: '1 / -1' }}>
      <div className="panel-head"><h2>Reporte automático de la flota</h2><span className="panel-note">Resumen, incidentes y conductores con más riesgo</span></div>
      <div className="cam-actions">
        <button type="button" className="btn" disabled={trabajando} onClick={() => correr(() => descargarArchivo('/reportes/flota?formato=pdf', 'reporte-flota.pdf'), 'Reporte de la flota descargado (PDF).')}>Descargar PDF</button>
        <button type="button" className="btn secondary" disabled={trabajando} onClick={() => correr(() => descargarArchivo('/reportes/flota?formato=excel', 'reporte-flota.xlsx'), 'Reporte de la flota descargado (Excel).')}>Descargar Excel</button>
        <label className="field" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <input
            type="checkbox"
            checked={recibe}
            disabled={trabajando || suscripcion.cargando}
            onChange={(e) => correr(
              () => leerJson('/reportes/suscripcion', { method: 'PUT', body: JSON.stringify({ recibir: e.target.checked }) }),
              (r) => (r.recibir_reportes ? `Recibirás el reporte cada lunes en ${r.correo}.` : 'Ya no recibirás el reporte por correo.')
            )}
          />
          Recibir este reporte por correo cada lunes{suscripcion.datos?.correo ? ` (${suscripcion.datos.correo})` : ''}
        </label>
        {esAdmin && (
          <button type="button" className="btn secondary" disabled={trabajando} onClick={() => correr(() => leerJson('/reportes/enviar-ahora', { method: 'POST' }), (r) => `Resultado: ${ESTADO_ENVIO[r.estado]?.texto || r.estado}. ${r.detalle || ''}`)}>
            Enviar ahora
          </button>
        )}
      </div>
      {mensaje && <div className={mensaje.tipo === 'ok' ? 'okbox' : 'errorbox'} role="status" style={{ margin: '0 16px 16px' }}>{mensaje.texto}</div>}
      <h3 className="sec" style={{ margin: '4px 16px 4px' }}>Últimos envíos</h3>
      {envios.error && <div className="errorbox" role="alert">{envios.error}</div>}
      {!envios.cargando && lista.length === 0 && <div className="empty">Todavía no se ha enviado ningún reporte.</div>}
      {lista.slice(0, 8).map((e) => {
        const est = ESTADO_ENVIO[e.estado] || { texto: e.estado, badge: 'neutral' }
        return (
          <div className="repRow" key={e.id}>
            <div>
              <div>{formatearFechaHora(e.fecha)} · {e.origen === 'manual' ? 'manual' : 'automático'}</div>
              <div className="alert-sub">{e.destinatarios || e.detalle || '—'}</div>
            </div>
            <span className={`badge ${est.badge}`}>{est.texto}</span>
          </div>
        )
      })}
    </div>
  )
}

function textoFecha(valor) {
  if (!valor) return '—'
  const d = new Date(valor)
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('es-CO')
}

export default function VistaReportes({ usuario }) {
  const { conductores } = useNotificaciones()
  const esAdmin = rolDe(usuario) === ROLES.ADMINISTRADOR
  const [form, setForm] = useState({ formato: 'pdf', conductor_id: '', fecha_inicio: '', fecha_fin: '' })
  const [trabajando, setTrabajando] = useState(false)
  const [mensaje, setMensaje] = useState(null)

  const reportes = useCarga(() => leerJson('/reportes/periodico'), [])
  const cambiar = (campo) => (e) => setForm((f) => ({ ...f, [campo]: e.target.value }))

  const exportar = async (e) => {
    e.preventDefault()
    if (form.fecha_inicio && form.fecha_fin && form.fecha_inicio > form.fecha_fin) {
      setMensaje({ tipo: 'error', texto: 'La fecha "desde" no puede ser posterior a "hasta".' })
      return
    }
    setTrabajando(true)
    setMensaje(null)
    try {
      const params = new URLSearchParams({ formato: form.formato })
      if (form.conductor_id) params.append('conductor_id', form.conductor_id)
      if (form.fecha_inicio) params.append('fecha_inicio', form.fecha_inicio)
      if (form.fecha_fin) params.append('fecha_fin', form.fecha_fin)
      await descargarArchivo(`/reportes/exportar?${params.toString()}`, form.formato === 'pdf' ? 'reporte-seguridad.pdf' : 'reporte-seguridad.xlsx')
      setMensaje({ tipo: 'ok', texto: 'Reporte descargado.' })
    } catch (err) {
      setMensaje({ tipo: 'error', texto: err.message })
    } finally {
      setTrabajando(false)
    }
  }

  const generarAhora = async () => {
    setTrabajando(true)
    setMensaje(null)
    try {
      await leerJson('/reportes/generar-ahora', { method: 'POST' })
      setMensaje({ tipo: 'ok', texto: 'Reportes generados para todos los conductores.' })
      reportes.recargar()
    } catch (err) {
      setMensaje({ tipo: 'error', texto: err.message })
    } finally {
      setTrabajando(false)
    }
  }

  const lista = Array.isArray(reportes.datos) ? reportes.datos : []

  return (
    <div className="listgrid">
      <ReporteAutomatico esAdmin={esAdmin} />
      <div className="panel">
        <div className="panel-head"><h2>Exportar reportes</h2></div>
        <form onSubmit={exportar}>
          <div className="formgrid">
            <label className="field">Formato
              <select className="select" value={form.formato} onChange={cambiar('formato')}>
                <option value="pdf">PDF</option>
                <option value="excel">Excel</option>
              </select>
            </label>
            <label className="field">Conductor
              <select className="select" value={form.conductor_id} onChange={cambiar('conductor_id')}>
                <option value="">Todos</option>
                {Object.entries(conductores).map(([id, nombre]) => <option key={id} value={id}>{nombre}</option>)}
              </select>
            </label>
            <label className="field">Periodo desde
              <input className="input" type="date" value={form.fecha_inicio} onChange={cambiar('fecha_inicio')} />
            </label>
            <label className="field">Periodo hasta
              <input className="input" type="date" value={form.fecha_fin} onChange={cambiar('fecha_fin')} />
            </label>
          </div>
          <div className="cam-actions">
            <button type="submit" className="btn" disabled={trabajando}>{trabajando ? 'Procesando…' : 'Exportar reporte'}</button>
            {esAdmin && (
              <button type="button" className="btn secondary" onClick={generarAhora} disabled={trabajando}>
                Generar reportes ahora
              </button>
            )}
          </div>
          {mensaje && (
            <div className={mensaje.tipo === 'ok' ? 'okbox' : 'errorbox'} role="status" style={{ margin: '0 16px 16px' }}>{mensaje.texto}</div>
          )}
          <p className="field-hint" style={{ padding: '0 16px 16px', margin: 0 }}>
            Los reportes se generan solos cada lunes a las 6:00 a. m.{esAdmin ? ' El botón "Generar reportes ahora" los crea al instante.' : ''}
          </p>
        </form>
      </div>

      <div className="panel">
        <div className="panel-head"><h2>Reportes periódicos</h2><span className="panel-note">{lista.length} registrados</span></div>
        {reportes.error && <div className="errorbox" role="alert">{reportes.error}</div>}
        {reportes.cargando && <div className="empty">Cargando…</div>}
        {!reportes.cargando && !reportes.error && lista.length === 0 && (
          <div className="empty">Aún no hay reportes generados.</div>
        )}
        <div style={{ maxHeight: 420, overflowY: 'auto' }}>
          {lista.slice(0, 40).map((r) => (
            <div className="repRow" key={r.id}>
              <div>
                <div>{conductores[r.conductor_id] || 'Conductor sin nombre'}</div>
                <div className="alert-sub">
                  {textoFecha(r.periodo_inicio)} – {textoFecha(r.periodo_fin)} · generado {formatearFechaHora(r.fecha_generacion)}
                </div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <b className="mono">{r.nivel_seguridad_promedio === null ? '—' : Math.round(r.nivel_seguridad_promedio)}</b>
                <div className="alert-sub">{r.total_incidentes ?? 0} incidente(s)</div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
