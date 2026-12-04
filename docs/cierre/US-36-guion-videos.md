# US-36 — Libretos de los videos cortos de capacitación

Siete videos de 1 a 3 minutos, grabados **solo con datos de prueba**: usuarios de prueba, flota de prueba y viajes
de prueba. Nunca se muestran datos reales de conductores, contraseñas ni claves.

**Cómo grabar**

- **Computador:** pantalla completa a 1080p, con el puntero visible y el navegador al 100 %.
- **Celular (videos 1 y 2):** grabación de pantalla vertical. Antes de grabar, activa *No molestar* para que no
  aparezcan notificaciones personales.
- **Dirección:** `https://driveguard-ai-4env.onrender.com`. Ábrela 1 minuto antes de grabar, porque el servidor
  gratuito tarda en despertar.
- **Al terminar:** sube los videos a la carpeta del proyecto en Drive y anota el enlace en la tabla del final.

**Regla de la narración:** di primero **para qué sirve** y después **cómo se hace**. Cierra cada video con la misma frase:
«Si algo no funciona, revisa las preguntas frecuentes o escribe a soporte».

| # | Video | Rol | Dispositivo | Duración |
|---|---|---|---|---|
| 1 | Ingresar y conocer el panel | Todos | Computador | 2 min |
| 2 | Mi viaje: el celular como sensor y la foto automática | Conductor | Celular | 3 min |
| 3 | Atender una alerta y ver la foto del evento | Supervisor | Computador | 2 min |
| 4 | Historial, mapa y Mis viajes | Supervisor y conductor | Computador | 2 min |
| 5 | Preguntarle al Asistente IA | Todos | Computador | 2 min |
| 6 | Decidir con el ranking y los reportes, y corregir un viaje | Gerente | Computador | 3 min |
| 7 | Administrar usuarios, flotas y umbrales | Administrador | Computador | 3 min |

---

## Video 1 — Ingresar y conocer el panel (2 min · todos)

**Objetivo:** que cualquier usuario sepa entrar, reconozca su rol y recupere la contraseña si la olvida.
**Preparación:** un usuario supervisor de prueba y la sesión cerrada.

| Tiempo | En pantalla | Narración |
|---|---|---|
| 0:00 | Pantalla de inicio de sesión | «Bienvenido a DriveGuard AI, la plataforma que detecta conducción riesgosa en tu flota y te avisa a tiempo. En este video vas a aprender a entrar y a moverte por el panel.» |
| 0:15 | Escribir el correo y la contraseña de prueba → Ingresar | «Para entrar, escribe tu correo y tu contraseña y pulsa Ingresar.» |
| 0:30 | Señalar el nombre y el rol arriba | «Arriba ves tu nombre y tu rol. El rol decide qué ves: el conductor ve sus viajes; el supervisor, su flota; el gerente, además, el ranking y los reportes; y el administrador, todo.» |
| 0:50 | Recorrer el menú: Inicio, Asistente IA, Cámara, Mapa, Alertas, Historial | «En el menú de la izquierda están tus pestañas. Inicio es la vista general en vivo. Las demás las veremos en los siguientes videos.» |
| 1:10 | Campana de notificaciones | «La campana te avisa de los eventos críticos, aunque estés en otra pestaña.» |
| 1:25 | Cerrar sesión → en el login, «¿Olvidaste tu contraseña?» | «Para salir, usa Cerrar sesión. Si olvidas tu contraseña, pulsa “¿Olvidaste tu contraseña?” y te llegará al correo un código de 6 dígitos para crear una nueva.» |
| 1:50 | Pantalla de login | «Si algo no funciona, revisa las preguntas frecuentes o escribe a soporte.» |

---

## Video 2 — Mi viaje: el celular como sensor y la foto automática (3 min · conductor)

**Objetivo:** que el conductor sepa iniciar y terminar un viaje, y entienda qué hacen el GPS y la cámara.
**Preparación:**

- Un conductor de prueba.
- Celular con ubicación activada, en un soporte, con la pantalla hacia el conductor y la cámara trasera libre, mirando la vía.
- Lo graba una persona que **no** va manejando, en un lugar seguro y a baja velocidad.

| Tiempo | En pantalla | Narración |
|---|---|---|
| 0:00 | Login en el celular con el conductor de prueba | «Si eres conductor, tu celular es el sensor: mide tu velocidad, tus frenadas y tus aceleraciones mientras manejas. No necesitas instalar nada, funciona en el navegador.» |
| 0:20 | Pestaña Mi viaje | «Entra a Mi viaje. Aquí ves tu ubicación en el mapa y las alertas en vivo.» |
| 0:35 | Pulsar Iniciar viaje → aceptar los permisos de ubicación, movimiento y cámara | «Pulsa Iniciar viaje. La primera vez, el navegador te pide permiso para la ubicación, el movimiento y la cámara. Acepta los tres; sin ellos no se pueden detectar los eventos.» |
| 1:00 | Mapa con la ruta que se dibuja; velocidad en pantalla | «Mientras manejas, la ruta se dibuja sobre las calles y ves tu velocidad. Deja la pantalla encendida y la pestaña abierta.» |
| 1:20 | Mensaje de la cámara: lista | «La cámara no queda encendida todo el tiempo, para que el celular no se caliente. Solo se enciende un instante cuando pasa algo: una frenada brusca, una aceleración repentina o un exceso de velocidad.» |
| 1:45 | Una frenada de prueba suave → aparece la alerta | «Cuando ocurre un evento, te sale la alerta en la pantalla, el celular toma una foto del conductor con la cámara delantera y otra de la vía con la trasera, y las envía juntas con el evento. Así tu supervisor ve qué pasó y por qué.» |
| 2:15 | Detenerse en un lugar seguro → Finalizar viaje | «Al llegar, pulsa Finalizar viaje. El viaje queda guardado con su ruta, sus eventos y tu nivel de seguridad.» |
| 2:35 | Pestaña Mis viajes con el viaje recién guardado | «En Mis viajes puedes revisarlo cuando quieras. Y recuerda: nunca manipules el celular mientras manejas.» |
| 2:50 | Pantalla de Mis viajes | «Si algo no funciona, revisa las preguntas frecuentes o escribe a soporte.» |

---

## Video 3 — Atender una alerta y ver la foto del evento (2 min · supervisor)

**Objetivo:** que el supervisor reaccione a una alerta y use la foto para entender el evento.
**Preparación:** un supervisor de prueba con sesión abierta y un evento con foto (puede ser el del video 2).

| Tiempo | En pantalla | Narración |
|---|---|---|
| 0:00 | Inicio, con el panel en vivo | «Como supervisor, tu trabajo es reaccionar rápido cuando un conductor tiene un evento de riesgo. DriveGuard te avisa en el momento.» |
| 0:15 | Llega la alerta y suena la campana | «Cuando un conductor frena de golpe, acelera de repente o pasa el límite de velocidad, te llega una alerta con el tipo de evento y su nivel de riesgo.» |
| 0:35 | Pestaña Alertas: lista con colores por severidad | «En Alertas las ves todas. El color indica la gravedad: primero atiende las de riesgo alto.» |
| 0:55 | Pestaña Cámara: grilla de fotos de emergencia → abrir la foto | «En Cámara están las fotos que tomó el celular en cada evento. Ábrela para ver al conductor en ese instante: si iba distraído, con el celular en la mano o atento a la vía.» |
| 1:25 | Volver a Alertas → Marcar como leídas | «Cuando la hayas revisado, pulsa Marcar como leídas para que tu equipo sepa que ya fue atendida.» |
| 1:45 | Lista de alertas | «Si algo no funciona, revisa las preguntas frecuentes o escribe a soporte.» |

---

## Video 4 — Historial, mapa y Mis viajes (2 min · supervisor y conductor)

**Objetivo:** que se encuentren los eventos pasados y se vea dónde ocurrieron.
**Preparación:** un supervisor y un conductor de prueba con viajes guardados.

| Tiempo | En pantalla | Narración |
|---|---|---|
| 0:00 | Historial (supervisor) | «Para encontrar patrones, por ejemplo un conductor que frena brusco siempre en la misma zona, usa el Historial.» |
| 0:15 | Filtrar por conductor, tipo de vehículo y fechas | «Filtra por conductor, por tipo de vehículo o por un rango de fechas. La lista muestra cada evento con su hora y su nivel de riesgo.» |
| 0:40 | Pestaña Mapa: puntos por color | «En el Mapa ves dónde ocurrieron. Cada tipo tiene su color: frenada en rojo, aceleración en azul y exceso de velocidad en morado; cuanto más oscuro y grande el punto, más grave fue. Si varios puntos se juntan en una esquina, ahí hay un punto peligroso. Al elegir un recorrido ves sus datos: conductor, fechas, nivel de seguridad e incidentes.» |
| 1:05 | Cerrar sesión → entrar como conductor → Mis viajes | «El conductor no ve el mapa de toda la flota, pero sí sus propios viajes.» |
| 1:20 | Abrir un viaje: ruta ajustada a las calles, eventos y nivel de seguridad | «En Mis viajes elige un viaje: ves la ruta sobre las calles, dónde ocurrió cada evento y tu nivel de seguridad. Úsalo para mejorar en el próximo viaje.» |
| 1:45 | Detalle del viaje | «Si algo no funciona, revisa las preguntas frecuentes o escribe a soporte.» |

---

## Video 5 — Preguntarle al Asistente IA (2 min · todos)

**Objetivo:** que el usuario obtenga un resumen y respuestas sobre sus datos sin buscar a mano.
**Preparación:** un gerente de prueba con datos de la flota de prueba.

| Tiempo | En pantalla | Narración |
|---|---|---|
| 0:00 | Pestaña Asistente IA | «Cuando no tienes tiempo de revisar tabla por tabla, el Asistente IA te resume lo importante. Usa inteligencia artificial, con Gemini de Google, sobre los datos de tu flota.» |
| 0:20 | Señalar el resumen de la flota y la etiqueta «IA (Gemini)» | «Arriba aparece el resumen de la flota. La etiqueta “IA (Gemini)” indica que la respuesta la generó la inteligencia artificial.» |
| 0:40 | Escribir: «¿Qué conductor tuvo más frenadas bruscas esta semana?» → Enviar | «También puedes preguntarle en tus palabras, por ejemplo: “¿Qué conductor tuvo más frenadas bruscas esta semana?”.» |
| 1:05 | Leer la respuesta | «El asistente responde solo con los datos que tu rol puede ver: el conductor, sus viajes; el supervisor y el gerente, su flota.» |
| 1:30 | Señalar que es una ayuda, no una decisión | «Tómalo como un apoyo: antes de tomar una decisión, confírmala en el Historial o en el Ranking.» |
| 1:45 | Pantalla del asistente | «Si algo no funciona, revisa las preguntas frecuentes o escribe a soporte.» |

---

## Video 6 — Decidir con el ranking y los reportes, y corregir un viaje (3 min · gerente)

**Objetivo:** que el gerente sepa a quién intervenir primero y cómo llevar los datos a una reunión.
**Preparación:** un gerente de prueba y un correo de prueba para el envío programado.

| Tiempo | En pantalla | Narración |
|---|---|---|
| 0:00 | Pestaña Ranking | «Como gerente, necesitas saber a quién capacitar primero. Para eso está el Ranking.» |
| 0:15 | Cambiar entre semana y mes | «Ordena a los conductores por riesgo, por semana o por mes. Los primeros de la lista son los que más eventos de riesgo tienen.» |
| 0:40 | Gráfica de tendencia | «La tendencia muestra si un conductor mejora o empeora. Si después de una capacitación la línea baja, la capacitación funcionó.» |
| 1:05 | Pestaña Comparativo: por conductor y por vehículo | «En Comparativo ves el nivel de seguridad por conductor o por vehículo. Sirve para detectar un vehículo que falla, no solo a una persona.» |
| 1:35 | Pestaña Reportes → exportar PDF → exportar Excel | «En Reportes descargas el informe de la flota: en PDF para presentarlo y en Excel para trabajar los números.» |
| 2:05 | Pulsar «Recibir este reporte por correo cada lunes» | «Y si quieres recibirlo sin entrar a la plataforma, pulsa “Recibir este reporte por correo cada lunes”: te llega cada semana con los datos al día.» |
| 2:35 | Pestaña Mapa → elegir un recorrido → Editar (cambiar la nota) | «Si un viaje quedó mal registrado, elígelo en el Mapa y pulsa Editar. Siempre se pide el motivo, y el cambio queda registrado con tu nombre, la fecha y la hora. Si hay que eliminarlo, pídeselo al administrador: solo él puede eliminar viajes y ver su historial de cambios.» |
| 3:05 | Viaje editado | «Si algo no funciona, revisa las preguntas frecuentes o escribe a soporte.» |

---

## Video 7 — Administrar usuarios, flotas y umbrales (3 min · administrador)

**Objetivo:** que el administrador configure quién ve qué y cuándo se considera riesgoso un evento.
**Preparación:** un administrador de prueba. Los usuarios y la flota que se crean en el video son de prueba y se
borran al terminar.

| Tiempo | En pantalla | Narración |
|---|---|---|
| 0:00 | Pestaña Usuarios con la tabla de permisos por rol | «El administrador decide quién entra y qué puede ver. Empecemos por los usuarios.» |
| 0:15 | Crear un supervisor de prueba | «Crea el usuario y asígnale su rol. Abajo está la tabla de lo que puede hacer cada rol. Los conductores, en cambio, se registran solos desde el login.» |
| 0:45 | Pestaña Flotas → crear flota → asignar conductor, vehículo y supervisor | «Con las flotas separas la operación: cada supervisor y cada gerente ven solo las alertas de su flota. Crea la flota y asígnale conductores, vehículos y usuarios. Con Editar le cambias el nombre y con Eliminar retiras una flota vacía; siempre con un motivo, que queda en la auditoría.» |
| 1:25 | Pestaña Umbrales → cambiar un valor (por ejemplo, el límite de velocidad) → Guardar | «En Umbrales defines desde cuándo un evento es riesgoso: la fuerza de una frenada, de una aceleración o el límite de velocidad. Al guardar confirmas el valor anterior y el nuevo y escribes el motivo. El cambio solo aplica a las lecturas nuevas: lo que ya pasó conserva el umbral con que se evaluó, y abajo queda el historial de cambios.» |
| 2:05 | Pestaña Auditoría: ver el cambio recién hecho | «Todo cambio queda en Auditoría: quién lo hizo, qué cambió y cuándo. Solo el administrador elimina viajes, desde el Mapa, y ve su historial de cambios. Arriba están los viajes eliminados: desde aquí se restauran o, con el código del viaje, se borran definitivamente. Así hay control y nada se modifica sin dejar rastro.» |
| 2:35 | Devolver el umbral a su valor y borrar los datos de prueba | «Si algo no funciona, revisa las preguntas frecuentes o escribe a soporte.» |

---

## Registro (lo completa el equipo)

| # | Enlace al video | Grabado por | Fecha |
|---|---|---|---|
| 1 | | | |
| 2 | | | |
| 3 | | | |
| 4 | | | |
| 5 | | | |
| 6 | | | |
| 7 | | | |

> La integración por API (antes video 6) queda documentada en `docs/US-35-api-integracion.md`. Es para
> desarrolladores, así que no se graba en la capacitación de usuarios.
