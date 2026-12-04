// «Mi vehículo» (US-48): el conductor registra el vehículo que maneja y elige con cuál hace el viaje.
// El vehículo queda en su flota (pestaña Flotas) y sirve para filtrar por tipo de vehículo en el Historial.
import { useEffect, useState } from 'react'
import { leerJson } from './datos'

const ETIQUETA_TIPO = { carro: 'Carro', camioneta: 'Camioneta', 'camión': 'Camión', bus: 'Bus', buseta: 'Buseta', moto: 'Moto', otro: 'Otro' }
const VACIO = { tipo: 'carro', placa: '', marca: '', modelo: '' }

const describirVehiculo = (v) =>
  `${ETIQUETA_TIPO[v.tipo] || v.tipo} · ${v.placa}${v.marca || v.modelo ? ` (${[v.marca, v.modelo].filter(Boolean).join(' ')})` : ''}`

export default function MiVehiculo({ vehiculoId, onCambiar, bloqueado }) {
  const [vehiculos, setVehiculos] = useState(null)
  const [tipos, setTipos] = useState(Object.keys(ETIQUETA_TIPO))
  const [modo, setModo] = useState(null) // null | 'nuevo' | 'corregir'
  const [form, setForm] = useState(VACIO)
  const [error, setError] = useState('')
  const [guardando, setGuardando] = useState(false)

  const cargar = async (elegir) => {
    try {
      const r = await leerJson('/mis-vehiculos')
      setVehiculos(r.vehiculos)
      if (r.tipos?.length) setTipos(r.tipos)
      const preferido = elegir || (r.vehiculos.some((v) => v.id === vehiculoId) ? vehiculoId : r.vehiculos[0]?.id)
      if (preferido !== vehiculoId) onCambiar(preferido || null)
    } catch (e) {
      setError(e.message)
      setVehiculos([])
    }
  }
  useEffect(() => {
    let vigente = true
    leerJson('/mis-vehiculos')
      .then((r) => {
        if (!vigente) return
        setVehiculos(r.vehiculos)
        if (r.tipos?.length) setTipos(r.tipos)
        onCambiar(r.vehiculos[0]?.id || null)
      })
      .catch((e) => { if (vigente) { setError(e.message); setVehiculos([]) } })
    return () => { vigente = false }
    // Solo al abrir la pantalla.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const elegido = vehiculos?.find((v) => v.id === vehiculoId)

  const abrir = (m) => {
    setError('')
    setModo(m)
    setForm(m === 'corregir' && elegido
      ? { tipo: elegido.tipo, placa: elegido.placa, marca: elegido.marca || '', modelo: elegido.modelo || '' }
      : VACIO)
  }

  const guardar = async (e) => {
    e.preventDefault()
    setError('')
    setGuardando(true)
    try {
      const cuerpo = JSON.stringify(form)
      const v = modo === 'corregir'
        ? await leerJson(`/mis-vehiculos/${elegido.id}`, { method: 'PATCH', body: cuerpo })
        : await leerJson('/mis-vehiculos', { method: 'POST', body: cuerpo })
      setModo(null)
      await cargar(v.id)
    } catch (err) {
      setError(err.message)
    } finally {
      setGuardando(false)
    }
  }

  const cambiar = (campo) => (e) => setForm((f) => ({ ...f, [campo]: e.target.value }))

  return (
    <div className="viaje-vehiculo">
      <div className="viaje-vehiculo-fila">
        <b>Vehículo:</b>
        {vehiculos === null && <span>Cargando…</span>}
        {vehiculos?.length === 0 && !modo && <span>No has registrado tu vehículo.</span>}
        {vehiculos?.length === 1 && <span>{describirVehiculo(vehiculos[0])}</span>}
        {vehiculos?.length > 1 && (
          <select className="select" value={vehiculoId || ''} disabled={bloqueado} onChange={(e) => onCambiar(e.target.value)} aria-label="Vehículo del viaje">
            {vehiculos.map((v) => <option key={v.id} value={v.id}>{describirVehiculo(v)}</option>)}
          </select>
        )}
        {!modo && vehiculos && (
          <span className="viaje-vehiculo-acciones">
            <button type="button" className="login-link" onClick={() => abrir('nuevo')}>{vehiculos.length ? 'Agregar otro' : 'Agregar mi vehículo'}</button>
            {elegido && <button type="button" className="login-link" onClick={() => abrir('corregir')}>Corregir</button>}
          </span>
        )}
      </div>
      {bloqueado && vehiculos?.length > 1 && <span className="field-hint">El vehículo se elige antes de iniciar el viaje.</span>}
      {error && <div className="errorbox" role="alert">{error}</div>}
      {modo && (
        <form className="viaje-vehiculo-form" onSubmit={guardar}>
          <label className="field">Tipo
            <select className="select" value={form.tipo} onChange={cambiar('tipo')}>
              {tipos.map((t) => <option key={t} value={t}>{ETIQUETA_TIPO[t] || t}</option>)}
            </select>
          </label>
          <label className="field">Placa
            <input className="input" value={form.placa} onChange={cambiar('placa')} maxLength={10} placeholder="ABC123" autoCapitalize="characters" required />
          </label>
          <label className="field">Marca (opcional)
            <input className="input" value={form.marca} onChange={cambiar('marca')} maxLength={50} placeholder="Chevrolet" />
          </label>
          <label className="field">Modelo (opcional)
            <input className="input" value={form.modelo} onChange={cambiar('modelo')} maxLength={50} placeholder="Spark" />
          </label>
          <div className="viaje-vehiculo-botones">
            <button type="submit" className="btn" disabled={guardando}>{guardando ? 'Guardando…' : 'Guardar'}</button>
            <button type="button" className="btn secondary" onClick={() => { setModo(null); setError('') }}>Cancelar</button>
          </div>
        </form>
      )}
    </div>
  )
}
