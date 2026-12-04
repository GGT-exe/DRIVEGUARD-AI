# Mapa en vivo de conductores y permiso único de la cámara (04/12/2026)

Dos ajustes pedidos por la Product Owner después de las pruebas con el celular. Corresponden a tareas de
US-14 (mapa de recorridos) y US-05 (imágenes del entorno).

## 1. La cámara pedía permiso en cada evento
**Causa.** Desde que la foto usa las dos cámaras, en cada frenada, aceleración o exceso se abría y cerraba la
cámara delantera y luego la trasera. Algunos navegadores (Safari del iPhone, o Chrome con «Solo esta vez»)
vuelven a mostrar la ventana de permiso cada vez que una página abre la cámara.

**Solución (`frontend/src/dashboard/camaraViaje.js` y `vistas/VistaViaje.jsx`).**
- Al pulsar **Iniciar viaje** se abre la cámara delantera una sola vez y queda encendida, sin mostrarse, en baja
  resolución (640 × 480, hasta 10 cuadros por segundo) para no calentar el celular.
- En cada evento la foto del conductor se copia de ese video: no se vuelve a pedir la cámara.
- La foto de la vía (cámara trasera) solo se toma si el navegador tiene el permiso guardado
  (`navigator.permissions.query` = `granted`). Si no, va solo la del conductor: nunca aparece una ventana de
  permiso en medio del viaje.
- Si la cámara se apaga (por ejemplo, al cambiar de aplicación) y el permiso no está guardado, la pantalla muestra
  **Activar cámara** para encenderla con un toque. Al finalizar el viaje o salir de la pantalla, se apaga.

## 2. Mapa en vivo con selector de conductor
**Causa.** La pestaña Mapa solo marcaba la posición de un viaje en curso si estaba entre los 10 recorridos más
recientes y ya tenía puntos GPS; con más viajes recientes, un conductor en movimiento podía no aparecer.

**Solución.**
| Parte | Detalle |
|---|---|
| Backend (`backend/src/rutasEnVivo.js`) | `GET /flota/en-vivo` para supervisor, gerente y administrador. Devuelve los conductores con un viaje abierto (sin terminar, no eliminado, iniciado hace menos de 12 h): nombre, vehículo, hora de inicio, última ubicación y velocidad, segundos desde la última lectura, estado (`en_movimiento`, `sin_senal` si pasan más de 2 min, `sin_ubicacion`), número de eventos y los últimos 60 puntos de la ruta. Con flota asignada, solo su flota |
| Frontend (`frontend/src/dashboard/MapaEnVivo.jsx`) | Panel **Conductores en vivo** arriba de la pestaña Mapa: un punto por conductor con su nombre y velocidad, actualizado cada 10 s; selector **Conductor** para seguir a uno (el mapa se centra en él y dibuja su tramo reciente); tarjetas con vehículo, última actualización, velocidad y eventos |

## Pruebas (04/12/2026)
| Prueba | Resultado |
|---|---|
| `backend/tests/enVivo.test.js`: 401 sin sesión, 403 para el conductor; solo viajes abiertos y recientes; última ubicación, vehículo, estado «sin señal» y eventos; gerente y supervisor con flota solo ven la suya | Pasa |
| Suite completa del backend (`npm test`) | 158 de 158 pasan |
| Vista previa local con dos conductores de prueba moviéndose cada 5 s (supervisora) | Aparecen los dos con nombre y velocidad; al elegir uno en **Conductor**, el mapa lo sigue y dibuja su ruta |
| `npm run lint` y `npm run build` del frontend | Sin errores |

## Limitaciones
- La foto de la vía depende de que el permiso quede guardado en el navegador; sin eso, solo va la del conductor.
- Mantener la cámara encendida gasta algo más de batería que abrirla solo en el evento, aunque se usa en baja
  resolución. Debe confirmarse en una prueba con el celular real.
- La cámara no se probó con un celular en esta revisión (la vista previa local no tiene cámara).
