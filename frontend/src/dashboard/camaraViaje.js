// US-05 con el celular — cámara de «Mi viaje».
// El permiso se pide UNA sola vez, al iniciar el viaje: ahí se abre la cámara delantera (conductor)
// y queda encendida en baja resolución (640 × 480, hasta 10 cuadros por segundo) para no calentar el
// celular. En cada evento (frenada brusca, aceleración repentina o exceso de velocidad) la foto del
// conductor se copia de ese video, sin volver a pedir la cámara. Antes se abría y cerraba la cámara en
// cada evento, y algunos navegadores (Safari del iPhone, o Chrome con «solo esta vez») volvían a
// preguntar el permiso cada vez.
// La foto de la vía (cámara trasera) se agrega solo si el navegador ya tiene el permiso guardado
// (permissions.query = 'granted'): así nunca aparece una ventana de permiso en medio del viaje.
// Los celulares no dejan usar las dos cámaras a la vez desde el navegador; si al abrir la trasera se
// apaga la delantera, se vuelve a abrir (con el permiso guardado no pregunta). Las dos fotos se unen
// en una sola imagen: conductor | vía. La foto viaja con la lectura al backend.

const ANCHO_MAXIMO = 960        // px por foto sola: suficiente para ver la escena y liviano para enviar (~100-200 KB)
const ALTO_MAXIMO = 720         // px: el celular vertical entrega fotos altas; se reducen para no pesar de más
const CALIDAD_JPEG = 0.7
const ESPERA_IMAGEN_MS = 2500   // máximo para que la cámara entregue el primer cuadro
const ESPERA_EXPOSICION_MS = 600 // la cámara ajusta la luz al encender; antes la foto sale oscura

const pausa = (ms) => new Promise((res) => setTimeout(res, ms))

// 'user' = delantera (conductor). 'environment' = trasera (vía): se pide exacta para que un
// computador con una sola cámara no repita la misma foto dos veces.
const CAMARAS = [
  { lado: 'user', etiqueta: 'Conductor', facingMode: { ideal: 'user' } },
  { lado: 'environment', etiqueta: 'Vía', facingMode: { exact: 'environment' } },
]

/** Pide una cámara (delantera por defecto). Devuelve el stream o lanza un error con `motivo` legible. */
export async function abrirCamara(facingMode = CAMARAS[0].facingMode, tamano = { width: { ideal: 1280 }, height: { ideal: 720 } }) {
  if (!navigator.mediaDevices?.getUserMedia) {
    const e = new Error('Este navegador no permite usar la cámara')
    e.motivo = 'sin_soporte'
    throw e
  }
  try {
    return await navigator.mediaDevices.getUserMedia({
      video: { facingMode, ...tamano },
      audio: false,
    })
  } catch (err) {
    const e = new Error(err?.message || 'No se pudo abrir la cámara')
    e.motivo = err?.name === 'NotAllowedError' || err?.name === 'SecurityError' ? 'denegada'
      : err?.name === 'NotFoundError' || err?.name === 'OverconstrainedError' ? 'sin_camara'
        : 'error'
    throw e
  }
}

export function cerrarCamara(stream) {
  stream?.getTracks?.().forEach((t) => t.stop())
}

// Cámara del conductor que queda abierta durante el viaje (una sola petición de permiso).
const LIGERA = { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 10, max: 15 } }
let camaraViaje = { stream: null, video: null }

const viva = () => Boolean(camaraViaje.stream?.getVideoTracks?.().some((t) => t.readyState === 'live'))

/**
 * Enciende la cámara delantera para todo el viaje y la deja en el <video> oculto.
 * Llamarla en el toque de «Iniciar viaje» (o «Activar cámara»): es la única vez que se pide el permiso.
 */
export async function encenderCamaraViaje(video) {
  if (viva() && camaraViaje.video === video) return
  cerrarCamara(camaraViaje.stream)
  const stream = await abrirCamara(CAMARAS[0].facingMode, LIGERA)
  camaraViaje = { stream, video }
  if (video) {
    video.muted = true
    video.playsInline = true
    video.srcObject = stream
    await video.play?.().catch(() => {})
  }
}

/** Apaga la cámara del viaje (al finalizar o al salir de la pantalla). */
export function apagarCamaraViaje() {
  cerrarCamara(camaraViaje.stream)
  if (camaraViaje.video) camaraViaje.video.srcObject = null
  camaraViaje = { stream: null, video: null }
}

/** ¿La cámara del viaje sigue encendida? */
export function camaraViajeEncendida() {
  return viva()
}

/** Permiso ya dado, negado o por preguntar, sin encender la cámara (null si el navegador no lo dice). */
export async function permisoCamara() {
  try {
    const p = await navigator.permissions?.query({ name: 'camera' })
    return p?.state || null
  } catch {
    return null
  }
}

async function esperarImagen(video) {
  const limite = Date.now() + ESPERA_IMAGEN_MS
  while (!video.videoWidth && Date.now() < limite) await pausa(50)
}

let fotoEnCurso = null

/** Copia el fotograma actual de un <video> a un lienzo nuevo (null si todavía no hay imagen). */
function copiarCuadro(video) {
  if (!video?.videoWidth || !video.videoHeight) return null
  const lienzo = document.createElement('canvas')
  lienzo.width = video.videoWidth
  lienzo.height = video.videoHeight
  lienzo.getContext('2d')?.drawImage(video, 0, 0)
  return lienzo
}

/** Enciende una cámara, espera a que la imagen se aclare, copia el fotograma a un lienzo nuevo y la apaga. */
async function cuadroDe(video, facingMode) {
  let stream = null
  try {
    stream = await abrirCamara(facingMode)
    video.muted = true
    video.playsInline = true
    video.srcObject = stream
    await video.play?.().catch(() => {})
    await esperarImagen(video)
    await pausa(ESPERA_EXPOSICION_MS)
    if (!video.videoWidth || !video.videoHeight) return null
    const lienzo = document.createElement('canvas')
    lienzo.width = video.videoWidth
    lienzo.height = video.videoHeight
    lienzo.getContext('2d')?.drawImage(video, 0, 0)
    return lienzo
  } finally {
    cerrarCamara(stream)
    if (video) video.srcObject = null
  }
}

/** Une los cuadros lado a lado (como máximo 640 × 720 px cada uno; 960 si es uno solo) con su etiqueta; JPEG en data URL. */
export function unirCuadros(cuadros, canvas = document.createElement('canvas')) {
  const validos = cuadros.filter((c) => c?.lienzo?.width && c.lienzo.height)
  if (!validos.length) return null
  const anchoCada = validos.length === 1 ? ANCHO_MAXIMO : Math.round(ANCHO_MAXIMO * 2 / 3)
  const medidas = validos.map(({ lienzo }) => {
    const escala = Math.min(1, anchoCada / lienzo.width, ALTO_MAXIMO / lienzo.height)
    return { w: Math.round(lienzo.width * escala), h: Math.round(lienzo.height * escala) }
  })
  canvas.width = medidas.reduce((t, m) => t + m.w, 0)
  canvas.height = Math.max(...medidas.map((m) => m.h))
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  let x = 0
  validos.forEach(({ lienzo, etiqueta }, i) => {
    const { w, h } = medidas[i]
    ctx.drawImage(lienzo, x, Math.round((canvas.height - h) / 2), w, h)
    if (validos.length > 1) {
      ctx.font = 'bold 22px sans-serif'
      const ancho = ctx.measureText(etiqueta).width + 20
      ctx.fillStyle = 'rgba(0,0,0,0.6)'
      ctx.fillRect(x + 8, 8, ancho, 34)
      ctx.fillStyle = '#fff'
      ctx.fillText(etiqueta, x + 18, 33)
    }
    x += w
  })
  return canvas.toDataURL('image/jpeg', CALIDAD_JPEG)
}

/**
 * Toma la foto del conductor (de la cámara del viaje, ya encendida) y, si el permiso está guardado,
 * la de la vía (trasera). Nunca abre una ventana de permiso: si la cámara del viaje se apagó y el
 * permiso no está guardado, lanza un error con motivo «preguntar» para que el conductor toque
 * «Activar cámara». Si ya se está tomando una foto, devuelve esa misma.
 * @param {HTMLVideoElement} video  <video> oculto de la cámara del viaje
 */
export function tomarFotoRapida(video, canvas) {
  if (fotoEnCurso) return fotoEnCurso
  fotoEnCurso = (async () => {
    try {
      const guardado = (await permisoCamara()) === 'granted'
      if (!viva() && guardado) await encenderCamaraViaje(video).catch(() => {})
      const cuadros = []
      if (viva()) {
        const v = camaraViaje.video || video
        await esperarImagen(v)
        const lienzo = copiarCuadro(v)
        if (lienzo) cuadros.push({ lienzo, etiqueta: CAMARAS[0].etiqueta })
      }
      if (guardado) {
        // Video temporal dentro de la página (oculto): Safari no entrega imagen de un video suelto.
        const temporal = document.createElement('video')
        temporal.setAttribute('playsinline', '')
        temporal.setAttribute('aria-hidden', 'true')
        Object.assign(temporal.style, { position: 'fixed', width: '2px', height: '2px', opacity: '0', pointerEvents: 'none', left: '0', bottom: '0' })
        document.body.appendChild(temporal)
        try {
          const lienzo = await cuadroDe(temporal, CAMARAS[1].facingMode)
          if (lienzo) cuadros.push({ lienzo, etiqueta: CAMARAS[1].etiqueta })
        } catch {
          // sin cámara trasera o el celular no la deja abrir: va solo la del conductor
        } finally {
          temporal.remove()
        }
        if (!viva()) await encenderCamaraViaje(camaraViaje.video || video).catch(() => {})
      }
      if (!cuadros.length) {
        const e = new Error('La cámara se apagó')
        e.motivo = 'preguntar'
        throw e
      }
      return unirCuadros(cuadros, canvas)
    } finally {
      fotoEnCurso = null
    }
  })()
  return fotoEnCurso
}

export const MENSAJE_CAMARA = {
  pendiente: 'Se activa al iniciar el viaje',
  lista: 'Lista: toma una foto en cada evento (frenada, aceleración o exceso de velocidad) sin volver a pedir permiso',
  tomando: 'Tomando las fotos (conductor y vía)…',
  preguntar: 'Falta el permiso: toca «Activar cámara»',
  denegada: 'Sin permiso: el viaje sigue, pero sin fotos. Permite la cámara en los ajustes del navegador para este sitio',
  sin_camara: 'No se encontró la cámara: el viaje sigue sin fotos',
  sin_soporte: 'Este navegador no permite usar la cámara: el viaje sigue sin fotos',
  error: 'No se pudo usar la cámara (otra aplicación puede estar usándola): el viaje sigue sin fotos',
}
