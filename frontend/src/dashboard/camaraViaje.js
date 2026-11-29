// US-05 con el celular — cámara de «Mi viaje».
// Se abre al iniciar el viaje (el navegador pide permiso una vez) y queda encendida
// mientras dura. Cuando el acelerómetro detecta una frenada o aceleración brusca, se
// toma una foto del fotograma actual y viaja con la lectura al backend.
// Un navegador no deja encender la cámara a escondidas: la vista previa se muestra
// pequeña en pantalla para que el conductor sepa que está activa.

const ANCHO_MAXIMO = 960      // px: suficiente para ver la escena y liviano para enviar (~100-200 KB)
const CALIDAD_JPEG = 0.7

/** Pide la cámara trasera. Devuelve el stream o lanza un error con `motivo` legible. */
export async function abrirCamaraTrasera() {
  if (!navigator.mediaDevices?.getUserMedia) {
    const e = new Error('Este navegador no permite usar la cámara')
    e.motivo = 'sin_soporte'
    throw e
  }
  try {
    return await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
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

/** true si el stream sigue entregando imagen (al bloquear el celular la pista puede terminar). */
export function camaraViva(stream) {
  return Boolean(stream?.getVideoTracks?.().some((t) => t.readyState === 'live'))
}

export function cerrarCamara(stream) {
  stream?.getTracks?.().forEach((t) => t.stop())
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

export const MENSAJE_CAMARA = {
  pendiente: 'Se activa al iniciar el viaje',
  activa: 'Activa: toma una foto sola en cada frenada o aceleración brusca',
  denegada: 'Sin permiso: el viaje sigue, pero sin fotos. Permite la cámara en los ajustes del navegador para este sitio',
  sin_camara: 'No se encontró la cámara trasera: el viaje sigue sin fotos',
  sin_soporte: 'Este navegador no permite usar la cámara: el viaje sigue sin fotos',
  error: 'No se pudo abrir la cámara (otra aplicación puede estar usándola): el viaje sigue sin fotos',
  apagada: 'Se apagó al salir de la pantalla',
}
