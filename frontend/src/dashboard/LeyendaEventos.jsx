import { COLOR_EVENTO } from './datos'

// Leyenda de los colores de los mapas: cada tipo de evento con su gama
// (leve = claro, moderado = medio, grave = oscuro y más grande).
const NIVELES = [
  { clave: 'bajo', etiqueta: 'Leve', tam: 9 },
  { clave: 'medio', etiqueta: 'Moderado', tam: 11 },
  { clave: 'alto', etiqueta: 'Grave', tam: 14 },
]

export default function LeyendaEventos({ tipos = ['frenada_brusca', 'aceleracion_repentina', 'exceso_velocidad'], extra = null }) {
  return (
    <div className="leyenda-eventos" aria-label="Colores de los eventos en el mapa">
      {tipos.map((t) => {
        const gama = COLOR_EVENTO[t] || COLOR_EVENTO.otro
        return (
          <div key={t} className="leyenda-fila">
            <span className="leyenda-tipo">{gama.etiqueta}</span>
            {NIVELES.map((n) => (
              <span key={n.clave} className="leyenda-nivel">
                <i style={{ background: gama[n.clave], width: n.tam, height: n.tam }} />
                {n.etiqueta}
              </span>
            ))}
          </div>
        )
      })}
      {extra}
    </div>
  )
}
