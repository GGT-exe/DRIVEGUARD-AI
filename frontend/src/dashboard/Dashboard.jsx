import { useEffect, useState } from 'react'
import { cerrarSesion } from '../api'
import ErrorBoundary from '../ErrorBoundary'
import ConfiguracionUmbrales from '../ConfiguracionUmbrales'
import HistorialAuditoria from '../HistorialAuditoria'
import './dashboard.css'
import Icono from './iconos'
import { Eslogan, Imagotipo, Isotipo } from '../marca/Marca'
import ListaAlertas from './ListaAlertas'
import ProveedorNotificaciones from './ProveedorNotificaciones'
import { useNotificaciones } from './contextoNotificaciones'
import { RANGOS, iniciales } from './datos'
import { ETIQUETA_ROL, pestanasPara, rolDe } from './roles'
import VistaAlertas from './vistas/VistaAlertas'
import VistaCamara from './vistas/VistaCamara'
import VistaComparativo from './vistas/VistaComparativo'
import VistaFlotas from './vistas/VistaFlotas'
import VistaRanking from './vistas/VistaRanking'
import VistaHistorial from './vistas/VistaHistorial'
import VistaInicio from './vistas/VistaInicio'
import VistaMapa from './vistas/VistaMapa'
import VistaReportes from './vistas/VistaReportes'
import VistaUsuarios from './vistas/VistaUsuarios'
import VistaViaje from './vistas/VistaViaje'
import VistaMisViajes from './vistas/VistaMisViajes'
import VistaAsistente from './vistas/VistaAsistente'

function pestanaInicial(permitidas) {
  const deHash = window.location.hash.replace('#', '')
  // Sin pestaña en la dirección, se abre la primera del rol (el conductor entra a «Mi viaje»).
  return permitidas.some((p) => p.id === deHash) ? deHash : (permitidas[0]?.id || 'inicio')
}

function Campana() {
  const { noLeidas } = useNotificaciones()
  const [abierta, setAbierta] = useState(false)
  // Al cambiar de pestaña el panel se cierra (si no, tapaba la pantalla nueva en el celular).
  useEffect(() => {
    const cerrar = () => setAbierta(false)
    window.addEventListener('hashchange', cerrar)
    return () => window.removeEventListener('hashchange', cerrar)
  }, [])
  return (
    <div className="bell-wrap">
      <button type="button" className="bell" aria-label="Centro de notificaciones" aria-expanded={abierta} onClick={() => setAbierta((v) => !v)}>
        <Icono nombre="alerta" tam={18} />
        {noLeidas > 0 && <span className="count">{noLeidas}</span>}
      </button>
      {abierta && (
        <>
          <div className="bell-fondo" onClick={() => setAbierta(false)} aria-hidden="true" />
          <div className="bell-panel" role="dialog" aria-label="Notificaciones">
            <div className="panel-head">
              <h2>Notificaciones</h2>
              <span className="panel-note">{noLeidas} sin leer</span>
              <button type="button" className="bell-cerrar" aria-label="Cerrar notificaciones" onClick={() => setAbierta(false)}>×</button>
            </div>
            <ListaAlertas conFiltros={false} max={380} />
          </div>
        </>
      )}
    </div>
  )
}

function Contenido({ usuario }) {
  const permitidas = pestanasPara(usuario)
  const [actual, setActual] = useState(() => pestanaInicial(permitidas))
  const [rango, setRango] = useState('hoy')
  const { conectado, noLeidas } = useNotificaciones()

  const pestana = permitidas.find((p) => p.id === actual) || permitidas[0]

  const ir = (id) => {
    setActual(id)
    window.location.hash = id
    window.scrollTo({ top: 0 })
  }

  useEffect(() => {
    const alCambiarHash = () => setActual(pestanaInicial(permitidas))
    window.addEventListener('hashchange', alCambiarHash)
    return () => window.removeEventListener('hashchange', alCambiarHash)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [usuario])

  const vista = {
    viaje: <VistaViaje />,
    misviajes: <VistaMisViajes />,
    asistente: <VistaAsistente usuario={usuario} />,
    inicio: <VistaInicio rango={rango} onIrA={ir} />,
    camara: <VistaCamara />,
    mapa: <VistaMapa />,
    alertas: <VistaAlertas />,
    historial: <VistaHistorial />,
    ranking: <VistaRanking />,
    comparativo: <VistaComparativo />,
    reportes: <VistaReportes usuario={usuario} />,
    umbrales: <ConfiguracionUmbrales />,
    auditoria: <HistorialAuditoria />,
    flotas: <VistaFlotas />,
    usuarios: <VistaUsuarios />,
  }[pestana.id]

  return (
    <div className="app">
      <aside className="side">
        <div className="brand">
          <Imagotipo alto={30} className="brand-full" />
          <Isotipo alto={32} className="brand-iso" titulo="DriveGuard-AI" />
          <Eslogan className="brand-slogan" />
        </div>

        <nav className="nav" aria-label="Secciones">
          {permitidas.map((p) => (
            <button
              key={p.id}
              type="button"
              className={`navlink ${p.id === pestana.id ? 'active' : ''}`}
              aria-current={p.id === pestana.id ? 'page' : undefined}
              onClick={() => ir(p.id)}
            >
              <Icono nombre={p.icono} />
              <span className="lbl">{p.etiqueta}</span>
              {p.id === 'alertas' && noLeidas > 0 && <span className="badge-n">{noLeidas}</span>}
            </button>
          ))}
        </nav>

        <div className="side-foot">
          <div className="user">
            <div className="avatar">{iniciales(usuario.nombre)}</div>
            <div className="user-meta">
              <b>{usuario.nombre}</b>
              <span>{ETIQUETA_ROL[rolDe(usuario)]}</span>
            </div>
          </div>
          <button type="button" className="navlink logout" onClick={cerrarSesion}>
            <Icono nombre="salir" />
            <span className="lbl">Cerrar sesión</span>
          </button>
        </div>
      </aside>

      <main className="content">
        <div className="topbar">
          <div>
            <h1>{pestana.titulo}</h1>
            <div className="sub">
              {pestana.id === 'inicio' ? (
                <>
                  <span className={`live-dot ${conectado ? '' : 'off'}`} />
                  {conectado ? 'Alertas en vivo conectadas' : 'Sin conexión en vivo (se reconecta solo)'}
                </>
              ) : (
                pestana.sub
              )}
            </div>
          </div>
          <div className="topbar-right">
            {pestana.id === 'inicio' && (
              <div className="range" role="group" aria-label="Periodo">
                {RANGOS.map((r) => (
                  <button key={r.id} type="button" className={rango === r.id ? 'active' : ''} onClick={() => setRango(r.id)}>
                    {r.etiqueta}
                  </button>
                ))}
              </div>
            )}
            <Campana />
          </div>
        </div>

        <ErrorBoundary key={pestana.id}>{vista}</ErrorBoundary>
      </main>
    </div>
  )
}

export default function Dashboard({ usuario }) {
  return (
    <ProveedorNotificaciones usuario={usuario}>
      <Contenido usuario={usuario} />
    </ProveedorNotificaciones>
  )
}
