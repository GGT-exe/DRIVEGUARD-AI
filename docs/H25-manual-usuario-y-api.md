# H25 – Manual de usuario y documentación de la API

## Parte 1. Manual de usuario (dashboard web)

### Ingresar
1. Abre la aplicación y escribe tu **correo** y **contraseña**; pulsa **Ingresar**.
2. Si los datos son incorrectos verás “Correo o contraseña incorrectos”. Si el servidor está dormido (plan gratuito) la primera vez puede tardar hasta un minuto.
3. Arriba a la izquierda aparece tu nombre y rol. **Cerrar sesión** te devuelve al login. La sesión vence a las 8 horas y la app te lleva sola al login.
4. Si aún no tienes cuenta, pulsa **Crear una cuenta nueva**. El registro público crea un usuario con rol **conductor**; los roles privilegiados no se pueden elegir desde este formulario.

### Pestañas según el rol
El menú de la izquierda muestra solo lo que tu rol puede usar. Si escribes en la dirección una pestaña que no te corresponde (por ejemplo `#auditoria`), te lleva al Inicio.

| Pestaña | Conductor | Supervisor | Gerente | Administrador |
|---|---|---|---|---|
| Inicio (resumen en vivo y clasificación por IA) | Sí (sus datos) | Sí | Sí | Sí |
| Cámara (monitoreo y registro de incidentes) | Sí | Sí | Sí | Sí |
| Mapa en vivo e incidentes de la flota | No (ve su ruta en Mi viaje) | Sí | Sí | Sí |
| Alertas y notificaciones | Sí (sus datos) | Sí | Sí | Sí |
| Historial de incidentes | Sí (sus datos) | Sí | Sí | Sí |
| Ranking y tendencias de riesgo | No | No | Sí | Sí |
| Comparativo de seguridad | No | No | Sí | Sí |
| Reportes (exportar PDF / Excel, envío por correo) | No | No | Sí | Sí (y "Generar ahora") |
| Umbrales | No | No | No | Sí |
| Auditoría | No | No | No | Sí |
| Flotas | No | No | Sí (editar y eliminar) | Sí |
| Usuarios y permisos | No | No | No | Sí |

Si el supervisor o el gerente tienen una flota asignada, solo ven los datos y las alertas de esa flota.

### Cámara
**Fotos de emergencia de la flota (arriba).** Durante «Mi viaje», el celular del conductor toma una foto sola en cada frenada brusca, aceleración repentina o exceso de velocidad (ver *Mi viaje*). Aquí aparecen en cuanto llegan, sin recargar la página, con el conductor, el tipo de evento, la gravedad, la fecha y hora de la foto y **el viaje al que pertenece** (fecha y hora en que empezó); las que llegaron mientras tenías la pantalla abierta se marcan en rojo. Toca una para verla en grande. Cada usuario ve las mismas fotos que en el historial: el conductor solo las suyas y quien tiene flota asignada solo las de su flota.

**Registro manual con la cámara de este equipo (abajo).** Pulsa **Usar la cámara de este equipo** (la cámara ya no se enciende sola al abrir la pestaña):

1. Permite el acceso a la cámara cuando el navegador lo pida. Si lo negaste, la pantalla lo explica y cómo corregirlo.
2. Elige el **recorrido** al que pertenece el evento. Con recorrido, el incidente queda ligado a él (aparece en el mapa), se avisa en tiempo real a los supervisores y se evalúan las notificaciones críticas. Sin recorrido solo se guarda.
3. Elige el tipo de evento y el nivel de riesgo, y pulsa **Registrar incidente y alertar**. Si no capturaste una imagen, se toma una del fotograma actual.

### Mapa en vivo e incidentes
**Conductores en vivo (arriba).** Supervisor, gerente y administrador ven dónde va ahora cada conductor con un viaje abierto: un punto con su nombre y su velocidad (verde = enviando datos; ámbar = sin señal hace más de 2 minutos). Se actualiza solo cada 10 s. En **Conductor** eliges a quien quieras seguir: el mapa se centra en él y dibuja el tramo reciente de su ruta; también puedes tocar su punto o su tarjeta debajo del mapa (vehículo, última actualización, velocidad, hora de inicio y eventos del viaje). Con flota asignada solo ves los conductores de tu flota. Un viaje abierto hace más de 12 horas no aparece.

**Recorridos e incidentes (abajo).** Muestra la ruta de los 10 recorridos más recientes (azul), la posición de los que siguen en curso y cada incidente como un punto con **un color por tipo** —frenada brusca en rojo, aceleración repentina en azul, exceso de velocidad en morado (otros tipos en naranja)— y **un tono por gravedad**: claro y pequeño si es leve, medio si es moderado, oscuro y más grande si es grave. Debajo del mapa está la leyenda con los colores. Filtra por recorrido y por riesgo; debajo hay la lista con las coordenadas. Un incidente sin puntos GPS no se puede ubicar y se avisa cuántos son.

**Panel del viaje (US-44).** Al elegir un recorrido aparece su panel con conductor, vehículo, fechas, nivel de seguridad, excesos, frenadas e incidentes. El gerente y el administrador pueden **Editar** (conductor, vehículo, inicio, fin y notas); solo el administrador puede **Eliminar** el viaje y ver su **Historial de cambios** (el gerente, el supervisor y el conductor reciben un error 403 si lo intentan por la API); el supervisor solo consulta. Cada acción pide un **motivo** (mínimo 10 caracteres) y, para eliminar, escribir el código del viaje (por ejemplo `VJ-BDD0A19D`). Eliminar no borra nada: el viaje deja de verse en el mapa, el historial, los comparativos, el ranking, los reportes, la IA y las fotos, pero se conserva para la auditoría. **Historial de cambios** muestra quién hizo cada cambio, con qué rol, cuándo, el motivo, el antes y el después y el impacto en el nivel de seguridad, y se exporta a Excel y PDF. El nivel de seguridad no se edita: siempre se calcula con las lecturas.

### Campana de notificaciones (arriba a la derecha)
- El número rojo son las **no leídas**. Pulsa la campana para abrir la lista. En el celular la lista se abre a lo ancho de la pantalla; ciérrala con la **×**, tocando fuera de ella o al cambiar de pestaña.
- Clic en una notificación la marca como leída; **Marcar como leídas** las marca todas. El estado se conserva al recargar.
- “En vivo” (verde) significa que recibes avisos al instante; “Sin conexión” (rojo) que se reconectará solo.
- Tipos: **Nivel de seguridad bajo** e **Incidentes repetidos**, con severidad moderada o grave.

### Comparación del nivel de seguridad
Elige **Conductor** o **Vehículo**, un rango de fechas opcional y pulsa **Consultar**. Verde 80–100, amarillo 50–79, rojo 0–49. Quien no tiene lecturas aparece como “Sin lecturas de sensor”.

### Configuración de umbrales (administrador)
Cuatro valores: nivel de seguridad bajo (0–100), incidentes repetidos (1–50), frenada brusca (−10 a −0,5) y frenada grave (−20 a −1, debe ser menor que la brusca). Los errores se muestran bajo cada campo. **Guardar cambios** aplica los valores de inmediato; **Restablecer valores por defecto** solo rellena el formulario (hay que guardar).

**Al guardar (US-45)** se muestra cada cambio con su valor anterior y el nuevo y se pide un **motivo** (mínimo 10 caracteres). **El cambio solo aplica a lecturas nuevas; el historial no se modifica:** cada incidente y notificación guarda el umbral con el que se evaluó (los anteriores a esta regla dicen «Umbral no registrado» en Historial). Debajo está el **Historial de cambios de umbrales** (fecha y hora de Colombia, cuenta, umbral, anterior → nuevo y motivo), con filtros por umbral y por usuario. Un intento sin permiso o con un valor inválido no cambia nada y queda registrado como intento denegado.

### Historial de auditoría (administrador)
Tabla de quién hizo qué y cuándo (inicio de sesión, intento fallido, registro de usuario, creación de usuario, cambio de rol, desactivación, cambio de configuración, exportaciones, claves de sistemas externos). Filtra por usuario, acción y fechas; 20 filas por página con **Anterior / Siguiente**. Incluye también los cambios a los viajes (editado, eliminado, restaurado, borrado) con su motivo y rol.

Arriba, **Informe de auditoría** (US-46): elige el periodo (y, si quieres, el responsable del área y el Product Owner) y pulsa **Generar informe de auditoría**. Se descargan el Word y el Excel de las plantillas de DriveGuard-AI llenos con los datos reales del periodo: controles evaluados, hallazgos, matriz de riesgos y plan de acción. La IA (Gemini) solo redacta la conclusión y los hallazgos con esos datos; las cifras, resultados y severidades salen de los registros.

Debajo, **Viajes eliminados** (US-44): cada viaje eliminado con su motivo; **Restaurar** lo devuelve a todas las pantallas y **Borrar** lo elimina definitivamente (viaje, lecturas, ruta, incidentes con sus imágenes y alertas), con motivo y el código del viaje. Lo borrado queda descrito en la auditoría, sin las imágenes. Los registros de auditoría no se pueden editar ni borrar desde la aplicación.

### Mi viaje (conductor, en el celular)
Abre el dashboard **con https** en el celular y entra como conductor: al permitir la ubicación ves «Estás en: calle, barrio, ciudad» y tu punto en el mapa. Pulsa **Iniciar viaje** (en iPhone permite también el sensor de movimiento). El GPS da la ruta y la velocidad; el **acelerómetro** detecta frenadas bruscas y aceleraciones repentinas (US-02 y US-03). Las alertas de frenada, aceleración y exceso de velocidad aparecen en grande y el teléfono vibra. Mantén la pantalla abierta durante el viaje y pulsa **Finalizar viaje** al terminar. Guía completa: `docs/GUIA-PRUEBAS-CELULAR.md`.

**Mi vehículo (US-48).** Antes de iniciar el viaje, en la línea **Vehículo** pulsa **Agregar mi vehículo** y escribe el tipo (carro, camioneta, camión, bus, buseta, moto u otro), la placa (5 a 7 letras y números, por ejemplo ABC123) y, si quieres, la marca y el modelo. Con **Corregir** arreglas un dato y con **Agregar otro** registras otro vehículo (hasta 5); si tienes varios, eliges con cuál haces el viaje. El vehículo queda en tu flota (pestaña Flotas) y cada viaje queda ligado a él, así el Historial se puede filtrar por tipo de vehículo. No se puede repetir una placa ni borrar un vehículo (sus viajes lo usan). Registrar o corregir un vehículo queda en la auditoría.

Durante el viaje, cada frenada brusca, aceleración repentina o exceso de velocidad queda **marcado en el mapa** en el punto donde ocurrió (verde leve, naranja moderado, rojo grave). Si cambias de aplicación o el celular recarga la página, al volver el viaje **se retoma solo** con la ruta y las marcas guardadas; el tramo en que la pantalla estuvo fuera no queda registrado (limitación de los navegadores). El GPS se filtra: las lecturas con más de 50 m de error no se usan y la ruta se suaviza.

**Foto automática (US-05).** Al pulsar **Iniciar viaje** el navegador pide también la **cámara** → **Permitir**. **El permiso se pide una sola vez**, al iniciar el viaje: la cámara delantera queda encendida en baja resolución (640 × 480) durante el viaje, sin mostrarse, para no calentar el celular. En cada evento —frenada brusca, aceleración repentina o exceso de velocidad— la foto del conductor se toma de esa cámara, sin volver a pedir permiso. Si el navegador tiene el permiso guardado para el sitio, se agrega la foto de la vía con la cámara trasera y las dos viajan unidas en **una sola imagen**; si no lo tiene guardado (por ejemplo, en Safari del iPhone o con «Solo esta vez»), va solo la del conductor, para no preguntar en medio del viaje. Para tener siempre las dos fotos: en los ajustes del navegador, permite la cámara para este sitio. Al finalizar el viaje la cámara se apaga. Mientras toma las fotos, la línea Cámara dice «Tomando las fotos (conductor y vía)…». Cada evento queda marcado en el mapa de «Mi viaje» con su color unos segundos después de la alerta (si se pierde el aviso en vivo, la página vuelve a leer los eventos cada 20 s). La alerta dice «(con foto)», la última foto se ve en pequeño y el supervisor la recibe al instante en la pestaña **Cámara**. **No graba video.** Pon el celular en un soporte con la cámara delantera mirando hacia la vía. Si no se da el permiso o no hay cámara, el viaje sigue igual, sin fotos, y aparece **Activar cámara** para intentarlo de nuevo.

### Asistente IA (todos los roles)
A la izquierda, el **resumen de los últimos 30 días**: recorridos, eventos, nivel de seguridad promedio, tendencia de esta semana frente a la anterior, eventos por tipo, conductores con más riesgo y la hora con más eventos. A la derecha, un **chat** para preguntarle a la IA en lenguaje normal («¿Quién es el conductor con más riesgo?», «¿Esta semana vamos mejor o peor?», «¿Qué recomiendas?»), con preguntas sugeridas. El administrador ve todas las flotas; supervisor y gerente, su flota; el conductor, solo sus viajes. Responde Gemini cuando está configurado (`GEMINI_API_KEY` en Render) y, si no, el asistente responde con los mismos datos («Calculado con los datos de la flota»). A Gemini solo se le envía el resumen (nombres y conteos), nunca correos, contraseñas ni ubicaciones.

### Mis viajes (conductor)
Lista de tus viajes con fecha, duración y cantidad de eventos. Para encontrar uno, usa **Buscar por fecha** (muestra solo los viajes de ese día) y elígelo en la lista (en el celular, en **Elegir viaje**). Al elegirlo ves la ruta completa en el mapa con cada evento marcado con los colores por tipo y gravedad, la distancia recorrida y el nivel de seguridad del viaje. La ruta se ajusta a las calles (ver *Ruta por las calles* en *Mi viaje*); debajo del mapa dice si quedó ajustada o si se muestra tal como la midió el GPS.

**Ocultar un viaje.** Con **Ocultar este viaje** el viaje sale de tu lista (por ejemplo, un viaje de prueba). **No se borra:** tu supervisor, el ranking y los reportes lo siguen viendo. En la pestaña **Ocultos** están los que ocultaste; con **Mostrar de nuevo** vuelve a tu lista. El viaje en curso no se puede ocultar hasta finalizarlo.

**Ruta por las calles.** El GPS del celular tiene un margen de error de 5 a 50 m, y unir los puntos en línea recta hacía que la ruta pasara por encima de edificios. Ahora la ruta se ajusta a las calles con **OSRM** (motor de rutas libre de OpenStreetMap): en «Mi viaje», cada 30 segundos se ajusta el tramo nuevo, y en «Mis viajes», el viaje completo al abrirlo. A OSRM solo se envían coordenadas, sin nombres, correos ni identificadores. Se usa su servidor público gratuito, que acepta pocas consultas (10 puntos por consulta, una por segundo); si no responde, se dibuja la ruta tal como la midió el GPS. En la prueba del 02/12/2026, con un GPS simulado con 11 m de error promedio, la ruta ajustada quedó en promedio a 1 m de la calle.

**Flotas (US-34 y US-47).** El administrador crea flotas y asigna conductores, vehículos y usuarios. El administrador y el gerente pueden **Editar** una flota (nombre y descripción) y **Eliminarla**; un gerente con flota asignada solo gestiona la suya. Cada acción pide un **motivo** (mínimo 10 caracteres) y queda en la auditoría con la cuenta, la fecha y hora, la IP, el antes y el después. Solo se puede eliminar una flota **vacía**: si tiene conductores, vehículos, usuarios o sistemas externos, el sistema dice cuántos y hay que moverlos antes; para confirmar se escribe el nombre exacto de la flota.

### Usuarios y permisos (administrador)
**+ Agregar usuario** crea un usuario con el rol que elijas (conductor, supervisor, gerente o administrador). En la lista, cambia el **rol** con el selector de cada fila o pulsa **Desactivar** para que esa persona ya no pueda iniciar sesión (**Activar** lo revierte). Tu propio usuario no se puede desactivar ni perder el rol de administrador. Quien cambie de rol debe volver a iniciar sesión para verlo.

> Nota: el formulario público *Crear una cuenta nueva* del login crea siempre conductores; los demás roles se crean desde aquí.

### Problemas frecuentes
| Síntoma | Qué hacer |
|---|---|
| “No se pudo conectar con el servidor” | Esperar 1 min (arranque en frío) y reintentar; si sigue, revisar el plan de contingencia (H28). |
| Vuelve al login solo | La sesión venció: ingresar de nuevo. |
| “No tienes permiso para guardar” | Tu rol no es administrador. |
| Mensaje de umbral “no existe” al guardar | Un técnico debe ejecutar `node src/sembrar-umbrales.js` en el backend. |

## Parte 2. API (resumen)
Base: `https://driveguard-backend-4uk5.onrender.com`. Autenticación: cabecera `Authorization: Bearer <token>` (JWT de `/login`, 8 h). Errores: JSON `{ "error": "mensaje" }` con 400 (datos inválidos), 401 (sin sesión / token vencido), 403 (rol insuficiente), 404, 500.

| Método y ruta | Rol | Descripción |
|---|---|---|
| `POST /login` `{correo, contrasena}` | público | Devuelve `{token, usuario}` |
| `POST /registro` `{nombre, correo, contrasena}` | público | Crea un usuario con rol `conductor`; el rol enviado por el cliente se ignora. Contraseña de 8+ caracteres; correo repetido → 409 |
| `POST /recuperar/solicitar` `{correo}` | público | Envía por correo un código de 6 dígitos (vence en 15 min). Misma respuesta exista o no la cuenta |
| `POST /recuperar/restablecer` `{correo, codigo, nueva_contrasena}` | público | Cambia la contraseña con el código (un solo uso, 5 intentos) |
| `GET /configuracion` | sesión | Lista `[{clave, valor}]` |
| `PUT /configuracion/:clave` `{valor, motivo}` | administrador | Cambia un umbral: motivo obligatorio (10+ caracteres), validado con zod y por rango; el cambio y su auditoría van en la misma transacción. Solo aplica a lecturas nuevas: lo ya guardado conserva su `umbral_aplicado`. Los intentos sin permiso o inválidos quedan como `umbral_intento_denegado` |
| `POST /auditoria/informe` `{desde, hasta, responsable_area?, product_owner?}` | administrador | Informe de auditoría (Word y Excel de las plantillas) con los datos del periodo; ver `docs/evidencias/US-46-informe-auditoria-ia.md` |
| `GET /configuracion/historial?clave=&usuario_id=&incluir_denegados=1` | administrador | Historial de cambios de umbrales (fecha en hora de Colombia, cuenta, anterior → nuevo, motivo) |
| `GET /conductores`, `GET /vehiculos/tipos` | sesión | Catálogos |
| `GET /recorridos?pagina&limite` | sesión | Recorridos paginados |
| `POST /lecturas` | dispositivo | Registra lectura; puede crear incidente y notificaciones |
| `POST /incidentes` `{imagen, tipo, nivel_riesgo, recorrido_id?}` | cámara | Crea el incidente; con `recorrido_id` lo liga al recorrido, avisa por Socket.io y evalúa notificaciones. `imagen` debe ser `data:image/jpeg\|png\|webp;base64,…` de hasta 1,5 MB |
| `POST /lecturas` `{…, imagen?}` | conductor (celular) | US-05: si la lectura es una frenada brusca, una aceleración repentina o pasa el límite de velocidad, la foto opcional se guarda en ese incidente y la alerta lleva `incidente_id` y `con_foto: true`. Una foto no válida se ignora y la lectura se guarda igual |
| `GET /incidentes/fotos?limite=20` | todos (según su alcance) | Emergencias con foto, de la más reciente a la más antigua: tipo, riesgo, fecha y conductor, sin la imagen |
| `GET /incidentes/:id/foto` | todos (según su alcance) | `{ id, imagen }`; 403 si el incidente es de otro conductor o de otra flota |
| `POST /gps`, `GET /recorridos/:id/gps` | dispositivo / sesión | Puntos GPS |
| `GET /recorridos/:id/nivel-seguridad` | sesión | `{total_lecturas, excesos_velocidad, frenadas_bruscas, total_incidentes, nivel_seguridad}` |
| `GET /recorridos/:id/incidentes-mapa` | sesión | Incidentes con coordenadas |
| `GET /flota/en-vivo` | supervisor, gerente, administrador (con flota, solo la suya) | Conductores con viaje abierto: última ubicación, velocidad, estado (en_movimiento, sin_senal, sin_ubicacion), vehículo, eventos y los últimos 60 puntos de la ruta |
| `GET /incidentes/historial` | sesión | Historial filtrable |
| `GET /comparacion/nivel-seguridad?por=conductor\|vehiculo&fecha_inicio&fecha_fin` | sesión | Comparación |
| `GET /reportes/nivel-seguridad/:conductor_id` | sesión | Reporte por conductor |
| `GET /reportes/exportar` | admin, gerente | PDF/Excel (auditado) |
| `POST /reportes/generar-ahora`, `GET /reportes/periodico` | admin / sesión | Reportes periódicos |
| `GET /notificaciones`, `PATCH /notificaciones/:id/leida`, `PATCH /notificaciones/leer-todas` | sesión | Centro de notificaciones (H21) |
| `GET /auditoria?usuario_id&accion&desde&hasta&pagina&limite` | administrador | Historial (límite máx. 200) |
| `GET /usuarios` | administrador | Lista de usuarios (también para filtros) |
| `POST /usuarios` `{nombre, correo, contrasena, rol, flota_id?}` | administrador | Crea un usuario con el rol elegido (conductor, supervisor, gerente o administrador); contraseña de 8+ caracteres (US-19) |
| `PUT /usuarios/:id` `{nombre?, rol?, activo?, contrasena?, flota_id?}` | administrador | Cambia el rol, asigna una contraseña nueva o desactiva; un usuario inactivo no puede iniciar sesión. El administrador no puede desactivarse a sí mismo (US-19) |
| `GET /ranking/conductores?periodo=semana\|mes` | gerente, administrador | Ranking de riesgo y tendencia (US-30) |
| `GET /reportes/flota?formato=pdf\|excel`, `GET/PUT /reportes/suscripcion`, `GET /reportes/envios`, `POST /reportes/enviar-ahora` | gerente, administrador | Reporte automático por correo (US-31) |
| `GET /ia/recorridos-recientes`, `GET /ia/estado` | sesión / administrador | Clasificación de riesgo por IA (US-38) |
| `GET /ia/resumen-flota` | sesión | Resumen de los últimos 30 días según el rol (conductor: sus viajes; flota del usuario; administrador: todas) |
| `POST /ia/preguntar` `{pregunta}` | sesión | Respuesta del asistente (Gemini, o con los datos si Gemini no está disponible). Máx. 500 caracteres |
| `GET /flotas`, `POST /flotas`, `GET /flotas/miembros`, `PUT /flotas/asignar` | sesión / administrador | Varias flotas (US-34) |
| `PATCH /flotas/:id` `{nombre?, descripcion?, motivo}`, `DELETE /flotas/:id` `{motivo, confirmacion}` | administrador / gerente (con flota asignada, solo la suya) | Editar y eliminar flotas (US-47): eliminar solo si está vacía (409 con cuántos miembros tiene); auditado |
| `POST /integraciones/clientes`, `GET /integraciones/clientes`, `POST /integraciones/clientes/:id/rotar-clave`, `PUT /integraciones/clientes/:id/desactivar`, `GET /integraciones/webhooks` | administrador | Sistemas externos y sus claves (US-35) |
| `POST /viajes/iniciar {vehiculo_id?}`, `GET /viajes/actual`, `POST /viajes/:id/finalizar` | conductor | Viaje desde el celular: crea o retoma el recorrido en curso y lo cierra. El viaje queda con el vehículo elegido o, si no se envía, con el último que registró el conductor |
| `GET /mis-vehiculos`, `POST /mis-vehiculos {tipo, placa, marca?, modelo?}`, `PATCH /mis-vehiculos/:id` | conductor | Sus vehículos (US-48): placa única de 5 a 7 letras y números, tipo de una lista, hasta 5 por conductor; quedan en su flota; auditado |
| `GET /viajes?limite=30` (`&ocultos=1` para los ocultos) | conductor | «Mis viajes»: sus recorridos con lecturas, eventos por tipo y cantidad de graves |
| `PATCH /viajes/:id` `{oculto: true \| false}` | conductor | Oculta un viaje terminado de «Mis viajes» o lo vuelve a mostrar (no borra datos; queda en Auditoría) |
| `PATCH /recorridos/:id`, `DELETE /recorridos/:id`, `POST /recorridos/:id/restaurar`, `DELETE /recorridos/:id/definitivo` (con `motivo`) | gerente / administrador (restaurar y borrado definitivo: solo administrador) | Editar, eliminar (borrado lógico), restaurar y borrar un viaje; todo queda en la auditoría con antes/después e impacto (ver `docs/evidencias/US-44-edicion-eliminacion-viajes.md`) |
| `GET /recorridos/:id/historial-auditoria` (`/exportar?formato=xlsx\|pdf`) | supervisor / gerente / administrador | Línea de tiempo de cambios de un viaje y su exportación |
| `POST /lecturas` `{recorrido_id, velocidad, aceleracion, lat?, lng?}` con token de conductor | conductor | Lectura del celular con GPS; solo en sus propios recorridos; genera alertas de frenada (aceleración ≤ −3), aceleración repentina (≥ +3) y exceso de velocidad |
| `GET /api/externa/v1/incidentes`, `GET /api/externa/v1/niveles-riesgo` | sistema externo (`x-api-key`) | Datos de su flota, con límite por minuto (US-35, ver `docs/US-35-api-integracion.md`) |

Eventos Socket.io: `alerta` (a `conductor:<id>`; el conductor se registra con `registrar_conductor` enviando su token), `alerta_flota` y `notificacion` (a la sala de la flota del usuario, `flota:<id>`, o a `flota:todas` para quien ve todas las flotas — US-34).

Webhooks (US-35): ante un evento crítico se hace `POST` firmado (`X-DriveGuard-Firma`) a la URL de cada sistema externo activo de la flota.

Roles: `administrador` (también acepta `admin`), `gerente`, `supervisor`, `conductor`. La comparación de roles ignora mayúsculas y normaliza `admin` → `administrador`.
