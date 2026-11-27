import { useState } from 'react'
import { API_URL, guardarSesion } from './api'
import './dashboard/dashboard.css'
import { Eslogan, Imagotipo } from './marca/Marca'

// Historia 18 — inicio de sesión, registro de conductores y «¿Olvidaste tu contraseña?».
// modo: 'login' | 'registro' | 'recuperar' (paso 1: pedir código; paso 2: código + contraseña nueva)

const SIN_CONEXION = 'No se pudo conectar con el servidor. Si lleva un rato sin usarse puede tardar hasta un minuto en despertar: vuelve a intentarlo.'

async function llamar(ruta, cuerpo) {
  let respuesta
  try {
    respuesta = await fetch(`${API_URL}${ruta}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cuerpo),
    })
  } catch {
    throw new Error(SIN_CONEXION)
  }
  const datos = await respuesta.json().catch(() => ({}))
  return { respuesta, datos }
}

const TITULOS = { login: 'Iniciar sesión', registro: 'Crear una cuenta', recuperar: 'Recuperar contraseña' }

function Login({ onLogin }) {
  const [modo, setModo] = useState('login')
  const [paso, setPaso] = useState(1)
  const [nombre, setNombre] = useState('')
  const [correo, setCorreo] = useState('')
  const [contrasena, setContrasena] = useState('')
  const [confirmacion, setConfirmacion] = useState('')
  const [codigo, setCodigo] = useState('')
  const [error, setError] = useState('')
  const [exito, setExito] = useState('')
  const [enviando, setEnviando] = useState(false)

  const cambiarModo = (nuevo) => {
    setModo(nuevo)
    setPaso(1)
    setError('')
    setExito('')
    setContrasena('')
    setConfirmacion('')
    setCodigo('')
  }

  const enviar = async (evento) => {
    evento.preventDefault()
    setError('')
    setExito('')
    setEnviando(true)

    try {
      if (modo === 'registro') {
        if (contrasena.length < 8) throw new Error('La contraseña debe tener al menos 8 caracteres.')
        if (contrasena !== confirmacion) throw new Error('Las contraseñas no coinciden.')
        const { respuesta, datos } = await llamar('/registro', { nombre: nombre.trim(), correo: correo.trim(), contrasena })
        if (!respuesta.ok) throw new Error(datos.error || 'No se pudo crear la cuenta.')
        cambiarModo('login')
        setExito('Cuenta creada. Ahora inicia sesión con tus datos.')
        return
      }

      if (modo === 'recuperar' && paso === 1) {
        const { respuesta, datos } = await llamar('/recuperar/solicitar', { correo: correo.trim() })
        if (!respuesta.ok) throw new Error(datos.error || 'No se pudo enviar el código.')
        setPaso(2)
        // Solo en desarrollo, sin correo configurado, el servidor devuelve el código para poder probar.
        setExito(datos.codigo_desarrollo
          ? `${datos.mensaje} (Modo prueba sin correo configurado: el código es ${datos.codigo_desarrollo})`
          : datos.mensaje)
        return
      }

      if (modo === 'recuperar' && paso === 2) {
        if (contrasena.length < 8) throw new Error('La contraseña nueva debe tener al menos 8 caracteres.')
        if (contrasena !== confirmacion) throw new Error('Las contraseñas no coinciden.')
        const { respuesta, datos } = await llamar('/recuperar/restablecer', { correo: correo.trim(), codigo: codigo.trim(), nueva_contrasena: contrasena })
        if (!respuesta.ok) throw new Error(datos.error || 'No se pudo cambiar la contraseña.')
        cambiarModo('login')
        setExito(datos.mensaje || 'Tu contraseña cambió. Ya puedes iniciar sesión.')
        return
      }

      const { respuesta, datos } = await llamar('/login', { correo: correo.trim(), contrasena })
      if (!respuesta.ok) {
        throw new Error(respuesta.status === 401 ? 'Correo o contraseña incorrectos.' : datos.error || 'No se pudo iniciar sesión.')
      }
      guardarSesion(datos.token, datos.usuario)
      onLogin(datos.usuario)
    } catch (err) {
      setError(err.message || SIN_CONEXION)
    } finally {
      setEnviando(false)
    }
  }

  const pideContrasenaNueva = modo === 'registro' || (modo === 'recuperar' && paso === 2)
  const textoBoton = {
    login: enviando ? 'Ingresando…' : 'Ingresar',
    registro: enviando ? 'Creando cuenta…' : 'Crear cuenta',
    recuperar: paso === 1 ? (enviando ? 'Enviando código…' : 'Enviarme el código') : (enviando ? 'Guardando…' : 'Cambiar contraseña'),
  }[modo]

  return (
    <main className="login-page">
      <form onSubmit={enviar} className="login-card" aria-label={TITULOS[modo]}>
        <div className="brand login-brand">
          <Imagotipo alto={44} className="brand-full" />
          <Eslogan className="brand-slogan" />
        </div>
        <h1>{TITULOS[modo]}</h1>
        <p className="lead">
          {modo === 'registro' && 'Crea tu cuenta de conductor para usar DriveGuard en tu celular.'}
          {modo === 'login' && 'Accede al panel de monitoreo de la flota.'}
          {modo === 'recuperar' && paso === 1 && 'Escribe el correo de tu cuenta y te enviaremos un código de 6 dígitos.'}
          {modo === 'recuperar' && paso === 2 && 'Escribe el código que te llegó al correo y tu contraseña nueva.'}
        </p>

        {modo === 'registro' && (
          <>
            <label htmlFor="registro-nombre">Nombre</label>
            <input id="registro-nombre" className="input wide" type="text" autoComplete="name" required
              value={nombre} onChange={(e) => setNombre(e.target.value)} />
          </>
        )}

        <label htmlFor="login-correo">Correo</label>
        <input id="login-correo" className="input wide" type="email" autoComplete="username" required
          readOnly={modo === 'recuperar' && paso === 2}
          value={correo} onChange={(e) => setCorreo(e.target.value)} />

        {modo === 'recuperar' && paso === 2 && (
          <>
            <label htmlFor="recuperar-codigo">Código de 6 dígitos</label>
            <input id="recuperar-codigo" className="input wide" type="text" inputMode="numeric" autoComplete="one-time-code"
              pattern="\d{6}" maxLength={6} required value={codigo} onChange={(e) => setCodigo(e.target.value.replace(/\D/g, ''))} />
          </>
        )}

        {(modo === 'login' || pideContrasenaNueva) && (
          <>
            <label htmlFor="login-contrasena">{modo === 'recuperar' ? 'Contraseña nueva (mínimo 8 caracteres)' : 'Contraseña'}</label>
            <input id="login-contrasena" className="input wide" type="password" required
              autoComplete={modo === 'login' ? 'current-password' : 'new-password'}
              value={contrasena} onChange={(e) => setContrasena(e.target.value)} />
          </>
        )}

        {pideContrasenaNueva && (
          <>
            <label htmlFor="registro-confirmacion">Confirmar contraseña</label>
            <input id="registro-confirmacion" className="input wide" type="password" autoComplete="new-password" required
              value={confirmacion} onChange={(e) => setConfirmacion(e.target.value)} />
          </>
        )}

        {exito && <p role="status" className="okbox" style={{ margin: '12px 0 0' }}>{exito}</p>}
        {error && <p role="alert" className="errorbox" style={{ margin: '12px 0 0' }}>{error}</p>}

        <button type="submit" className="btn" disabled={enviando}>{textoBoton}</button>

        {modo === 'login' && (
          <button type="button" className="login-link" onClick={() => cambiarModo('recuperar')}>
            ¿Olvidaste tu contraseña?
          </button>
        )}
        {modo === 'recuperar' && paso === 2 && (
          <button type="button" className="login-link" onClick={() => { setPaso(1); setError(''); setExito('') }}>
            No me llegó el código: pedir otro
          </button>
        )}

        <button type="button" className="btn secondary" onClick={() => cambiarModo(modo === 'login' ? 'registro' : 'login')}>
          {modo === 'login' ? 'Crear una cuenta nueva' : 'Volver a iniciar sesión'}
        </button>
      </form>
    </main>
  )
}

export default Login
