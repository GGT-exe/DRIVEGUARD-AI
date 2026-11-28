import { useEffect, useRef, useState } from 'react'
import { etiquetaTipo, formatearHora, leerJson } from '../datos'
import { useCarga } from '../useCarga'

// «Asistente IA» — resumen de la flota (últimos 30 días) y un chat para preguntarle a la IA
// sobre los datos: quién tiene más riesgo, cómo va la semana, qué recomendaciones hay…
// El administrador ve todas las flotas; supervisor y gerente, su flota; el conductor, sus viajes.

const CLAVE_HISTORIAL = 'driveguard:asistente'
const CATEGORIA = { alto: { txt: 'Riesgo alto', badge: 'bad' }, medio: { txt: 'Riesgo medio', badge: 'warn' }, bajo: { txt: 'Riesgo bajo', badge: 'ok' }, sin_datos: { txt: 'Sin datos', badge: 'neutral' } }
const TENDENCIA = { mejora: '↓ Mejora', empeora: '↑ Empeora', estable: '→ Estable' }

const SUGERENCIAS_FLOTA = [
  '¿Cómo va la flota?',
  '¿Quién es el conductor con más riesgo?',
  '¿Esta semana vamos mejor o peor?',
  '¿A qué hora ocurren más eventos?',
  '¿Qué recomiendas para mejorar?',
]
const SUGERENCIAS_CONDUCTOR = [
  '¿Cómo voy?',
  '¿Cuántas frenadas bruscas he tenido?',
  '¿Voy mejorando esta semana?',
  '¿Qué puedo mejorar?',
]

function leerHistorial() {
  try { return JSON.parse(sessionStorage.getItem(CLAVE_HISTORIAL) || '[]') } catch { return [] }
}

export default function VistaAsistente({ usuario }) {
  const esConductor = String(usuario?.rol || '').toLowerCase() === 'conductor'
  const resumen = useCarga(() => leerJson('/ia/resumen-flota'), [])
  const [mensajes, setMensajes] = useState(leerHistorial)
  const [pregunta, setPregunta] = useState('')
  const [pensando, setPensando] = useState(false)
  const [error, setError] = useState('')
  const finChat = useRef(null)

  useEffect(() => {
    try { sessionStorage.setItem(CLAVE_HISTORIAL, JSON.stringify(mensajes.slice(-30))) } catch { /* sin almacenamiento */ }
    finChat.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [mensajes])

  const preguntar = async (texto) => {
    const q = String(texto || '').trim()
    if (!q || pensando) return
    setError('')
    setPregunta('')
    setMensajes((m) => [...m, { de: 'usuario', texto: q, cuando: Date.now() }])
    setPensando(true)
    try {
      const r = await leerJson('/ia/preguntar', { method: 'POST', body: JSON.stringify({ pregunta: q }) })
      setMensajes((m) => [...m, { de: 'ia', texto: r.respuesta, fuente: r.fuente, cuando: Date.now() }])
    } catch (e) {
      setError(e.message)
    } finally {
      setPensando(false)
    }
  }

  const r = resumen.datos
  const tipos = r ? Object.entries(r.eventos_por_tipo || {}).sort((a, b) => b[1] - a[1]) : []
  const maxTipo = tipos.length ? tipos[0][1] : 1
  const sugerencias = esConductor ? SUGERENCIAS_CONDUCTOR : SUGERENCIAS_FLOTA

  return (
    <div className="asistente">
      <section className="asistente-resumen">
        {resumen.error && <div className="errorbox" role="alert" style={{ margin: '0 0 12px' }}>{resumen.error}</div>}
        {!r && !resumen.error && <div className="panel"><div className="empty">Cargando el resumen…</div></div>}
        {r && (
          <>
            <h3 className="sec" style={{ marginTop: 0 }}>{esConductor ? 'Tu resumen' : `Resumen de ${r.descripcion}`} · últimos {r.periodo_dias} días</h3>
            <div className="viaje-estado">
              <div className="kpi"><div className="kpi-title">Recorridos</div><div className="kpi-val">{r.recorridos}</div></div>
              <div className="kpi"><div className="kpi-title">Eventos</div><div className="kpi-val">{r.eventos}</div></div>
              <div className="kpi"><div className="kpi-title">Seguridad</div><div className="kpi-val">{r.nivel_seguridad_promedio ?? '—'}<small>/100</small></div></div>
            </div>
            <div className="panel asistente-bloque">
              <div className="asistente-fila">
                <span>Esta semana: <b>{r.tendencia.ultimos_7_dias}</b> evento(s) · semana anterior: <b>{r.tendencia.semana_anterior}</b></span>
                <span className={`badge ${r.tendencia.estado === 'mejora' ? 'ok' : r.tendencia.estado === 'empeora' ? 'bad' : 'neutral'}`}>{TENDENCIA[r.tendencia.estado]}</span>
              </div>
              {!esConductor && <div className="asistente-fila"><span>Conductores con viajes</span><b>{r.conductores_activos} de {r.conductores}</b></div>}
              {r.hora_pico && <div className="asistente-fila"><span>Hora con más eventos</span><b>{r.hora_pico.hora}:00 – {(r.hora_pico.hora + 1) % 24}:00</b></div>}
            </div>

            <div className="panel asistente-bloque">
              <div className="panel-head"><h2>Eventos por tipo</h2></div>
              {tipos.length === 0 && <div className="empty">Sin eventos en este periodo.</div>}
              {tipos.map(([tipo, n]) => (
                <div key={tipo} className="asistente-barra">
                  <span>{etiquetaTipo(tipo)}</span>
                  <div><i style={{ width: `${Math.max(6, (n / maxTipo) * 100)}%` }} /></div>
                  <b>{n}</b>
                </div>
              ))}
            </div>

            {!esConductor && (
              <div className="panel asistente-bloque">
                <div className="panel-head"><h2>Conductores con más riesgo</h2></div>
                {r.ranking.length === 0 && <div className="empty">Sin recorridos en este periodo.</div>}
                {r.ranking.slice(0, 5).map((c, i) => {
                  const cat = CATEGORIA[c.categoria] || CATEGORIA.sin_datos
                  return (
                    <div key={c.conductor + i} className="asistente-fila">
                      <span>{i + 1}. {c.conductor} <small className="alert-sub">· {c.recorridos} recorrido(s), {c.incidentes} evento(s)</small></span>
                      <span className={`badge ${cat.badge}`}>{c.puntaje_riesgo}/100</span>
                    </div>
                  )
                })}
              </div>
            )}
          </>
        )}
      </section>

      <section className="panel asistente-chat" aria-label="Chat con el asistente">
        <div className="panel-head">
          <h2>Pregúntale a la IA</h2>
          {mensajes.length > 0 && <button type="button" className="login-link" style={{ padding: 0 }} onClick={() => setMensajes([])}>Nueva conversación</button>}
        </div>
        <div className="asistente-mensajes">
          {mensajes.length === 0 && (
            <div className="asistente-bienvenida">
              <p>{esConductor
                ? 'Pregúntame sobre tus viajes: cómo vas, tus frenadas, tu nivel de seguridad o qué puedes mejorar.'
                : 'Pregúntame sobre la flota: quién tiene más riesgo, cómo va la semana, a qué hora ocurren más eventos o qué hacer para mejorar.'}</p>
            </div>
          )}
          {mensajes.map((m, i) => (
            <div key={i} className={`asistente-msg ${m.de}`}>
              <div className="asistente-burbuja">{m.texto}</div>
              <small>
                {m.de === 'ia' ? (m.fuente === 'gemini' ? 'IA (Gemini)' : 'Calculado con los datos de la flota') : 'Tú'} · {formatearHora(new Date(m.cuando))}
              </small>
            </div>
          ))}
          {pensando && <div className="asistente-msg ia"><div className="asistente-burbuja asistente-pensando">Analizando los datos…</div></div>}
          <div ref={finChat} />
        </div>

        <div className="asistente-sugerencias">
          {sugerencias.map((s) => (
            <button key={s} type="button" className="btn small secondary" disabled={pensando} onClick={() => preguntar(s)}>{s}</button>
          ))}
        </div>
        {error && <div className="errorbox" role="alert" style={{ margin: '0 12px 10px' }}>{error}</div>}
        <form className="asistente-entrada" onSubmit={(e) => { e.preventDefault(); preguntar(pregunta) }}>
          <input
            className="input wide"
            placeholder="Escribe tu pregunta…"
            maxLength={500}
            value={pregunta}
            onChange={(e) => setPregunta(e.target.value)}
            aria-label="Pregunta para el asistente"
          />
          <button type="submit" className="btn" disabled={pensando || !pregunta.trim()}>Preguntar</button>
        </form>
      </section>
    </div>
  )
}
