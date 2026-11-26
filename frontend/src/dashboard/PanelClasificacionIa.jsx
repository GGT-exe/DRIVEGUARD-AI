import { formatearHora, leerJson } from './datos'
import { useCarga } from './useCarga'

// US-38 — Clasificación de riesgo hecha por la IA (Gemini, con respaldo en el
// modelo local v2) para los recorridos más recientes, con su nivel de confianza.

const NIVEL = {
  alto: { etiqueta: 'Riesgo alto', badge: 'bad', color: 'var(--danger)' },
  medio: { etiqueta: 'Riesgo medio', badge: 'warn', color: 'var(--warn)' },
  bajo: { etiqueta: 'Riesgo bajo', badge: 'ok', color: 'var(--safe)' },
}

const FUENTE = {
  gemini: 'Gemini',
  modelo_local: 'Modelo local v2',
  formula: 'Fórmula fija (v1)',
}

export default function PanelClasificacionIa() {
  const datos = useCarga(() => leerJson('/ia/recorridos-recientes?limite=6'), [])
  const lista = datos.datos?.resultados || []

  return (
    <div className="panel">
      <div className="panel-head">
        <h2>Clasificación de riesgo por IA</h2>
        <span className="panel-note">
          {datos.datos ? `Proveedor: ${FUENTE[datos.datos.proveedor === 'modelo' ? 'modelo_local' : datos.datos.proveedor] || datos.datos.proveedor}` : ''}
        </span>
      </div>
      {datos.error && <div className="errorbox" role="alert">{datos.error}</div>}
      {datos.cargando && !datos.datos && <div className="empty">Clasificando recorridos…</div>}
      {datos.datos && lista.length === 0 && <div className="empty">Aún no hay recorridos.</div>}
      {lista.map((r) => {
        if (!r.ia) {
          return (
            <div className="drow" key={r.recorrido_id}>
              <div className="dinit">—</div>
              <div><div className="dname"><span>{r.conductor || 'Sin conductor'}</span><span className="muted">{formatearHora(r.fecha_inicio)}</span></div>
                <div className="alert-sub">Sin lecturas de sensor todavía.</div></div>
              <div />
            </div>
          )
        }
        const n = NIVEL[r.ia.nivel_riesgo] || NIVEL.medio
        const confianza = r.ia.confianza === null || r.ia.confianza === undefined ? null : Math.round(r.ia.confianza * 100)
        return (
          <div className="drow" key={r.recorrido_id} title={r.ia.explicacion}>
            <div className="dinit" style={{ color: n.color }}>{r.ia.nivel_seguridad}</div>
            <div>
              <div className="dname">
                <span>{r.conductor || 'Sin conductor'} {r.en_curso && <span className="muted">· en curso</span>}</span>
                <span className={`badge ${n.badge}`}>{n.etiqueta}</span>
              </div>
              <div className="bar-track" aria-label={confianza === null ? 'Sin nivel de confianza' : `Confianza ${confianza} %`}>
                <div className="bar-fill" style={{ width: `${confianza ?? 0}%`, background: n.color }} />
              </div>
              <div className="alert-sub">
                {confianza === null ? 'Sin confianza (fórmula)' : `Confianza ${confianza} %`} · {FUENTE[r.ia.fuente] || r.ia.fuente}
                {r.ia.respaldo ? ' (respaldo)' : ''} · {r.ia.explicacion}
              </div>
            </div>
            <div className="dscore" style={{ color: n.color }} title="Nivel de seguridad según la IA">{r.ia.nivel_seguridad}</div>
          </div>
        )
      })}
    </div>
  )
}
