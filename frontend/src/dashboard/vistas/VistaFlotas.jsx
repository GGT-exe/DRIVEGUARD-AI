import { useState } from 'react'
import { leerJson } from '../datos'
import { useCarga } from '../useCarga'

// US-34 — Flotas: crear flotas y asignar conductores, vehículos y usuarios.
// Un supervisor o gerente asignado a una flota solo ve y recibe las alertas de esa flota.

export default function VistaFlotas() {
  const flotas = useCarga(() => leerJson('/flotas'), [])
  const miembros = useCarga(() => leerJson('/flotas/miembros'), [])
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
      miembros.recargar()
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
        <form onSubmit={crear} className="cam-actions">
          <input className="input" placeholder="Nombre de la nueva flota" value={nombre} maxLength={100} onChange={(e) => setNombre(e.target.value)} />
          <button type="submit" className="btn" disabled={trabajando || !nombre.trim()}>Crear flota</button>
        </form>
        {mensaje && <div className={mensaje.tipo === 'ok' ? 'okbox' : 'errorbox'} role="status" style={{ margin: '0 16px 16px' }}>{mensaje.texto}</div>}
        {flotas.error && <div className="errorbox" role="alert">{flotas.error}</div>}
        {lista.map((f) => (
          <div className="repRow" key={f.id}>
            <div><div>{f.nombre}</div><div className="alert-sub">{f.descripcion || 'Sin descripción'}</div></div>
            <div style={{ textAlign: 'right' }}><b className="mono">{f.conductores}</b><div className="alert-sub">conductores · {f.vehiculos} vehículos</div></div>
          </div>
        ))}
        {!flotas.cargando && lista.length === 0 && <div className="empty">Aún no hay flotas. Mientras no existan, todos ven todo, como antes.</div>}
      </div>

      <div className="panel">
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
      </div>
    </div>
  )
}
