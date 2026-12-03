// US-05 con el celular — cámara de «Mi viaje».
// La cámara NO queda encendida durante el viaje (calentaba el celular y gastaba batería):
// al iniciar el viaje solo se pide el permiso; en cada evento (frenada brusca, aceleración
// repentina o exceso de velocidad) la cámara delantera se enciende un instante, toma una foto y se apaga.
// La foto viaja con la lectura al backend. Toma alrededor de 1 segundo desde el evento.

const ANCHO_MAXIMO = 960        // px: suficiente para ver la escena y liviano para enviar (~100-200 KB)
const CALIDAD_JPEG = 0.7
const ESPERA_IMAGEN_MS = 2500   // máximo para que la cámara entregue el primer cuadro
const ESPERA_EXPOSICION_MS = 600 // la cámara ajusta la luz al encender; antes la foto sale oscura

const pausa = (ms) => new Promise((res) => setTimeout(res, ms))

/** Pide la cámara delantera. Devuelve el stream o lanza un error con `motivo` legible. */
export async function abrirCamaraDelantera() {
  if (!navigator.mediaDevices?.getUserMedia) {
    const e = new Error('Este navegador no permite usar la cámara')
    e.motivo = 'sin_soporte'
    throw e
  }
  try {
    return await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'user' }, width: { ideal: 1280 }, height: { ideal: 720 } },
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
  cerrarCamara(await abrirCamaraDelantera())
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

/** Foto JPEG (data URL) del fotograma actual del <video>, reducida a ANCHO_MAXIMO; null si no hay imagen. */
export function fotoDe(video, canvas = document.createElement('canvas')) {
  if (!video || !video.videoWidth || !video.videoHeight) return null
  const escala = Math.min(1, ANCHO_MAXIMO / video.videoWidth)
  canvas.width = Math.round(video.videoWidth * escala)
  canvas.height = Math.round(video.videoHeight * escala)
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', CALIDAD_JPEG)
}

async function esperarImagen(video) {
  const limite = Date.now() + ESPERA_IMAGEN_MS
  while (!video.videoWidth && Date.now() < limite) await pausa(50)
}

let fotoEnCurso = null

/**
 * Enciende la cámara delantera, toma una foto y la apaga. Si ya se está tomando una, devuelve
 * esa misma. Resuelve con la foto (data URL) o null; lanza el error de la cámara (con `motivo`).
 * @param {HTMLVideoElement} video  elemento oculto donde se recibe la imagen
 */
export function tomarFotoRapida(video, canvas) {
  if (fotoEnCurso) return fotoEnCurso
  fotoEnCurso = (async () => {
    let stream = null
    try {
      stream = await abrirCamaraDelantera()
      video.muted = true
      video.playsInline = true
      video.srcObject = stream
      await video.play?.().catch(() => {})
      await esperarImagen(video)
      await pausa(ESPERA_EXPOSICION_MS)
      return fotoDe(video, canvas)
    } finally {
      cerrarCamara(stream)
      if (video) video.srcObject = null
      fotoEnCurso = null
    }
  })()
  return fotoEnCurso
}

export const MENSAJE_CAMARA = {
  pendiente: 'Se activa al iniciar el viaje',
  lista: 'Lista: se enciende solo un instante para la foto de cada evento (frenada, aceleración o exceso de velocidad)',
  tomando: 'Tomando la foto…',
  preguntar: 'Falta el permiso: toca «Activar cámara»',
  denegada: 'Sin permiso: el viaje sigue, pero sin fotos. Permite la cámara en los ajustes del navegador para este sitio',
  sin_camara: 'No se encontró la cámara delantera: el viaje sigue sin fotos',
  sin_soporte: 'Este navegador no permite usar la cámara: el viaje sigue sin fotos',
  error: 'No se pudo usar la cámara (otra aplicación puede estar usándola): el viaje sigue sin fotos',
}
