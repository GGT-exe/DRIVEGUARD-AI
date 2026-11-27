import { useState } from 'react'
import { leerJson } from '../datos'
import { useCarga } from '../useCarga'
import { PERMISOS_POR_ROL, ROLES, ETIQUETA_ROL, rolDe } from '../roles'
import { obtenerUsuario } from '../../api'

const VACIO = { nombre: '', correo: '', contrasena: '', rol: 'supervisor' }
const OPCIONES_ROL = [ROLES.CONDUCTOR, ROLES.SUPERVISOR, ROLES.GERENTE, ROLES.ADMINISTRADOR]

export default function VistaUsuarios() {
  const [abierto, setAbierto] = useState(false)
  const [form, setForm] = useState(VACIO)
  const [error, setError] = useState('')
  const [exito, setExito] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [guardandoId, setGuardandoId] = useState(null)

  const usuarios = useCarga(() => leerJson('/usuarios'), [])
  const yo = obtenerUsuario()
  const cambiar = (campo) => (e) => setForm((f) => ({ ...f, [campo]: e.target.value }))

  // US-19 — cambiar el rol o activar/desactivar un usuario
  const actualizar = async (u, cambios, mensaje) => {
    setError('')
    setExito('')
    setGuardandoId(u.id)
    try {
      const r = await leerJson(`/usuarios/${u.id}`, { method: 'PUT', body: JSON.stringify(cambios) })
      setExito(`${mensaje}${r.aviso ? ` ${r.aviso}` : ''}`)
      usuarios.recargar()
    } catch (err) {
      setError(err.message)
    } finally {
      setGuardandoId(null)
    }
  }

  const crear = async (e) => {
    e.preventDefault()
    setError('')
    setExito('')
    if (form.contrasena.length < 8) {
      setError('La contraseña debe tener al menos 8 caracteres.')
      return
    }
    setEnviando(true)
    try {
      // US-19 — /usuarios (solo administrador) respeta el rol elegido; /registro crea siempre conductores.
      await leerJson('/usuarios', {
        method: 'POST',
        body: JSON.stringify({ ...form, nombre: form.nombre.trim(), correo: form.correo.trim() }),
      })
      setExito(`Usuario ${form.correo.trim()} creado como ${ETIQUETA_ROL[form.rol] || form.rol}.`)
      setForm(VACIO)
      setAbierto(false)
      usuarios.recargar()
    } catch (err) {
      setError(err.message)
    } finally {
      setEnviando(false)
    }
  }

  const lista = Array.isArray(usuarios.datos) ? usuarios.datos : []

  return (
    <div className="listgrid">
      <div className="panel">
        <div className="panel-head">
          <h2>Usuarios del sistema</h2>
          <button type="button" className="btn small" onClick={() => { setAbierto(true); setError(''); setExito('') }}>+ Agregar usuario</button>
        </div>
        {exito && <div className="okbox" role="status" style={{ margin: '12px 16px' }}>{exito}</div>}
        {error && !abierto && <div className="errorbox" role="alert" style={{ margin: '12px 16px' }}>{error}</div>}
        {usuarios.error && <div className="errorbox" role="alert">{usuarios.error}</div>}
        <div className="tablewrap">
          <table>
            <thead><tr><th>Usuario</th><th>Rol</th><th>Estado</th><th></th></tr></thead>
            <tbody>
              {lista.map((u) => {
                const esYo = yo?.id === u.id
                const ocupado = guardandoId === u.id
                return (
                  <tr className="tdata" key={u.id}>
                    <td>
                      <div>{u.nombre}{esYo && <span className="alert-sub"> (tú)</span>}</div>
                      <div className="alert-sub">{u.correo}</div>
                    </td>
                    <td>
                      <select
                        className="select"
                        aria-label={`Rol de ${u.nombre}`}
                        value={rolDe(u)}
                        disabled={esYo || ocupado}
                        onChange={(e) => actualizar(u, { rol: e.target.value }, `Rol de ${u.correo} cambiado a ${ETIQUETA_ROL[e.target.value]}.`)}
                      >
                        {OPCIONES_ROL.map((r) => <option key={r} value={r}>{ETIQUETA_ROL[r]}</option>)}
                      </select>
                    </td>
                    <td><span className={`badge ${u.activo ? 'ok' : 'neutral'}`}>{u.activo ? 'Activo' : 'Inactivo'}</span></td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {!esYo && (
                        <button
                          type="button"
                          className="btn small"
                          disabled={ocupado}
                          onClick={() => actualizar(u, { activo: !u.activo }, `${u.correo} ${u.activo ? 'desactivado: ya no puede iniciar sesión' : 'activado'}.`)}
                        >
                          {u.activo ? 'Desactivar' : 'Activar'}
                        </button>
                      )}{' '}
                      <button
                        type="button"
                        className="btn small secondary"
                        disabled={ocupado}
                        onClick={() => {
                          const nueva = window.prompt(`Contraseña nueva para ${u.correo} (mínimo 8 caracteres). Entrégasela a la persona y pídele que la cambie con «¿Olvidaste tu contraseña?».`)
                          if (nueva === null) return
                          if (nueva.length < 8) { setError('La contraseña debe tener al menos 8 caracteres.'); return }
                          actualizar(u, { contrasena: nueva }, `Contraseña de ${u.correo} actualizada.`)
                        }}
                      >
                        Nueva contraseña
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {usuarios.cargando && <div className="empty">Cargando…</div>}
      </div>

      <div className="panel">
        <div className="panel-head"><h2>Permisos por rol</h2></div>
        {PERMISOS_POR_ROL.map((p) => (
          <div key={p.rol} style={{ padding: '12px 16px', borderBottom: '1px solid var(--line)' }}>
            <div style={{ fontSize: 13, fontWeight: 600 }}>{p.rol}</div>
            <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 2 }}>{p.desc}</div>
          </div>
        ))}
      </div>

      {abierto && (
        <>
          <div className="overlay" onClick={() => setAbierto(false)} />
          <aside className="drawer" aria-label="Agregar usuario">
            <div className="drawer-head">
              <h3>Agregar usuario</h3>
              <button type="button" className="drawer-close" onClick={() => setAbierto(false)} aria-label="Cerrar">✕</button>
            </div>
            <form className="drawer-body" onSubmit={crear}>
              <label className="field" style={{ marginBottom: 12 }}>Nombre
                <input className="input wide" required value={form.nombre} onChange={cambiar('nombre')} />
              </label>
              <label className="field" style={{ marginBottom: 12 }}>Correo
                <input className="input wide" type="email" required value={form.correo} onChange={cambiar('correo')} />
              </label>
              <label className="field" style={{ marginBottom: 12 }}>Contraseña (mínimo 8 caracteres)
                <input className="input wide" type="password" required autoComplete="new-password" value={form.contrasena} onChange={cambiar('contrasena')} />
              </label>
              <label className="field" style={{ marginBottom: 12 }}>Rol
                <select className="select" value={form.rol} onChange={cambiar('rol')}>
                  {OPCIONES_ROL.map((r) => <option key={r} value={r}>{ETIQUETA_ROL[r]}</option>)}
                </select>
              </label>
              {error && <div className="errorbox" role="alert" style={{ margin: '0 0 12px' }}>{error}</div>}
              <button type="submit" className="btn" disabled={enviando}>{enviando ? 'Creando…' : 'Crear usuario'}</button>
            </form>
          </aside>
        </>
      )}
    </div>
  )
}
