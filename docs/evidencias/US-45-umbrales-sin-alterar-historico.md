# US-45 — Los umbrales no alteran el pasado y cada cambio queda auditado

Ampliación del Sprint 10, pedida el 03/12/2026. Garantiza que cambiar un umbral (pantalla «Umbrales»,
`PUT /configuracion/:clave`) no modifique ni reclasifique lo ya registrado, y que cada cambio deje una auditoría completa.

## Diagnóstico previo (código del 03/12/2026, antes de este cambio)
| Pregunta | Respuesta y evidencia |
|---|---|
| a) ¿La clasificación de una frenada o aceleración se guarda al momento o se recalcula? | **Se guarda al momento.** `POST /lecturas` lee los umbrales vigentes (`backend/src/server.js`, `obtenerUmbralesLectura`) y crea el incidente con su `nivel_riesgo` (exceso: `nivelRiesgo` según `LIMITE_VELOCIDAD`; frenada: `clasificarFrenada`; aceleración: `clasificarAceleracion` en `backend/src/umbralesLectura.js`). Las lecturas (`lecturas_sensor`) solo guardan velocidad y aceleración, sin clasificación. **No se guardaba con qué umbral** se clasificó cada evento |
| b) ¿Algún endpoint o reporte recalcula el histórico con el umbral vigente? | **No.** Cambiar un umbral solo actualiza `configuraciones_umbral` y vacía la caché de `/lecturas`. Incidentes y notificaciones no se vuelven a tocar. Las notificaciones guardan el umbral solo dentro del texto del mensaje (`backend/src/notificaciones.js`, `detectarEventosCriticos`) |
| c) ¿`nivelSeguridad.js` usa los umbrales de la base o constantes? | **Constantes fijas:** `LIMITE_VELOCIDAD = 80` y `LIMITE_FRENADA_BRUSCA = -4` (`backend/src/nivelSeguridad.js`, líneas 9-10 y 21-22). Las mismas usan el ranking (`ranking.js`), la IA (`iaRiesgo.js`) y el comparativo (`server.js`, función del comparativo con sus propias constantes 80 y -4). Por eso el nivel de seguridad, el ranking y el comparativo de viajes pasados **no varían** con un cambio de umbral. Decisión del equipo: dejarlos así |

Además: el cambio se auditaba como `cambio_configuracion` («CLAVE: a -> b») sin motivo, sin IP y fuera de una transacción; los intentos denegados no se registraban; y si la tabla de umbrales estaba vacía (como en producción), el `PUT` respondía 404 y no se podía guardar nada.

## Qué se implementó
| Parte | Detalle |
|---|---|
| Esquema (aprobado) | `incidentes.umbral_aplicado` y `notificaciones.umbral_aplicado`, ambos `Json?`. Render los crea al publicar (`prisma db push` en el arranque); no cambia ningún dato existente |
| Umbral aplicado | Cada incidente nuevo guarda `{ valores, medido, unidad, clasificacion, evaluado_en }`, y cada notificación nueva sus umbrales (`NIVEL_SEGURIDAD_BAJO` o `INCIDENTES_REPETIDOS`, y `MINUTOS_ENTRE_NOTIFICACIONES`). Lo anterior queda en `NULL` y se muestra como **«Umbral no registrado»** (columna nueva en Historial de incidentes). No se inventa nada |
| `PUT /configuracion/:clave` (`backend/src/rutasUmbrales.js`) | Cuerpo `{ valor, motivo }` validado con zod: número finito; motivo de 10 a 500 caracteres; rango por umbral (las frenadas negativas, el límite de velocidad entre 10 y 200); y orden de las frenadas: brusca > medio > alto. Si el valor no cambia, no se toca nada ni se audita. El cambio y la auditoría `umbral_modificado` van **en la misma transacción** |
| Auditoría del cambio | Usuario (id), cuenta (`impacto.cuenta`: id, nombre, correo y rol), fecha en UTC (`fecha` e `impacto.fecha_utc`; se muestra en hora de Colombia), clave, valor anterior (`antes`) y nuevo (`despues`), motivo e IP |
| Intentos denegados | Sin permiso (403), umbral inexistente (404) o valor o motivo inválidos (400): el umbral no cambia y queda `umbral_intento_denegado` con la cuenta, el valor intentado y la razón |
| Umbral aún no guardado | Si la base no tiene la fila de un umbral conocido, el primer cambio la crea desde el valor por defecto que el sistema ya usaba, y la auditoría lo indica |
| Historial | `GET /configuracion/historial` (solo administrador), con filtros por umbral y por usuario, y opción de incluir los intentos denegados. Los registros `cambio_configuracion` anteriores se muestran con «Motivo no registrado» |
| Pantalla «Umbrales» (`ConfiguracionUmbrales.jsx`) | Advertencia «El cambio solo aplica a lecturas nuevas; el historial no se modifica». Antes de guardar se muestra cada cambio (anterior → nuevo) y se pide el motivo. Debajo está el panel «Historial de cambios de umbrales» |
| Inmutabilidad de la auditoría | La aplicación no tiene ninguna ruta que edite o borre registros de `auditoria` (revisado en `backend/src`) |
| Recalcular el histórico | No se hizo (decisión del equipo). Si algún día hace falta, será una acción aparte, solo para el administrador, con motivo y auditada, nunca automática |

## Cómo se comprobó que el pasado no cambia
`backend/tests/umbralesHistorico.test.js`:
1. Llegan 4 frenadas de -5 m/s² con el umbral de riesgo medio en -4,5: quedan de **riesgo medio**, con su umbral aplicado y sus notificaciones.
2. Se toma una copia exacta de todas las lecturas, incidentes y notificaciones, y del nivel de seguridad del viaje (`GET /recorridos/:id/nivel-seguridad`).
3. Se cambian tres umbrales: riesgo medio a -5,5, incidentes repetidos a 2 y nivel de seguridad bajo a 90.
4. Se compara: lecturas, incidentes, notificaciones y nivel de seguridad son **idénticos** a la copia. El incidente sin umbral registrado sigue sin él.
5. Una frenada nueva de -5 ya sale de **riesgo bajo** (el nuevo umbral de medio es -5,5) y guarda `UMBRAL_FRENADA_MEDIO: -5.5`. Las cuatro anteriores siguen de riesgo medio con -4,5.

Ranking y comparativo: usan las mismas constantes fijas que el nivel de seguridad (punto c), así que un cambio de umbral no los afecta. Sus consultas usan SQL de PostgreSQL, que la base de prueba en memoria no ejecuta: por eso se comprobó revisando el código y no con una prueba automática.

## Evidencia: antes y después de un cambio de umbral
Salida real del backend con la base de prueba en memoria (03/12/2026). Un administrador cambia el límite de velocidad de 80
(valor por defecto, aún no guardado) a 85 y el umbral de riesgo medio de -4,5 a -5,5. Después llega una frenada de -5 m/s².

Registro de auditoría (`auditoria`, sin `id`, `usuario_id` ni `entidad_id`):
```json
{
  "fecha": "2026-12-04T02:16:27.742Z",
  "detalle": "LIMITE_VELOCIDAD: 80 -> 85",
  "accion": "umbral_modificado",
  "entidad": "umbral",
  "rol": "administrador",
  "ip": "::ffff:127.0.0.1",
  "motivo": "Ajuste tras la prueba de campo con el celular",
  "antes": { "clave": "LIMITE_VELOCIDAD", "valor": 80, "origen": "valor por defecto (no estaba guardado)" },
  "despues": { "clave": "LIMITE_VELOCIDAD", "valor": 85 },
  "impacto": {
    "cuenta": { "id": "a0000001-0000-4000-8000-000000000001", "nombre": "Ana Admin Demo", "correo": "admin.demo@test.co", "rol": "administrador" },
    "fecha_utc": "2026-12-04T02:16:27.742Z",
    "aplica_a": "Solo lecturas nuevas; el historial no se modifica"
  }
}
```

Lo mismo en `GET /configuracion/historial?clave=LIMITE_VELOCIDAD`: `"fecha_colombia": "03/12/2026, 09:16:27 p. m."`,
cuenta Ana Admin Demo (admin.demo@test.co, administrador), `"anterior": 80`, `"nuevo": 85` y el motivo.

`umbral_aplicado` del incidente creado después del cambio (-5 ya no llega al nuevo umbral de riesgo medio):
```json
{"valores":{"UMBRAL_FRENADA_BRUSCA":-3,"UMBRAL_FRENADA_MEDIO":-5.5,"UMBRAL_FRENADA_ALTO":-6},"medido":-5,"unidad":"m/s²","clasificacion":"bajo","evaluado_en":"2026-12-04T02:16:27.754Z"}
```

## Pruebas (03/12/2026)
| Prueba | Resultado |
|---|---|
| `tests/umbralesHistorico.test.js` (7 pruebas): auditoría completa; sin cambios no audita; 400/403/404 sin alterar el umbral y con el intento registrado; umbral inexistente se crea desde el valor por defecto; el pasado no cambia; la lectura nueva usa y guarda el umbral nuevo; historial con filtros | 7 de 7 pasan |
| `tests/server.test.js`: prueba de regresión del rol «admin», ajustada al motivo obligatorio | Pasa |
| `npm test` en `backend` | 149 de 149 pasan |
| Vista previa local: cambiar el límite de velocidad, confirmar con motivo y verlo en el historial | Funciona |

## Limitaciones
- Las lecturas que no fueron un evento no guardan umbral. Su clasificación es «sin evento» y no depende del umbral que cambie después.
- El nivel de seguridad usa -4 m/s² para frenada brusca, y la pantalla trae -3 por defecto. Es una diferencia conocida y aceptada: mantiene estable el histórico.
- La fecha se guarda sin zona horaria (`Timestamp(6)`, en UTC). La API la devuelve también formateada en hora de Colombia (`fecha_colombia`).
