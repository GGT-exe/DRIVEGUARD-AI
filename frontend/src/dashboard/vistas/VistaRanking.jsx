import { useState } from 'react'
import { iniciales, leerJson } from '../datos'
import { useCarga } from '../useCarga'

// US-30 — Ranking y tendencias de riesgo por conductor (gerente y administrador).
// Puntaje 0–100: más alto = más riesgo (ver docs/US-30-ranking-riesgo.md).

const CATEGORIA = {
  alto: { etiqueta: 'Alto', badge: 'bad', color: 'var(--danger)' },
  medio: { etiqueta: 'Medio', badge: 'warn', color: 'var(--warn)' },
  bajo: { etiqueta: 'Bajo', badge: 'ok', color: 'var(--safe)' },
  sin_datos: { etiqueta: 'Sin datos', badge: 'neutral', color: 'var(--muted-2)' },
}

const TENDENCIA = {
  empeora: { texto: '▲ Empeora', color: 'var(--danger)' },
  mejora: { texto: '▼ Mejora', color: 'var(--safe)' },
  estable: { texto: '■ Estable', color: 'var(--muted)' },
  sin_datos: { texto: '— Sin datos', color: 'var(--muted-2)' },
}

function etiquetaPeriodo(fecha, periodo) {
  const d = new Date(`${fecha}T12:00:00`)
  return periodo === 'mes'
    ? d.toLocaleDateString('es-CO', { month: 'short' })
    : d.toLocaleDateString('es-CO', { day: '2-digit', month: 'short' })
}

// Línea de tendencia del puntaje (0 abajo, 100 arriba). Los periodos sin datos cortan la línea.
function Tendencia({ serie, ancho = 140, alto = 34, color }) {
  const paso = serie.length > 1 ? ancho / (serie.length - 1) : ancho
  const tramos = []
  let actual = []
  serie.forEach((p, i) => {
    if (p.puntaje === null) {
      if (actual.length) tramos.push(actual)
      actual = []
    } else {
      actual.push([i * paso, alto - 2 - (p.puntaje / 100) * (alto - 4)])
    }
  })
  if (actual.length) tramos.push(actual)
  return (
    <svg width={ancho} height={alto} role="img" aria-label="Tendencia del puntaje de riesgo">
      <line x1="0" x2={ancho} y1={alto - 2} y2={alto - 2} stroke="#262c36" />
      {tramos.map((t, i) => (
        t.length === 1
          ? <circle key={i} cx={t[0][0]} cy={t[0][1]} r="2.5" fill={color} />
          : <polyline key={i} points={t.map(([x, y]) => `${x},${y}`).join(' ')} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" />
      ))}
    </svg>
  )
}

function GraficoSerie({ conductor, periodo, periodos }) {
  const max = 100
  return (
    <div className="barchart" style={{ alignItems: 'flex-end' }}>
      {conductor.serie.map((p) => (
        <div key={p.periodo} className="bcol" title={`${etiquetaPeriodo(p.periodo, periodo)}: ${p.puntaje ?? 'sin datos'}`}>
          {p.puntaje ?? '—'}
          <div className="bar" style={{ height: `${((p.puntaje ?? 0) / max) * 170}px`, background: p.puntaje === null ? '#2b313c' : CATEGORIA[p.puntaje >= 60 ? 'alto' : p.puntaje >= 30 ? 'medio' : 'bajo'].color }} />
          <small>{etiquetaPeriodo(p.periodo, periodo)}</small>
        </div>
      ))}
      {periodos.length === 0 && <div className="empty">Sin periodos.</div>}
    </div>
  )
}

export default function VistaRanking() {
  const [periodo, setPeriodo] = useState('semana')
  const [seleccion, setSeleccion] = useState(null)
  const datos = useCarga(() => leerJson(`/ranking/conductores?periodo=${periodo}`), [periodo])

  const ranking = datos.datos?.ranking || []
  const elegido = ranking.find((r) => r.conductor_id === seleccion) || ranking[0]
  const empeoran = ranking.filter((r) => r.tendencia === 'empeora').length
  const altos = ranking.filter((r) => r.categoria === 'alto').length

  return (
    <>
      <div className="filters">
        <div className="range" role="group" aria-label="Periodo">
          {[['semana', 'Por semana (8)'], ['mes', 'Por mes (6)']].map(([id, texto]) => (
            <button key={id} type="button" className={periodo === id ? 'active' : ''} onClick={() => { setPeriodo(id); setSeleccion(null) }}>{texto}</button>
          ))}
        </div>
        <button type="button" className="btn secondary" onClick={datos.recargar} disabled={datos.cargando}>
          {datos.cargando ? 'Actualizando…' : 'Actualizar'}
        </button>
      </div>

      {datos.error && <div className="errorbox" role="alert">{datos.error}</div>}

      <section className="kpis">
        <div className="card"><p className="kpi-title">Conductores evaluados</p><div className="kpi-val">{datos.datos ? ranking.length : '—'}</div><div className="kpi-foot">con recorridos en el periodo</div></div>
        <div className="card"><p className="kpi-title">Riesgo alto</p><div className="kpi-val" style={{ color: altos ? 'var(--danger)' : 'var(--text)' }}>{datos.datos ? altos : '—'}</div><div className="kpi-foot">puntaje de 60 o más</div></div>
        <div className="card"><p className="kpi-title">Empeoran</p><div className="kpi-val" style={{ color: empeoran ? 'var(--warn)' : 'var(--text)' }}>{datos.datos ? empeoran : '—'}</div><div className="kpi-foot">subieron 5 puntos o más</div></div>
        <div className="card"><p className="kpi-title">Mayor riesgo</p><div className="kpi-val" style={{ fontSize: 18 }}>{ranking[0]?.conductor || '—'}</div><div className="kpi-foot">{ranking[0] ? `${ranking[0].puntaje_riesgo} puntos` : 'Sin datos'}</div></div>
      </section>

      <section className="grid">
        <div className="panel">
          <div className="panel-head"><h2>Ranking de riesgo</h2><span className="panel-note">0 = sin riesgo · 100 = máximo</span></div>
          {datos.cargando && !datos.datos && <div className="empty">Cargando…</div>}
          {datos.datos && ranking.length === 0 && <div className="empty">No hay recorridos en el periodo.</div>}
          {ranking.length > 0 && (
            <div className="tablewrap">
              <table>
                <thead><tr><th>#</th><th>Conductor</th><th>Puntaje</th><th>Riesgo</th><th>Tendencia</th><th>Evolución</th></tr></thead>
                <tbody>
                  {ranking.map((r) => {
                    const c = CATEGORIA[r.categoria] || CATEGORIA.sin_datos
                    const t = TENDENCIA[r.tendencia] || TENDENCIA.sin_datos
                    return (
                      <tr key={r.conductor_id} className="tdata" style={{ cursor: 'pointer', background: elegido?.conductor_id === r.conductor_id ? 'var(--panel-2)' : undefined }} onClick={() => setSeleccion(r.conductor_id)}>
                        <td className="mono">{r.posicion}</td>
                        <td>{r.conductor}</td>
                        <td className="mono" style={{ color: c.color }}><b>{r.puntaje_riesgo}</b></td>
                        <td><span className={`badge ${c.badge}`}>{c.etiqueta}</span></td>
                        <td style={{ color: t.color, whiteSpace: 'nowrap' }}>{t.texto}{r.cambio !== null ? ` (${r.cambio > 0 ? '+' : ''}${r.cambio})` : ''}</td>
                        <td><Tendencia serie={r.serie} color={c.color} /></td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="panel">
          <div className="panel-head"><h2>{elegido ? `Evolución de ${elegido.conductor}` : 'Evolución'}</h2></div>
          {!elegido && <div className="empty">Selecciona un conductor.</div>}
          {elegido && (
            <div style={{ padding: 16 }}>
              <div className="drow" style={{ padding: 0, marginBottom: 12 }}>
                <div className="dinit">{iniciales(elegido.conductor)}</div>
                <div>
                  <div className="dname"><span>{elegido.conductor}</span><span className="muted">{elegido.recorridos} recorrido(s)</span></div>
                  <div className="alert-sub">
                    Nivel de seguridad promedio {elegido.nivel_seguridad_promedio ?? '—'} · {elegido.incidentes} incidente(s), {elegido.incidentes_altos} de riesgo alto
                  </div>
                </div>
              </div>
              <GraficoSerie conductor={elegido} periodo={datos.datos?.periodo} periodos={datos.datos?.periodos || []} />
              <p className="field-hint">Puntaje por {datos.datos?.periodo === 'mes' ? 'mes' : 'semana'}. 70 % sale de excesos y frenadas, 30 % de los incidentes.</p>
            </div>
          )}
        </div>
      </section>
    </>
  )
}
