import { useEffect, useState } from 'react'
import { apiFetch } from './api'

// US-22: pantalla de configuracion de umbrales y parametros de seguridad.
// Backend: GET /configuracion (lista de umbrales) y PUT /configuracion/:clave
// (solo rol administrador) con el cuerpo { valor, motivo }. Las peticiones usan apiFetch
// (api.js), que agrega el token de sesión.
// Antes de guardar se confirma cada cambio (anterior → nuevo) con un motivo obligatorio.
// El cambio solo aplica a lecturas nuevas: lo ya registrado conserva el umbral con que se evaluó.
// Debajo está el «Historial de cambios de umbrales» (GET /configuracion/historial).

// Reglas de validacion por umbral (el backend valida los mismos rangos y el orden de las frenadas).
const REGLAS = {
  // Historia 21: umbrales que disparan notificaciones al gerente
  NIVEL_SEGURIDAD_BAJO: {
    etiqueta: 'Nivel de seguridad bajo',
    ayuda: 'Por debajo de este puntaje (0 a 100) se notifica al gerente.',
    min: 0,
    max: 100,
    entero: true,
  },
  INCIDENTES_REPETIDOS: {
    etiqueta: 'Incidentes repetidos',
    ayuda: 'Cantidad de incidentes en un recorrido que dispara una notificación (1 a 50).',
    min: 1,
    max: 50,
    entero: true,
  },
  MINUTOS_ENTRE_NOTIFICACIONES: {
    etiqueta: 'Minutos entre notificaciones iguales',
    ayuda: 'Evita repetir la misma notificación del mismo recorrido (1 a 1440).',
    min: 1,
    max: 1440,
    entero: true,
  },
  UMBRAL_FRENADA_BRUSCA: {
    etiqueta: 'Frenada brusca (m/s²)',
    ayuda: 'Aceleración desde la cual se considera frenada brusca (-10 a -0.5).',
    min: -10,
    max: -0.5,
  },
  UMBRAL_FRENADA_MEDIO: {
    etiqueta: 'Frenada de riesgo medio (m/s²)',
    ayuda: 'Desde esta aceleración el riesgo pasa a medio (-15 a -1). Debe ser menor que la frenada brusca.',
    min: -15,
    max: -1,
  },
  UMBRAL_FRENADA_ALTO: {
    etiqueta: 'Frenada de riesgo alto (m/s²)',
    ayuda: 'Desde esta aceleración el riesgo pasa a alto (-20 a -2). Debe ser menor que la de riesgo medio.',
    min: -20,
    max: -2,
  },
  LIMITE_VELOCIDAD: {
    etiqueta: 'Límite de velocidad (km/h)',
    ayuda: 'Velocidad desde la cual se cuenta como exceso (10 a 200).',
    min: 10,
    max: 200,
  },
}

const ORDEN = [
  'UMBRAL_FRENADA_BRUSCA',
  'UMBRAL_FRENADA_MEDIO',
  'UMBRAL_FRENADA_ALTO',
  'LIMITE_VELOCIDAD',
  'NIVEL_SEGURIDAD_BAJO',
  'INCIDENTES_REPETIDOS',
  'MINUTOS_ENTRE_NOTIFICACIONES',
]

const DEFAULTS = [
  { clave: 'UMBRAL_FRENADA_BRUSCA', valor: -3 },
  { clave: 'UMBRAL_FRENADA_MEDIO', valor: -4.5 },
  { clave: 'UMBRAL_FRENADA_ALTO', valor: -6 },
  { clave: 'LIMITE_VELOCIDAD', valor: 80 },
  { clave: 'NIVEL_SEGURIDAD_BAJO', valor: 50 },
  { clave: 'INCIDENTES_REPETIDOS', valor: 3 },
  { clave: 'MINUTOS_ENTRE_NOTIFICACIONES', valor: 30 },
]

function textos(filas) {
  const salida = {}
  filas.forEach((f) => {
    salida[f.clave] = String(f.valor)
  })
  return salida
}

function aNumero(texto) {
  const t = String(texto).trim().replace(',', '.')
  if (t === '') return NaN
  return Number(t)
}

function ordenar(filas) {
  return [...filas].sort((a, b) => {
    const ia = ORDEN.indexOf(a.clave)
    const ib = ORDEN.indexOf(b.clave)
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib)
  })
}

function validar(filas, valores) {
  const errores = {}
  filas.forEach((f) => {
    const n = aNumero(valores[f.clave])
    const regla = REGLAS[f.clave]
    if (Number.isNaN(n)) {
      errores[f.clave] = 'Ingresa un número válido.'
    } else if (regla && regla.entero && !Number.isInteger(n)) {
      errores[f.clave] = 'Debe ser un número entero.'
    } else if (regla && (n < regla.min || n > regla.max)) {
      errores[f.clave] = `Debe estar entre ${regla.min} y ${regla.max}.`
    }
  })
  const brusca = 'UMBRAL_FRENADA_BRUSCA'
  const medio = 'UMBRAL_FRENADA_MEDIO'
  const alto = 'UMBRAL_FRENADA_ALTO'
  const hay = (c) => filas.some((f) => f.clave === c)
  if (hay(brusca) && hay(medio) && !errores[brusca] && !errores[medio]) {
    if (aNumero(valores[medio]) >= aNumero(valores[brusca])) {
      errores[medio] = 'Debe ser menor que la frenada brusca.'
    }
  }
  if (hay(medio) && hay(alto) && !errores[medio] && !errores[alto]) {
    if (aNumero(valores[alto]) >= aNumero(valores[medio])) {
      errores[alto] = 'Debe ser menor que la de riesgo medio.'
    }
  }
  return errores
}

const CLASE_AVISO = { error: 'errorbox', info: 'infobox', ok: 'okbox' }
const MOTIVO_MINIMO = 10
const ORDEN_FRENADA = ['UMBRAL_FRENADA_BRUSCA', 'UMBRAL_FRENADA_MEDIO', 'UMBRAL_FRENADA_ALTO']
const AVISO_HISTORICO = 'El cambio solo aplica a lecturas nuevas; el historial no se modifica.'

const etiquetaDe = (clave) => REGLAS[clave]?.etiqueta || clave
const formato = (v) => (v === null || v === undefined || Number.isNaN(v) ? '—' : String(v).replace('.', ','))

// El servidor exige brusca > medio > alto en cada paso. Si se cambian varias frenadas a la vez,
// se guardan en un orden en que ningún paso intermedio rompa esa regla.
function ordenSeguro(cambiados, filas) {
  const frenadas = cambiados.filter((c) => ORDEN_FRENADA.includes(c.clave))
  const otras = cambiados.filter((c) => !ORDEN_FRENADA.includes(c.clave))
  const valido = (v) => v.UMBRAL_FRENADA_MEDIO < v.UMBRAL_FRENADA_BRUSCA && v.UMBRAL_FRENADA_ALTO < v.UMBRAL_FRENADA_MEDIO
  const permutaciones = (l) => (l.length <= 1 ? [l] : l.flatMap((x, i) => permutaciones([...l.slice(0, i), ...l.slice(i + 1)]).map((p) => [x, ...p])))
  const inicial = Object.fromEntries(filas.filter((f) => ORDEN_FRENADA.includes(f.clave)).map((f) => [f.clave, Number(f.valor)]))
  const buena = permutaciones(frenadas).find((orden) => {
    const v = { ...inicial }
    return orden.every((c) => { v[c.clave] = c.nuevo; return valido(v) })
  })
  return [...(buena || frenadas), ...otras]
}

function ConfiguracionUmbrales() {
  const [filas, setFilas] = useState(DEFAULTS)
  const [valores, setValores] = useState(textos(DEFAULTS))
  const [errores, setErrores] = useState({})
  const [aviso, setAviso] = useState(null)
  const [cargando, setCargando] = useState(true)
  const [guardando, setGuardando] = useState(false)
  const [confirmar, setConfirmar] = useState(null) // cambios por confirmar: [{ clave, anterior, nuevo }]
  const [motivo, setMotivo] = useState('')
  const [versionHistorial, setVersionHistorial] = useState(0)

  useEffect(() => {
    let activo = true
    async function cargar() {
      try {
        const r = await apiFetch('/configuracion')
        if (!activo) return
        if (r.ok) {
          const d = await r.json()
          if (Array.isArray(d) && d.length > 0) {
            const lista = ordenar(d.map((x) => ({ clave: x.clave, valor: x.valor, descripcion: x.descripcion })))
            setFilas(lista)
            setValores(textos(lista))
          } else {
            setAviso({ tipo: 'info', texto: 'El servidor no tiene umbrales cargados. Se muestran los valores por defecto.' })
          }
        } else if (r.status === 401 || r.status === 403) {
          setAviso({ tipo: 'error', texto: 'No se pudo cargar: inicia sesión para ver la configuración.' })
        } else {
          setAviso({ tipo: 'error', texto: 'No se pudo cargar la configuración del servidor.' })
        }
      } catch {
        if (activo) setAviso({ tipo: 'error', texto: 'No se pudo conectar con el servidor.' })
      } finally {
        if (activo) setCargando(false)
      }
    }
    cargar()
    return () => {
      activo = false
    }
  }, [])

  const cambiar = (clave, valor) => {
    const siguiente = { ...valores, [clave]: valor }
    setValores(siguiente)
    setErrores(validar(filas, siguiente))
    setAviso(null)
  }

  const restablecer = () => {
    setValores(textos(DEFAULTS))
    setErrores({})
    setAviso(null)
  }

  const guardar = async (e) => {
    e.preventDefault()
    const err = validar(filas, valores)
    setErrores(err)
    if (Object.keys(err).length > 0) {
      setAviso({ tipo: 'error', texto: 'Corrige los campos marcados antes de guardar.' })
      return
    }
    const cambiados = filas
      .filter((f) => aNumero(valores[f.clave]) !== Number(f.valor))
      .map((f) => ({ clave: f.clave, anterior: Number(f.valor), nuevo: aNumero(valores[f.clave]) }))
    if (cambiados.length === 0) {
      setAviso({ tipo: 'info', texto: 'No hay cambios para guardar.' })
      return
    }
    setMotivo('')
    setConfirmar(cambiados)
  }

  // Segundo paso: con el motivo escrito, se guarda cada cambio (el servidor audita cada uno).
  const confirmarGuardado = async () => {
    const cambiados = ordenSeguro(confirmar, filas)
    setConfirmar(null)
    setGuardando(true)
    let guardados = 0
    let nuevas = [...filas]
    try {
      for (const f of cambiados) {
        const r = await apiFetch(`/configuracion/${encodeURIComponent(f.clave)}`, {
          method: 'PUT',
          body: JSON.stringify({ valor: f.nuevo, motivo: motivo.trim() }),
        })
        if (r.ok) {
          guardados += 1
          nuevas = nuevas.map((x) => (x.clave === f.clave ? { ...x, valor: f.nuevo } : x))
          continue
        }
        let texto = 'No se pudo guardar. Intenta de nuevo.'
        if (r.status === 401 || r.status === 403) {
          texto = 'No tienes permiso para guardar: se necesita rol de administrador.'
        } else if (r.status === 400 || r.status === 404) {
          const d = await r.json().catch(() => null)
          texto = (d && d.error) || 'El servidor rechazó el valor.'
        }
        setFilas(nuevas)
        setAviso({
          tipo: 'error',
          texto: guardados > 0 ? `Se guardaron ${guardados} cambio(s), pero falló "${f.clave}": ${texto}` : texto,
        })
        return
      }
      setFilas(nuevas)
      setAviso({ tipo: 'ok', texto: `Configuración guardada (${guardados} cambio${guardados === 1 ? '' : 's'}). ${AVISO_HISTORICO}` })
    } catch {
      setFilas(nuevas)
      setAviso({ tipo: 'error', texto: 'No se pudo conectar con el servidor.' })
    } finally {
      setGuardando(false)
      setVersionHistorial((n) => n + 1)
    }
  }

  const hayErrores = Object.keys(errores).length > 0

  return (
    <>
    <section className="panel" aria-label="Configuración de umbrales">
      <div className="panel-head">
        <h2>Configuración de umbrales</h2>
        <span className="panel-note">Define a partir de qué valores el sistema clasifica el riesgo y notifica.</span>
      </div>

      <div className="infobox" role="note" style={{ margin: '12px 16px 0' }}>{AVISO_HISTORICO}</div>

      <form onSubmit={guardar} noValidate>
        <div className="thr-list">
          {filas.map((f) => {
            const regla = REGLAS[f.clave]
            const etiqueta = regla ? regla.etiqueta : f.clave
            const ayuda = regla ? regla.ayuda : f.descripcion || ''
            return (
              <div key={f.clave} className="thr-item">
                <label htmlFor={f.clave}>{etiqueta}</label>
                <input
                  id={f.clave}
                  className={`input ${errores[f.clave] ? 'bad' : ''}`}
                  type="text"
                  inputMode="decimal"
                  value={valores[f.clave] ?? ''}
                  onChange={(e) => cambiar(f.clave, e.target.value)}
                  aria-invalid={errores[f.clave] ? 'true' : 'false'}
                  aria-describedby={`${f.clave}-ayuda`}
                  disabled={cargando}
                />
                <div id={`${f.clave}-ayuda`} className={errores[f.clave] ? 'field-error' : 'field-hint'} style={{ marginTop: 4 }}>
                  {errores[f.clave] || ayuda}
                </div>
              </div>
            )
          })}
        </div>

        {aviso && (
          <div role="status" className={CLASE_AVISO[aviso.tipo]}>{aviso.texto}</div>
        )}

        {confirmar && (
          <div className="confirmar-umbrales" role="dialog" aria-label="Confirmar cambios de umbrales">
            <b>Confirma los cambios</b>
            <table>
              <thead><tr><th>Umbral</th><th>Valor anterior</th><th>Valor nuevo</th></tr></thead>
              <tbody>
                {confirmar.map((c) => (
                  <tr key={c.clave}><td>{etiquetaDe(c.clave)}</td><td className="mono">{formato(c.anterior)}</td><td className="mono">{formato(c.nuevo)}</td></tr>
                ))}
              </tbody>
            </table>
            <p className="field-hint" style={{ margin: 0 }}>{AVISO_HISTORICO} Cada cambio queda en la auditoría con tu cuenta, la fecha y hora, la IP y el motivo.</p>
            <label className="field">Motivo (obligatorio)
              <textarea className="input" rows={2} maxLength={500} value={motivo} onChange={(e) => setMotivo(e.target.value)}
                placeholder="Por ejemplo: ajuste tras la prueba de campo con el celular" />
              <span className="field-hint">{motivo.trim().length < MOTIVO_MINIMO ? `Faltan ${MOTIVO_MINIMO - motivo.trim().length} caracteres.` : 'Listo.'}</span>
            </label>
            <div className="thr-foot" style={{ padding: 0 }}>
              <button type="button" className="btn" disabled={motivo.trim().length < MOTIVO_MINIMO} onClick={confirmarGuardado}>Confirmar y guardar</button>
              <button type="button" className="btn secondary" onClick={() => setConfirmar(null)}>Cancelar</button>
            </div>
          </div>
        )}

        <div className="thr-foot">
          <button type="submit" className="btn" disabled={guardando || cargando || hayErrores || Boolean(confirmar)}>
            {guardando ? 'Guardando...' : 'Guardar cambios'}
          </button>
          <button type="button" className="btn secondary" onClick={restablecer} disabled={guardando}>
            Restablecer valores por defecto
          </button>
        </div>
      </form>
    </section>
    <HistorialUmbrales key={versionHistorial} claves={filas.map((f) => f.clave)} />
    </>
  )
}

// «Historial de cambios de umbrales»: quién, cuándo (hora de Colombia), qué umbral, anterior → nuevo y motivo.
function HistorialUmbrales({ claves }) {
  const [usuarios, setUsuarios] = useState([])
  const [filtro, setFiltro] = useState({ clave: '', usuario_id: '', incluir_denegados: false })
  const [datos, setDatos] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let activo = true
    apiFetch('/usuarios').then((r) => (r.ok ? r.json() : [])).then((l) => { if (activo) setUsuarios(l) }).catch(() => {})
    return () => { activo = false }
  }, [])

  useEffect(() => {
    let activo = true
    const params = new URLSearchParams()
    if (filtro.clave) params.append('clave', filtro.clave)
    if (filtro.usuario_id) params.append('usuario_id', filtro.usuario_id)
    if (filtro.incluir_denegados) params.append('incluir_denegados', '1')
    apiFetch(`/configuracion/historial?${params.toString()}`)
      .then(async (r) => {
        const json = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(r.status === 403 ? 'Solo el administrador puede ver este historial.' : json.error || 'No se pudo cargar el historial.')
        return json
      })
      .then((json) => { if (activo) { setDatos(json); setError('') } })
      .catch((e) => { if (activo) { setDatos(null); setError(e instanceof TypeError ? 'No se pudo conectar con el servidor.' : e.message) } })
    return () => { activo = false }
  }, [filtro])

  const filas = datos?.resultados || []
  const partes = (f) => {
    const [fecha, hora] = String(f.fecha_colombia || '').split(', ')
    return { fecha: fecha || '—', hora: hora || '' }
  }
  return (
    <section className="panel" aria-label="Historial de cambios de umbrales" style={{ marginTop: 14 }}>
      <div className="panel-head">
        <h2>Historial de cambios de umbrales</h2>
        <span className="panel-note">Hora de Colombia · los registros no se pueden editar ni borrar</span>
      </div>
      <div className="filters" style={{ padding: '12px 16px 0' }}>
        <label className="field">Umbral
          <select className="select" value={filtro.clave} onChange={(e) => setFiltro({ ...filtro, clave: e.target.value })}>
            <option value="">Todos</option>
            {claves.map((c) => <option key={c} value={c}>{etiquetaDe(c)}</option>)}
          </select>
        </label>
        <label className="field">Usuario
          <select className="select" value={filtro.usuario_id} onChange={(e) => setFiltro({ ...filtro, usuario_id: e.target.value })}>
            <option value="">Todos</option>
            {usuarios.map((u) => <option key={u.id} value={u.id}>{u.nombre} ({u.correo})</option>)}
          </select>
        </label>
        <label className="field" style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <input type="checkbox" checked={filtro.incluir_denegados} onChange={(e) => setFiltro({ ...filtro, incluir_denegados: e.target.checked })} />
          Incluir intentos denegados
        </label>
      </div>
      {error && <div className="errorbox" role="alert">{error}</div>}
      {datos && filas.length === 0 && <div className="empty">No hay cambios de umbrales registrados con esos filtros.</div>}
      {filas.length > 0 && (
        <div className="tablewrap">
          <table>
            <thead><tr><th>Fecha</th><th>Hora</th><th>Cuenta</th><th>Umbral</th><th>Anterior → nuevo</th><th>Motivo</th></tr></thead>
            <tbody>
              {filas.map((f) => {
                const { fecha, hora } = partes(f)
                const denegado = f.accion === 'umbral_intento_denegado'
                return (
                  <tr className="tdata" key={f.id}>
                    <td className="mono">{fecha}</td>
                    <td className="mono">{hora}</td>
                    <td>{f.cuenta?.nombre || 'Sin nombre'}{f.cuenta?.correo ? ` (${f.cuenta.correo})` : ''}{f.cuenta?.rol ? ` · ${f.cuenta.rol}` : ''}</td>
                    <td>{f.clave ? etiquetaDe(f.clave) : '—'}</td>
                    <td className="mono">
                      {denegado ? <>Intento: {formato(f.nuevo)} · <span className="badge bad">Denegado</span></> : <>{formato(f.anterior)} → {formato(f.nuevo)}</>}
                    </td>
                    <td>{f.motivo || (f.motivo_registrado ? '—' : 'No registrado (cambio anterior a esta regla)')}{denegado && f.razon ? ` · ${f.razon}` : ''}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

export default ConfiguracionUmbrales
