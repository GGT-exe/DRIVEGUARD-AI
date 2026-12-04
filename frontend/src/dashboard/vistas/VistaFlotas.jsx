import { useState } from 'react'
import { obtenerUsuario } from '../../api'
import { leerJson } from '../datos'
import { ROLES, rolDe } from '../roles'
import { useCarga } from '../useCarga'

// US-34 — Flotas: crear flotas y asignar conductores, vehículos y usuarios (administrador).
// Editar y eliminar una flota: administrador y gerente (un gerente con flota asignada, solo la suya).
// Eliminar solo funciona con la flota vacía; cada cambio pide motivo y queda en la auditoría.
// Un supervisor o gerente asignado a una flota solo ve y recibe las alertas de esa flota.

const MOTIVO_MINIMO = 10

// Formulario en línea para editar o eliminar una flota.
function AccionFlota({ flota, modo, onListo, onCancelar }) {
  const editar = modo === 'editar'
  const [nombre, setNombre] = useState(flota.nombre)
  const [descripcion, setDescripcion] = useState(flota.descripcion || '')
  const [motivo, setMotivo] = useState('')
  const [confirmacion, setConfirmacion] = useState('')
  const [estado, setEstado] = useState({ guardando: false, error: '' })
  const cambios = {}
  if (nombre.trim() !== flota.nombre) cambios.nombre = nombre.trim()
  if (descripcion.trim() !== (flota.descripcion || '')) cambios.descripcion = descripcion.trim() || null
  const listo = motivo.trim().length >= MOTIVO_MINIMO && !estado.guardando
    && (editar ? Object.keys(cambios).length > 0 && nombre.trim() : confirmacion.trim() === flota.nombre)

  async function enviar(e) {
    e.preventDefault()
    setEstado({ guardando: true, error: '' })
    try {
      await leerJson(`/flotas/${flota.id}`, editar
        ? { method: 'PATCH', body: JSON.stringify({ ...cambios, motivo: motivo.trim() }) }
        : { method: 'DELETE', body: JSON.stringify({ motivo: motivo.trim(), confirmacion: confirmacion.trim() }) })
      onListo(editar ? `Flota «${nombre.trim()}» actualizada.` : `Flota «${flota.nombre}» eliminada.`)
    } catch (err) {
      setEstado({ guardando: false, error: err.message })
    }
  }

  return (
    <form className="form-modal flota-accion" onSubmit={enviar}>
      {editar ? (
        <>
          <label className="field">Nombre<input className="input" value={nombre} maxLength={100} onChange={(e) => setNombre(e.target.value)} /></label>
          <label className="field">Descripción<input className="input" value={descripcion} maxLength={300} onChange={(e) => setDescripcion(e.target.value)} /></label>
        </>
      ) : (
        <div className="aviso-impacto grave">
          Solo se puede eliminar una flota vacía. Si tiene conductores, vehículos o usuarios, primero muévelos a otra flota o a «Sin flota».
        </div>
      )}
      <label className="field">Motivo (obligatorio)
        <input className="input" value={motivo} maxLength={500} onChange={(e) => setMotivo(e.target.value)} placeholder="Por qué se hace este cambio" />
        <span className="field-hint">{motivo.trim().length < MOTIVO_MINIMO ? `Faltan ${MOTIVO_MINIMO - motivo.trim().length} caracteres.` : 'Quedará en la auditoría con tu nombre, la fecha y la hora.'}</span>
      </label>
      {!editar && (
        <label className="field">Para confirmar, escribe el nombre de la flota: <b>{flota.nombre}</b>
          <input className="input" value={confirmacion} onChange={(e) => setConfirmacion(e.target.value)} autoComplete="off" />
        </label>
      )}
      {estado.error && <div className="errorbox" role="alert" style={{ margin: 0 }}>{estado.error}</div>}
      <div className="acciones-modal">
        <button type="button" className="btn secondary small" onClick={onCancelar}>Cancelar</button>
        <button type="submit" className={`btn small ${editar ? '' : 'danger'}`} disabled={!listo}>
          {estado.guardando ? 'Guardando…' : editar ? 'Guardar cambios' : 'Eliminar flota'}
        </button>
      </div>
    </form>
  )
}

export default function VistaFlotas() {
  const usuario = obtenerUsuario()
  const esAdmin = rolDe(usuario) === ROLES.ADMINISTRADOR
  const flotas = useCarga(() => leerJson('/flotas'), [])
  const miembros = useCarga(() => (esAdmin ? leerJson('/flotas/miembros') : null), [esAdmin])
  const [accion, setAccion] = useState(null) // { id, modo }
  const [nombre, setNombre] = useState('')
  const [mensaje, setMensaje] = useState(null)
  const [trabajando, setTrabajando] = useState(false)

  const lista = Array.isArray(flotas.datos) ? flotas.datos : []
  const nombreFlota = Object.fromEntries(lista.map((f) => [f.id, f.nombre]))

  const ejecutar = async (accion, textoOk) => {
    setTrabajando(true)
    setMensaje(null)
    try {
      const r = await accion()
      setMensaje({ tipo: 'ok', texto: r?.aviso ? `${textoOk} ${r.aviso}` : textoOk })
      flotas.recargar()
      if (esAdmin) miembros.recargar()
    } catch (err) {
      setMensaje({ tipo: 'error', texto: err.message })
    } finally {
      setTrabajando(false)
    }
  }

  const crear = (e) => {
    e.preventDefault()
    if (!nombre.trim()) return
    ejecutar(() => leerJson('/flotas', { method: 'POST', body: JSON.stringify({ nombre: nombre.trim() }) }), `Flota "${nombre.trim()}" creada.`)
    setNombre('')
  }

  const asignar = (tipo, id, flota_id) =>
    ejecutar(
      () => leerJson('/flotas/asignar', { method: 'PUT', body: JSON.stringify({ tipo, id, flota_id: flota_id || null }) }),
      flota_id ? `Asignado a ${nombreFlota[flota_id]}.` : 'Quedó sin flota.'
    )

  const Selector = ({ tipo, item }) => (
    <select className="select" value={item.flota_id || ''} disabled={trabajando} onChange={(e) => asignar(tipo, item.id, e.target.value)}>
      <option value="">Sin flota (ve todas)</option>
      {lista.map((f) => <option key={f.id} value={f.id}>{f.nombre}</option>)}
    </select>
  )

  const m = miembros.datos || { conductores: [], usuarios: [], vehiculos: [] }

  return (
    <div className="listgrid">
      <div className="panel">
        <div className="panel-head"><h2>Flotas</h2><span className="panel-note">{lista.length} registradas</span></div>
        {esAdmin && (
          <form onSubmit={crear} className="cam-actions">
            <input className="input" placeholder="Nombre de la nueva flota" value={nombre} maxLength={100} onChange={(e) => setNombre(e.target.value)} />
            <button type="submit" className="btn" disabled={trabajando || !nombre.trim()}>Crear flota</button>
          </form>
        )}
        {mensaje && <div className={mensaje.tipo === 'ok' ? 'okbox' : 'errorbox'} role="status" style={{ margin: '0 16px 16px' }}>{mensaje.texto}</div>}
        {flotas.error && <div className="errorbox" role="alert">{flotas.error}</div>}
        {lista.map((f) => (
          <div key={f.id}>
            <div className="repRow">
              <div><div>{f.nombre}</div><div className="alert-sub">{f.descripcion || 'Sin descripción'}</div></div>
              <div style={{ textAlign: 'right' }}>
                <b className="mono">{f.conductores}</b><div className="alert-sub">conductores · {f.vehiculos} vehículos</div>
                <div className="chips" style={{ justifyContent: 'flex-end', marginTop: 6 }}>
                  <button type="button" className="btn secondary small" onClick={() => setAccion({ id: f.id, modo: 'editar' })}>Editar</button>
                  <button type="button" className="btn danger small" onClick={() => setAccion({ id: f.id, modo: 'eliminar' })}>Eliminar</button>
                </div>
              </div>
            </div>
            {accion?.id === f.id && (
              <AccionFlota
                key={accion.modo}
                flota={f}
                modo={accion.modo}
                onCancelar={() => setAccion(null)}
                onListo={(texto) => { setAccion(null); setMensaje({ tipo: 'ok', texto }); flotas.recargar(); if (esAdmin) miembros.recargar() }}
              />
            )}
          </div>
        ))}
        {!flotas.cargando && lista.length === 0 && <div className="empty">Aún no hay flotas. Mientras no existan, todos ven todo, como antes.</div>}
      </div>

      {esAdmin && <div className="panel">
        <div className="panel-head"><h2>Asignaciones</h2></div>
        {miembros.error && <div className="errorbox" role="alert">{miembros.error}</div>}
        <div style={{ maxHeight: 520, overflowY: 'auto' }}>
          <h3 className="sec" style={{ margin: '12px 16px 4px' }}>Usuarios del dashboard</h3>
          {m.usuarios.filter((u) => u.rol !== 'conductor').map((u) => (
            <div className="repRow" key={u.id}><div><div>{u.nombre}</div><div className="alert-sub">{u.rol}</div></div><Selector tipo="usuario" item={u} /></div>
          ))}
          <h3 className="sec" style={{ margin: '12px 16px 4px' }}>Conductores</h3>
          {m.conductores.map((c) => (
            <div className="repRow" key={c.id}><div>{c.nombre}</div><Selector tipo="conductor" item={c} /></div>
          ))}
          <h3 className="sec" style={{ margin: '12px 16px 4px' }}>Vehículos</h3>
          {m.vehiculos.map((v) => (
            <div className="repRow" key={v.id}><div className="mono">{v.placa}</div><Selector tipo="vehiculo" item={v} /></div>
          ))}
        </div>
        <p className="field-hint" style={{ padding: '0 16px 16px' }}>Un usuario que cambia de flota debe cerrar sesión y volver a entrar.</p>
      </div>}
    </div>
  )
}
