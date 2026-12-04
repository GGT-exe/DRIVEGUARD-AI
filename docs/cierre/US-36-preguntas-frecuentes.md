# US-36 — Preguntas frecuentes

## Acceso

**¿Cómo obtengo una cuenta?**
Los conductores se registran solos en el login. Supervisores, gerentes y administradores los crea el administrador desde *Usuarios*.

**Olvidé mi contraseña.**
En el login pulsa **¿Olvidaste tu contraseña?**: llega un código de 6 dígitos al correo, válido por 15 minutos, y con él pones una contraseña nueva. Si el correo no llega (el envío necesita SMTP configurado en Render), el administrador te puede asignar una nueva desde *Usuarios*.

**¿Por qué la primera carga tarda tanto?**
El servidor está en un plan gratuito que se duerme tras 15 minutos sin uso. Despierta en menos de 1 minuto.

**¿Por qué no veo la pestaña Ranking / Reportes / Umbrales?**
Cada rol ve solo lo que puede usar. Ranking, Comparativo y Reportes son para gerente y administrador; Flotas para gerente (editar y eliminar) y administrador; Umbrales, Auditoría y Usuarios solo para administrador.

## Alertas y riesgo

**¿Qué es el nivel de seguridad?**
Un número de 0 a 100 por recorrido. Lo calcula la IA (Gemini) con las lecturas del recorrido; si no está disponible, usa el modelo local y en último caso la fórmula `100 − 5 × excesos − 10 × frenadas`.

**¿Qué significa la «confianza» del panel de IA?**
Qué tan segura está la IA de su clasificación (0 a 1). Con poca confianza conviene revisar el recorrido en el mapa.

**¿Cuándo me llega una notificación crítica?**
Cuando el nivel de seguridad de un recorrido cae bajo el umbral (por defecto 50) o un recorrido acumula incidentes repetidos (por defecto 3). La misma alerta no se repite antes de 30 minutos.

**Me llegan muchas alertas de frenada.**
El administrador puede bajar la sensibilidad en *Umbrales* (por ejemplo, frenada brusca desde −3,5 en vez de −3).

**¿La cámara del celular graba video?**
No, y tampoco queda encendida (eso calentaba el celular). El permiso se pide **una sola vez**, al iniciar el viaje. En cada evento —frenada brusca, aceleración repentina o exceso de velocidad— la cámara delantera se enciende un instante, toma la foto del conductor y se apaga. Si el navegador tiene el permiso guardado para el sitio, también toma la foto de la vía con la trasera, unida en **una sola imagen**. Esa foto llega al supervisor en la pestaña *Cámara*. Si el conductor no da el permiso, el viaje funciona igual, sin fotos.

**¿Cómo registro mi vehículo?**
En **Mi viaje**, antes de iniciar, pulsa **Agregar mi vehículo** y escribe el tipo y la placa (la marca y el modelo son opcionales). Queda en tu flota y cada viaje se guarda con ese vehículo, así el supervisor puede filtrar el historial por tipo de vehículo. Con **Corregir** arreglas un dato; si manejas varios vehículos, agrega cada uno y elige con cuál sales antes de iniciar.

**¿Por qué antes la cámara pedía permiso en cada frenada?**
Porque desde que la foto usa las dos cámaras se abría también la trasera en cada evento, y algunos celulares la tratan como un permiso aparte y volvían a preguntar. Desde el 04/12/2026 la trasera solo se usa si el permiso está guardado para el sitio; si no, va solo la foto del conductor y el permiso se pide una sola vez, al iniciar el viaje. Para no ver nunca la pregunta y tener también la foto de la vía, en los ajustes del navegador elige «Permitir» la cámara para este sitio.

**¿Dónde veo en vivo a los conductores?**
En la pestaña **Mapa** (supervisor, gerente y administrador), arriba, en **Conductores en vivo**. En **Conductor** eliges a quién seguir.

**¿Puedo borrar un viaje de «Mis viajes»?**
Puedes **ocultarlo** con «Ocultar este viaje» (por ejemplo, un viaje de prueba): sale de tu lista, pero no se borra. Tu supervisor, el ranking y los reportes lo siguen viendo, porque los eventos de riesgo no se pueden eliminar. En la pestaña «Ocultos» lo puedes mostrar de nuevo. El viaje en curso no se puede ocultar hasta finalizarlo.

**¿Qué significan los colores de los puntos en el mapa?**
El color dice qué pasó: **rojo** frenada brusca, **azul** aceleración repentina, **morado** exceso de velocidad (naranja, otros eventos). El tono y el tamaño dicen qué tan grave fue: claro y pequeño si fue leve, medio si fue moderado, oscuro y más grande si fue grave.

**En «Mi viaje» no veo el punto de un evento en el mapa, ¿qué hago?**
El punto aparece unos segundos después de la alerta, en el lugar donde ocurrió (encima del punto azul «Estás aquí»). Si la conexión en vivo se cortó, la página vuelve a pedir los eventos al servidor cada 20 segundos, así que el punto aparece igual. Si el GPS no tenía buena señal, se marca en la última ubicación buena de la ruta.

**¿Por qué el Asistente IA a veces dice «Calculado con los datos de la flota»?**
Porque esa vez no respondió Gemini (cupo gratuito agotado, demora o sin clave configurada) y el sistema respondió con los mismos datos. La respuesta es correcta, pero más corta. Cuando responde la IA, debajo dice «IA (Gemini)».

**¿Por qué el viaje deja de registrarse si salgo del navegador?**
Porque ningún navegador deja que una página web use el GPS, el acelerómetro o la cámara cuando no está en pantalla (el celular la pausa para ahorrar batería). Deja «Mi viaje» abierta con la pantalla encendida (la app evita que se apague sola). Si sales, el viaje no se pierde: al volver se retoma, pero el tramo en que estuviste fuera no queda registrado. Registrar con la pantalla apagada solo es posible con una aplicación instalada en el celular.

**¿Por qué la ruta a veces pasaba por encima de los edificios?**
Porque el GPS del celular tiene un margen de error de 5 a 50 m y los puntos se unían en línea recta. Ahora la ruta se ajusta a las calles con OpenStreetMap (OSRM). Si ese servicio no responde, se ve la ruta tal como la midió el GPS.

**¿Las alertas de otra flota me pueden llegar?**
No. Cada usuario con flota asignada solo recibe las alertas de su flota.

## Reportes

**¿Cómo recibo el reporte sin pedirlo?**
En *Reportes*, activa *Recibir reporte por correo*. Llega cada lunes a las 7:00 (hora de Colombia) en PDF y Excel.

**El reporte salió en cero.**
No hubo recorridos en ese periodo. Es el comportamiento esperado.

## Datos y seguridad

**¿Se guardan copias de la información?**
Sí, cada domingo. El respaldo se prueba restaurándolo automáticamente y se guarda 90 días.

**¿Se puede corregir o eliminar un viaje?**
Corregirlo, sí: el gerente y el administrador desde el Mapa (elige el recorrido → **Editar**), siempre con un motivo. Eliminarlo, solo el administrador (Mapa → **Eliminar**), también con motivo; a los demás roles el sistema se lo impide. Eliminar no borra los datos: el viaje deja de verse en todas las pantallas y el administrador lo puede restaurar en Auditoría → Viajes eliminados. El borrado definitivo solo lo hace el administrador, sobre un viaje ya eliminado y escribiendo su código. Todo queda en el historial de cambios del viaje, que solo ve el administrador.

**Si se cambia un umbral, ¿cambian los eventos que ya pasaron?**
No. Cada incidente y notificación guarda el umbral con el que se clasificó cuando ocurrió, y el nivel de seguridad, el ranking y el comparativo no dependen de los umbrales de la pantalla. El valor nuevo solo aplica a las lecturas que lleguen después. Los eventos anteriores a esta regla dicen «Umbral no registrado». Cada cambio de umbral queda en su historial con la cuenta, la fecha y hora, el valor anterior y el nuevo y el motivo.

**¿Cómo edito o elimino una flota?**
En la pestaña **Flotas** (administrador y gerente): **Editar** cambia el nombre o la descripción; **Eliminar** borra la flota, pero solo si está vacía. Si tiene conductores, vehículos o usuarios, el sistema dice cuántos y hay que moverlos antes a otra flota o a «Sin flota». Siempre se pide un motivo y queda en la auditoría.

**¿Quién puede ver lo que hago?**
El administrador ve en *Auditoría* los inicios de sesión, exportaciones y cambios de configuración. Esos registros no se pueden editar ni borrar.

**¿Otro sistema de la empresa puede leer los datos?**
Sí, con una clave que entrega el administrador (US-35). Solo ve su flota y tiene un límite de consultas por minuto.
