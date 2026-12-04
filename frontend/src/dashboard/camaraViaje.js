// US-05 con el celular — cámara de «Mi viaje».
// La cámara NO queda encendida durante el viaje (calentaba el celular y gastaba batería):
// al iniciar el viaje solo se pide el permiso; en cada evento (frenada brusca, aceleración
// repentina o exceso de velocidad) se toma una foto con la cámara delantera (el conductor) y otra con la
// trasera (la vía). Los celulares no dejan usar las dos cámaras al mismo tiempo desde el navegador, así
// que se toman una tras otra (≈ 2-3 s en total) y se unen en una sola imagen: conductor | vía.
// Si una de las dos falla, se envía la otra sola. La foto viaja con la lectura al backend.
// Permiso una sola vez (04/12/2026): la delantera se pide al iniciar el viaje y, con ese mismo permiso,
// se vuelve a encender en cada evento sin preguntar. La trasera solo se usa si el permiso quedó guardado
// para el sitio; si no, algunos celulares preguntaban de nuevo en cada evento, y se omite.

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
export async function abrirCamara(facingMode = CAMARAS[0].facingMode) {
  if (!navigator.mediaDevices?.getUserMedia) {
    const e = new Error('Este navegador no permite usar la cámara')
    e.motivo = 'sin_soporte'
    throw e
  }
  try {
    return await navigator.mediaDevices.getUserMedia({
      video: { facingMode, width: { ideal: 1280 }, height: { ideal: 720 } },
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

/** Al iniciar el viaje (en el toque del botón): pide el permiso y apaga la cámara de inmediato. */
export async function pedirPermisoCamara() {
  cerrarCamara(await abrirCamara())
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

// Cámara trasera: solo cuando el navegador tiene el permiso guardado para el sitio
// (permissions.query = 'granted'). Si el navegador no lo dice o el permiso es «solo esta vez»,
// se omite y va únicamente la foto del conductor: así el permiso se pide una sola vez, al iniciar.
let traseraBloqueada = false
async function traseraSinPreguntar() {
  if (traseraBloqueada) return false
  return (await permisoCamara()) === 'granted'
}

/** Al empezar un viaje nuevo se vuelve a permitir intentar la trasera. */
export function reiniciarCamaras() {
  traseraBloqueada = false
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
 * Toma la foto del conductor (cámara delantera) y la de la vía (trasera), una tras otra, y las
 * une en una sola imagen. Si ya se está tomando, devuelve esa misma. Resuelve con la foto
 * (data URL) o null; si ninguna cámara funciona, lanza el error de la primera (con `motivo`).
 * @param {HTMLVideoElement} video  elemento oculto donde se recibe la imagen
 */
export function tomarFotoRapida(video, canvas) {
  if (fotoEnCurso) return fotoEnCurso
  fotoEnCurso = (async () => {
    try {
      const cuadros = []
      let primerError = null
      for (const [i, camara] of CAMARAS.entries()) {
        // La trasera (vía) solo se abre si no va a aparecer la ventana de permiso: algunos celulares
        // la tratan como un permiso aparte y preguntaban en cada evento (ver nota arriba).
        if (i > 0 && !(await traseraSinPreguntar())) break
        try {
          const lienzo = await cuadroDe(video, camara.facingMode)
          if (lienzo) cuadros.push({ lienzo, etiqueta: camara.etiqueta })
        } catch (e) {
          if (i > 0 && e.motivo === 'denegada') traseraBloqueada = true // no se vuelve a intentar en el viaje
          primerError = primerError || e
          if (e.motivo === 'denegada' || e.motivo === 'sin_soporte') break // la otra fallaría igual
        }
      }
      if (!cuadros.length && primerError) throw primerError
      return unirCuadros(cuadros, canvas)
    } finally {
      fotoEnCurso = null
    }
  })()
  return fotoEnCurso
}

export const MENSAJE_CAMARA = {
  pendiente: 'Se activa al iniciar el viaje',
  lista: 'Lista: se enciende solo un instante para la foto de cada evento (frenada, aceleración o exceso de velocidad)',
  tomando: 'Tomando las fotos (conductor y vía)…',
  preguntar: 'Falta el permiso: toca «Activar cámara»',
  denegada: 'Sin permiso: el viaje sigue, pero sin fotos. Permite la cámara en los ajustes del navegador para este sitio',
  sin_camara: 'No se encontró la cámara: el viaje sigue sin fotos',
  sin_soporte: 'Este navegador no permite usar la cámara: el viaje sigue sin fotos',
  error: 'No se pudo usar la cámara (otra aplicación puede estar usándola): el viaje sigue sin fotos',
}
