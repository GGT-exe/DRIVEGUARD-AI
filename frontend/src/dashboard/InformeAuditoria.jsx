import { useState } from 'react'
import { apiFetch } from '../api'
import { aTextoFecha } from './datos'

// «Generar informe de auditoría» (pestaña Auditoría, solo administrador).
// Llena las plantillas de DriveGuard-AI (Word y Excel) con los datos reales del periodo elegido:
// cambios a viajes, cambios de umbral, intentos denegados, inicios de sesión fallidos y controles.
// La IA (Gemini) solo redacta la conclusión y el texto de los hallazgos con esos mismos datos.

function descargar({ nombre, tipo, base64 }) {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
  const url = URL.createObjectURL(new Blob([bytes], { type: tipo }))
  const a = document.createElement('a')
  a.href = url
  a.download = nombre
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const COLOR_SEVERIDAD = { Grave: 'bad', Moderada: 'warn', Leve: 'ok' }

export default function InformeAuditoria() {
  const hoy = new Date()
  const hace30 = new Date(hoy.getTime() - 29 * 86400000)
  const [form, setForm] = useState({ desde: aTextoFecha(hace30), hasta: aTextoFecha(hoy), responsable_area: '', product_owner: '' })
  const [estado, setEstado] = useState({ generando: false, error: '', resultado: null })
  const cambiar = (campo) => (e) => setForm((f) => ({ ...f, [campo]: e.target.value }))

  async function generar(e) {
    e.preventDefault()
    setEstado({ generando: true, error: '', resultado: null })
    try {
      const r = await apiFetch('/auditoria/informe', { method: 'POST', body: JSON.stringify(form) })
      const json = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(r.status === 403 ? 'Solo el administrador puede generar el informe.' : json.error || 'No se pudo generar el informe.')
      setEstado({ generando: false, error: '', resultado: json })
    } catch (err) {
      setEstado({ generando: false, error: err instanceof TypeError ? 'No se pudo conectar con el servidor.' : err.message, resultado: null })
    }
  }

  const res = estado.resultado
  return (
    <section className="panel" aria-label="Informe de auditoría" style={{ marginBottom: 14 }}>
      <div className="panel-head">
        <h2>Informe de auditoría</h2>
        <span className="panel-note">Plantillas de DriveGuard-AI · Word y Excel</span>
      </div>
      <form className="pad informe-form" onSubmit={generar}>
        <p className="field-hint" style={{ margin: 0 }}>
          Revisa los cambios a viajes y a umbrales, los intentos denegados y los inicios de sesión fallidos del periodo,
          evalúa los controles y llena las plantillas. La IA redacta la conclusión y los hallazgos solo con esos datos;
          las cifras, los resultados y las severidades salen de los registros.
        </p>
        <div className="filters" style={{ margin: 0 }}>
          <label className="field">Desde<input className="input" type="date" value={form.desde} onChange={cambiar('desde')} required /></label>
          <label className="field">Hasta<input className="input" type="date" value={form.hasta} onChange={cambiar('hasta')} required /></label>
          <label className="field">Responsable del área auditada<input className="input" value={form.responsable_area} onChange={cambiar('responsable_area')} maxLength={120} placeholder="Nombre y rol" /></label>
          <label className="field">Product Owner<input className="input" value={form.product_owner} onChange={cambiar('product_owner')} maxLength={120} placeholder="Nombre" /></label>
        </div>
        <div>
          <button type="submit" className="btn" disabled={estado.generando}>
            {estado.generando ? 'Generando el informe…' : 'Generar informe de auditoría'}
          </button>
        </div>
        {estado.error && <div className="errorbox" role="alert" style={{ margin: 0 }}>{estado.error}</div>}
        {res && (
          <div className="informe-resultado" role="status">
            <div>
              <b>{res.codigo}</b> · Opinión: <b>{res.opinion}</b> · {res.resumen.n_controles} controles ·
              cumplimiento {res.resumen.pct_cumplimiento === null ? 'no aplica' : `${String(res.resumen.pct_cumplimiento).replace('.', ',')} %`}
            </div>
            <div className="chips">
              {res.hallazgos.length === 0 && <span className="badge ok">Sin hallazgos</span>}
              {res.hallazgos.map((h) => <span key={h.id} className={`badge ${COLOR_SEVERIDAD[h.severidad] || 'neutral'}`}>{h.id} · {h.titulo}</span>)}
            </div>
            <div className="field-hint">
              Redacción: {res.redaccion === 'gemini' ? 'IA (Gemini) con los datos del periodo' : 'reglas fijas con los datos del periodo (Gemini no se usó)'}
              {res.aviso ? ` · ${res.aviso}` : ''}
            </div>
            <div>
              {res.archivos.map((a) => (
                <button key={a.nombre} type="button" className="btn secondary small" style={{ marginRight: 8 }} onClick={() => descargar(a)}>
                  Descargar {a.nombre.endsWith('.docx') ? 'Word' : 'Excel'}
                </button>
              ))}
            </div>
          </div>
        )}
      </form>
    </section>
  )
}
