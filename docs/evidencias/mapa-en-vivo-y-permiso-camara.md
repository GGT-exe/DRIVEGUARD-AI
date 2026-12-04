# Mapa en vivo de conductores y permiso único de la cámara (04/12/2026)

Dos ajustes pedidos por la Product Owner después de las pruebas con el celular. Corresponden a tareas de
US-14 (mapa de recorridos) y US-05 (imágenes del entorno).

## 1. La cámara pedía permiso en cada evento
**Causa.** Desde que la foto usa las dos cámaras (03/12/2026), en cada frenada, aceleración o exceso se abría
la cámara delantera y luego la trasera. Con solo la delantera no volvía a preguntar, pero algunos celulares
tratan la trasera como un permiso aparte y mostraban la ventana de permiso en cada evento.

**Solución (`frontend/src/dashboard/camaraViaje.js`).**
- Se mantiene el funcionamiento anterior: el permiso se pide al pulsar **Iniciar viaje** y la cámara **no queda
  encendida**; se enciende un instante en cada evento, toma la foto del conductor con la delantera y se apaga.
- La trasera (foto de la vía) solo se abre si el navegador tiene el permiso guardado para el sitio
  (`navigator.permissions.query` = `granted`), es decir, cuando no va a aparecer ninguna ventana. Si no, se omite
  y va solo la foto del conductor.
- Si la trasera responde «permiso denegado» una vez, no se vuelve a intentar en ese viaje.
- Primer intento (commit e1d841f) descartado: dejaba la cámara encendida todo el viaje en baja resolución. La
  Product Owner pidió volver a la cámara apagada hasta el evento.

**Verificación sin celular (simulación del navegador, `probar-camara.mjs`, no versionado).**
| Caso | Cámaras abiertas en el evento | Foto |
|---|---|---|
| Permiso no guardado («preguntar») | Solo la delantera | Sí, la del conductor |
| Permiso guardado | Delantera y trasera | Sí, conductor y vía |
| La trasera responde «denegado» | Delantera y trasera (una vez) | Sí, la del conductor |
| Evento siguiente del mismo viaje | Solo la delantera | Sí |
| Viaje nuevo | Delantera y trasera | Sí |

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
- La cámara no se probó con un celular en esta revisión (la vista previa local no tiene cámara).
