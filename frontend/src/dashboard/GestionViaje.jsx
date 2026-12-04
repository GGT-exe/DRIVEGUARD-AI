import { useState } from 'react'
import { obtenerUsuario } from '../api'
import { descargarArchivo, formatearFechaHora, leerJson } from './datos'
import { ROLES, rolDe } from './roles'
import { useCarga } from './useCarga'

// Edición y eliminación de viajes con auditoría.
//  - PanelViaje: datos del viaje elegido en el Mapa, con «Editar» y «Eliminar» (gerente y administrador)
//    y su «Historial de cambios» (también el supervisor).
//  - ViajesEliminados: en Auditoría, el administrador restaura o borra definitivamente.
// Cada acción pide un motivo y queda en la auditoría con quién, cuándo, antes y después.

const MOTIVO_MINIMO = 10

const ETIQUETA_CAMPO = {
  conductor_id: 'Conductor', vehiculo_id: 'Vehículo', fecha_inicio: 'Inicio', fecha_fin: 'Fin', notas: 'Notas',
  eliminado_en: 'Eliminado el', motivo_eliminacion: 'Motivo de eliminación', oculto: 'Oculto por el conductor',
}

// Editar: gerente y administrador. Eliminar, restaurar, borrar e historial de cambios: solo administrador
// (el backend aplica las mismas reglas aunque se llame a la API directamente).
function puede(accion) {
  const rol = rolDe(obtenerUsuario())
  if (accion === 'editar') return rol === ROLES.GERENTE || rol === ROLES.ADMINISTRADOR
  return rol === ROLES.ADMINISTRADOR
}

// ISO → valor de <input type="datetime-local"> en hora local, y al revés.
function aLocal(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}
const aIso = (local) => (local ? new Date(local).toISOString() : null)

function Modal({ titulo, onCerrar, children }) {
  return (
    <>
      <div className="overlay" onClick={onCerrar} aria-hidden="true" />
      <div className="modal" role="dialog" aria-label={titulo}>
        <div className="drawer-head">
          <h3>{titulo}</h3>
          <button type="button" className="drawer-close" aria-label="Cerrar" onClick={onCerrar}>×</button>
        </div>
        <div className="drawer-body">{children}</div>
      </div>
    </>
  )
}

function CampoMotivo({ valor, onCambio, ayuda }) {
  const faltan = MOTIVO_MINIMO - valor.trim().length
  return (
    <label className="field">Motivo (obligatorio)
      <textarea className="input" rows={3} value={valor} onChange={(e) => onCambio(e.target.value)} maxLength={500}
        placeholder={ayuda || 'Por qué se hace este cambio'} />
      <span className="field-hint">{faltan > 0 ? `Faltan ${faltan} caracteres.` : 'Quedará en la auditoría con tu nombre, la fecha y la hora.'}</span>
    </label>
  )
}

// ---------- Editar ----------
function ModalEditar({ viaje, onCerrar, onListo }) {
  const opciones = useCarga(() => leerJson('/recorridos/opciones-edicion'), [])
  const [form, setForm] = useState({
    conductor_id: viaje.conductor_id || '',
    vehiculo_id: viaje.vehiculo_id || '',
    fecha_inicio: aLocal(viaje.fecha_inicio),
    fecha_fin: aLocal(viaje.fecha_fin),
    notas: viaje.notas || '',
  })
  const [motivo, setMotivo] = useState('')
  const [estado, setEstado] = useState({ guardando: false, error: '' })
  const cambiar = (campo) => (e) => setForm((f) => ({ ...f, [campo]: e.target.value }))

  // Solo se envía lo que cambió.
  const original = { conductor_id: viaje.conductor_id || '', vehiculo_id: viaje.vehiculo_id || '', fecha_inicio: aLocal(viaje.fecha_inicio), fecha_fin: aLocal(viaje.fecha_fin), notas: viaje.notas || '' }
  const cambios = {}
  for (const k of Object.keys(form)) {
    if (form[k] === original[k]) continue
    if (k.startsWith('fecha_')) cambios[k] = aIso(form[k])
    else cambios[k] = form[k] === '' ? null : form[k]
  }
  const fechasMal = form.fecha_inicio && form.fecha_fin && new Date(form.fecha_fin) < new Date(form.fecha_inicio)
  const listo = Object.keys(cambios).length > 0 && motivo.trim().length >= MOTIVO_MINIMO && !fechasMal && !estado.guardando

  async function guardar(e) {
    e.preventDefault()
    setEstado({ guardando: true, error: '' })
    try {
      await leerJson(`/recorridos/${viaje.id}`, { method: 'PATCH', body: JSON.stringify({ ...cambios, motivo: motivo.trim() }) })
      onListo('Viaje editado. El cambio quedó en el historial.')
    } catch (err) {
      setEstado({ guardando: false, error: err.message })
    }
  }

  const conductores = opciones.datos?.conductores || []
  const vehiculos = opciones.datos?.vehiculos || []
  return (
    <Modal titulo={`Editar el viaje ${viaje.codigo}`} onCerrar={onCerrar}>
      <form onSubmit={guardar} className="form-modal">
        <label className="field">Conductor
          <select className="select" value={form.conductor_id} onChange={cambiar('conductor_id')}>
            <option value="">Sin conductor</option>
            {conductores.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
            {form.conductor_id && !conductores.some((c) => c.id === form.conductor_id) && <option value={form.conductor_id}>{viaje.conductor || 'Conductor actual'}</option>}
          </select>
        </label>
        <label className="field">Vehículo
          <select className="select" value={form.vehiculo_id} onChange={cambiar('vehiculo_id')}>
            <option value="">Sin vehículo</option>
            {vehiculos.map((v) => <option key={v.id} value={v.id}>{v.placa}</option>)}
            {form.vehiculo_id && !vehiculos.some((v) => v.id === form.vehiculo_id) && <option value={form.vehiculo_id}>{viaje.vehiculo || 'Vehículo actual'}</option>}
          </select>
        </label>
        <label className="field">Inicio
          <input className="input" type="datetime-local" value={form.fecha_inicio} onChange={cambiar('fecha_inicio')} />
        </label>
        <label className="field">Fin
          <input className="input" type="datetime-local" value={form.fecha_fin} onChange={cambiar('fecha_fin')} />
        </label>
        {fechasMal && <div className="errorbox" role="alert" style={{ margin: 0 }}>El fin no puede ser anterior al inicio.</div>}
        <label className="field">Notas
          <textarea className="input" rows={2} maxLength={1000} value={form.notas} onChange={cambiar('notas')} />
        </label>
        <p className="field-hint" style={{ margin: 0 }}>El nivel de seguridad, los excesos y las frenadas no se editan: se calculan con las lecturas del viaje.</p>
        <CampoMotivo valor={motivo} onCambio={setMotivo} />
        {estado.error && <div className="errorbox" role="alert" style={{ margin: 0 }}>{estado.error}</div>}
        <div className="acciones-modal">
          <button type="button" className="btn secondary" onClick={onCerrar}>Cancelar</button>
          <button type="submit" className="btn" disabled={!listo}>{estado.guardando ? 'Guardando…' : 'Guardar cambios'}</button>
        </div>
      </form>
    </Modal>
  )
}

function textoImpacto(i) {
  if (!i) return ''
  const partes = [`${i.lecturas} lecturas`, `${i.incidentes} incidentes`]
  if (i.imagenes) partes.push(`${i.imagenes} con imagen`)
  if (Number.isFinite(i.puntos_gps)) partes.push(`${i.puntos_gps} puntos GPS`)
  return partes.join(', ')
}

// ---------- Eliminar (borrado lógico) ----------
function ModalEliminar({ viaje, onCerrar, onListo }) {
  const impacto = useCarga(() => leerJson(`/recorridos/${viaje.id}/impacto`), [viaje.id])
  const [motivo, setMotivo] = useState('')
  const [codigo, setCodigo] = useState('')
  const [estado, setEstado] = useState({ guardando: false, error: '' })
  const listo = motivo.trim().length >= MOTIVO_MINIMO && codigo.trim().toUpperCase() === viaje.codigo && !estado.guardando

  async function eliminar(e) {
    e.preventDefault()
    setEstado({ guardando: true, error: '' })
    try {
      await leerJson(`/recorridos/${viaje.id}`, { method: 'DELETE', body: JSON.stringify({ motivo: motivo.trim() }) })
      onListo(`Viaje ${viaje.codigo} eliminado. Lo puedes restaurar desde Auditoría → Viajes eliminados.`, true)
    } catch (err) {
      setEstado({ guardando: false, error: err.message })
    }
  }

  return (
    <Modal titulo={`Eliminar el viaje ${viaje.codigo}`} onCerrar={onCerrar}>
      <form onSubmit={eliminar} className="form-modal">
        <div className="aviso-impacto">
          {impacto.datos
            ? <>Se ocultarán <b>{textoImpacto(impacto.datos)}</b>. No se borra nada: el viaje deja de verse en el mapa, el historial, los comparativos y los reportes, y queda guardado para la auditoría.</>
            : impacto.error || 'Calculando qué se va a ocultar…'}
        </div>
        <CampoMotivo valor={motivo} onCambio={setMotivo} ayuda="Por ejemplo: viaje de prueba registrado por error" />
        <label className="field">Para confirmar, escribe el código del viaje: <b className="mono">{viaje.codigo}</b>
          <input className="input mono" value={codigo} onChange={(e) => setCodigo(e.target.value)} autoComplete="off" />
        </label>
        {estado.error && <div className="errorbox" role="alert" style={{ margin: 0 }}>{estado.error}</div>}
        <div className="acciones-modal">
          <button type="button" className="btn secondary" onClick={onCerrar}>Cancelar</button>
          <button type="submit" className="btn danger" disabled={!listo}>{estado.guardando ? 'Eliminando…' : 'Eliminar viaje'}</button>
        </div>
      </form>
    </Modal>
  )
}

// ---------- Historial de cambios ----------
function textoCambios(obj) {
  if (!obj || typeof obj !== 'object') return null
  const partes = Object.entries(obj).map(([k, v]) => {
    const valor = v === null || v === undefined || v === '' ? 'vacío'
      : typeof v === 'boolean' ? (v ? 'sí' : 'no')
        : /^\d{4}-\d{2}-\d{2}T/.test(String(v)) ? formatearFechaHora(v) : String(v)
    return `${ETIQUETA_CAMPO[k] || k}: ${valor}`
  })
  return partes.length ? partes.join(' · ') : null
}

export function HistorialCambios({ id, codigo }) {
  const historial = useCarga(() => leerJson(`/recorridos/${id}/historial-auditoria`), [id])
  const [descarga, setDescarga] = useState('')
  const exportar = async (formato) => {
    setDescarga('')
    try {
      await descargarArchivo(`/recorridos/${id}/historial-auditoria/exportar?formato=${formato}`, `historial-${codigo}.${formato}`)
    } catch (e) {
      setDescarga(e.message)
    }
  }
  const eventos = historial.datos?.eventos || []
  return (
    <div className="historial-cambios">
      <div className="historial-cabeza">
        <b>Historial de cambios</b>
        <span>
          <button type="button" className="btn secondary small" onClick={() => exportar('xlsx')}>Exportar Excel</button>{' '}
          <button type="button" className="btn secondary small" onClick={() => exportar('pdf')}>Exportar PDF</button>
        </span>
      </div>
      {descarga && <div className="errorbox" role="alert">{descarga}</div>}
      {historial.cargando && !historial.datos && <div className="empty">Cargando el historial…</div>}
      {historial.error && <div className="errorbox" role="alert">{historial.error}</div>}
      {historial.datos && eventos.length === 0 && <div className="empty">Este viaje no tiene cambios registrados.</div>}
      <ol className="linea-tiempo">
        {[...eventos].reverse().map((e) => {
          const antes = textoCambios(e.antes)
          const despues = textoCambios(e.despues)
          return (
            <li key={e.id}>
              <div className="lt-cabeza">
                <b>{e.etiqueta}</b>
                <span className="mono">{formatearFechaHora(e.fecha)}</span>
              </div>
              <div className="lt-detalle">
                {e.responsable ? `${e.responsable.nombre}${e.rol ? ` (${e.rol})` : ''}` : 'Sistema'}
                {e.motivo && <> · Motivo: «{e.motivo}»</>}
              </div>
              {(antes || despues) && <div className="lt-detalle">Antes: {antes || '—'} → Después: {despues || '—'}</div>}
              {e.impacto && (Number.isFinite(e.impacto.lecturas) || 'nivel_seguridad_antes' in e.impacto) && (
                <div className="lt-detalle">
                  Impacto: {textoImpacto(e.impacto)}
                  {'nivel_seguridad_antes' in e.impacto && ` · nivel de seguridad ${e.impacto.nivel_seguridad_antes ?? '—'} → ${e.impacto.nivel_seguridad_despues ?? '—'}`}
                </div>
              )}
            </li>
          )
        })}
      </ol>
    </div>
  )
}

// ---------- Panel del viaje (Mapa) ----------
export function PanelViaje({ recorridoId, onEliminado }) {
  const [version, setVersion] = useState(0)
  const detalle = useCarga(() => leerJson(`/recorridos/${recorridoId}/detalle`), [recorridoId, version])
  const [modal, setModal] = useState('')
  const [verHistorial, setVerHistorial] = useState(false)
  const [aviso, setAviso] = useState('')
  const v = detalle.datos

  const listo = (mensaje, eliminado) => {
    setModal('')
    setAviso(mensaje)
    if (eliminado) onEliminado?.()
    else setVersion((n) => n + 1)
  }

  if (detalle.error) return <div className="errorbox" role="alert" style={{ margin: '0 0 12px' }}>{detalle.error}</div>
  if (!v) return <div className="panel"><div className="empty">Cargando el viaje…</div></div>
  const e = v.estadisticas || {}
  return (
    <div className="panel panel-viaje">
      <div className="panel-head">
        <h2>Viaje <span className="mono">{v.codigo}</span>{v.en_curso ? ' · en curso' : ''}</h2>
        <span className="chips">
          {puede('editar') && <button type="button" className="btn secondary small" onClick={() => setModal('editar')}>Editar</button>}
          {puede('eliminar') && (
            <button type="button" className="btn danger small" disabled={v.en_curso} title={v.en_curso ? 'El conductor debe finalizarlo primero' : ''}
              onClick={() => setModal('eliminar')}>Eliminar</button>
          )}
          {puede('historial') && (
            <button type="button" className="btn secondary small" onClick={() => setVerHistorial((x) => !x)}>
              {verHistorial ? 'Ocultar historial' : 'Historial de cambios'}
            </button>
          )}
        </span>
      </div>
      <div className="pad">
        {aviso && <div className="okbox" role="status" style={{ marginTop: 0 }}>{aviso}</div>}
        <div className="viaje-datos">
          <span><small>Conductor</small>{v.conductor || '—'}</span>
          <span><small>Vehículo</small>{v.vehiculo || '—'}</span>
          <span><small>Inicio</small>{formatearFechaHora(v.fecha_inicio)}</span>
          <span><small>Fin</small>{v.fecha_fin ? formatearFechaHora(v.fecha_fin) : 'En curso'}</span>
          <span><small>Nivel de seguridad</small>{e.nivel_seguridad ?? '—'} / 100</span>
          <span><small>Excesos · frenadas · incidentes</small>{e.excesos_velocidad ?? 0} · {e.frenadas_bruscas ?? 0} · {e.total_incidentes ?? 0}</span>
        </div>
        {v.notas && <p className="field-hint">Notas: {v.notas}</p>}
        {verHistorial && <HistorialCambios key={version} id={v.id} codigo={v.codigo} />}
      </div>
      {modal === 'editar' && <ModalEditar viaje={v} onCerrar={() => setModal('')} onListo={listo} />}
      {modal === 'eliminar' && <ModalEliminar viaje={v} onCerrar={() => setModal('')} onListo={listo} />}
    </div>
  )
}

// ---------- Viajes eliminados (Auditoría, administrador) ----------
function ModalRestaurarOBorrar({ viaje, modo, onCerrar, onListo }) {
  const definitivo = modo === 'definitivo'
  const [motivo, setMotivo] = useState('')
  const [codigo, setCodigo] = useState('')
  const [estado, setEstado] = useState({ guardando: false, error: '' })
  const listo = motivo.trim().length >= MOTIVO_MINIMO && (!definitivo || codigo.trim().toUpperCase() === viaje.codigo) && !estado.guardando

  async function enviar(e) {
    e.preventDefault()
    setEstado({ guardando: true, error: '' })
    try {
      if (definitivo) {
        await leerJson(`/recorridos/${viaje.id}/definitivo`, { method: 'DELETE', body: JSON.stringify({ motivo: motivo.trim(), confirmacion: codigo.trim() }) })
        onListo(`Viaje ${viaje.codigo} borrado definitivamente. Su historial sigue en la auditoría.`)
      } else {
        await leerJson(`/recorridos/${viaje.id}/restaurar`, { method: 'POST', body: JSON.stringify({ motivo: motivo.trim() }) })
        onListo(`Viaje ${viaje.codigo} restaurado: vuelve a verse en el mapa, el historial y los reportes.`)
      }
    } catch (err) {
      setEstado({ guardando: false, error: err.message })
    }
  }

  return (
    <Modal titulo={`${definitivo ? 'Borrar definitivamente' : 'Restaurar'} el viaje ${viaje.codigo}`} onCerrar={onCerrar}>
      <form onSubmit={enviar} className="form-modal">
        {definitivo && (
          <div className="aviso-impacto grave">
            Esto <b>no se puede deshacer</b>: se borran el viaje, sus lecturas, su ruta GPS, sus incidentes con sus imágenes y sus alertas enviadas.
            En la auditoría queda el registro de lo que se borró, sin las imágenes.
          </div>
        )}
        <CampoMotivo valor={motivo} onCambio={setMotivo} />
        {definitivo && (
          <label className="field">Para confirmar, escribe el código del viaje: <b className="mono">{viaje.codigo}</b>
            <input className="input mono" value={codigo} onChange={(e) => setCodigo(e.target.value)} autoComplete="off" />
          </label>
        )}
        {estado.error && <div className="errorbox" role="alert" style={{ margin: 0 }}>{estado.error}</div>}
        <div className="acciones-modal">
          <button type="button" className="btn secondary" onClick={onCerrar}>Cancelar</button>
          <button type="submit" className={`btn ${definitivo ? 'danger' : ''}`} disabled={!listo}>
            {estado.guardando ? 'Guardando…' : definitivo ? 'Borrar definitivamente' : 'Restaurar viaje'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

export function ViajesEliminados() {
  const [version, setVersion] = useState(0)
  const lista = useCarga(() => leerJson('/recorridos/eliminados'), [version])
  const [accion, setAccion] = useState(null) // { viaje, modo }
  const [historial, setHistorial] = useState(null)
  const [aviso, setAviso] = useState('')
  if (!puede('restaurar')) return null
  const viajes = lista.datos || []
  return (
    <div className="panel" style={{ marginBottom: 14 }}>
      <div className="panel-head">
        <h2>Viajes eliminados ({viajes.length})</h2>
        <span className="panel-note">Ocultos en el mapa, el historial y los reportes</span>
      </div>
      {aviso && <div className="okbox" role="status" style={{ margin: 14 }}>{aviso}</div>}
      {lista.error && <div className="errorbox" role="alert">{lista.error}</div>}
      {lista.datos && viajes.length === 0 && <div className="empty">No hay viajes eliminados.</div>}
      {viajes.length > 0 && (
        <div className="tablewrap">
          <table>
            <thead><tr><th>Código</th><th>Conductor</th><th>Inicio</th><th>Eliminado</th><th>Motivo</th><th /></tr></thead>
            <tbody>
              {viajes.map((v) => (
                <tr className="tdata" key={v.id}>
                  <td className="mono">{v.codigo}</td>
                  <td>{v.conductor || '—'}</td>
                  <td className="mono">{formatearFechaHora(v.fecha_inicio)}</td>
                  <td className="mono">{formatearFechaHora(v.eliminado_en)}</td>
                  <td>{v.motivo_eliminacion || '—'}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button type="button" className="btn secondary small" onClick={() => setHistorial(historial?.id === v.id ? null : v)}>Historial</button>{' '}
                    <button type="button" className="btn small" onClick={() => setAccion({ viaje: v, modo: 'restaurar' })}>Restaurar</button>{' '}
                    <button type="button" className="btn danger small" onClick={() => setAccion({ viaje: v, modo: 'definitivo' })}>Borrar</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {historial && <div className="pad"><HistorialCambios key={`${historial.id}-${version}`} id={historial.id} codigo={historial.codigo} /></div>}
      {accion && (
        <ModalRestaurarOBorrar
          viaje={accion.viaje}
          modo={accion.modo}
          onCerrar={() => setAccion(null)}
          onListo={(m) => { setAccion(null); setAviso(m); setHistorial(null); setVersion((n) => n + 1) }}
        />
      )}
    </div>
  )
}
