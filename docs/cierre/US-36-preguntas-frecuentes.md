# US-36 — Preguntas frecuentes

## Acceso

**¿Cómo obtengo una cuenta?**
Los conductores se registran solos en el login. Supervisores, gerentes y administradores los crea el administrador desde *Usuarios*.

**Olvidé mi contraseña.**
En el login pulsa **¿Olvidaste tu contraseña?**: llega un código de 6 dígitos al correo, válido por 15 minutos, y con él pones una contraseña nueva. Si el correo no llega (el envío necesita SMTP configurado en Render), el administrador te puede asignar una nueva desde *Usuarios*.

**¿Por qué la primera carga tarda tanto?**
El servidor está en un plan gratuito que se duerme tras 15 minutos sin uso. Despierta en menos de 1 minuto.

**¿Por qué no veo la pestaña Ranking / Reportes / Umbrales?**
Cada rol ve solo lo que puede usar. Ranking, Comparativo y Reportes son para gerente y administrador; Umbrales, Auditoría, Flotas y Usuarios solo para administrador.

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
No. Durante «Mi viaje» la cámara trasera queda encendida, con una vista pequeña marcada «REC», y solo toma **una foto** en el momento de una frenada o aceleración brusca. Esa foto llega al supervisor en la pestaña *Cámara*. Si el conductor no da el permiso, el viaje funciona igual, sin fotos.

**¿Por qué el Asistente IA a veces dice «Calculado con los datos de la flota»?**
Porque esa vez no respondió Gemini (cupo gratuito agotado, demora o sin clave configurada) y el sistema respondió con los mismos datos. La respuesta es correcta, pero más corta. Cuando responde la IA, debajo dice «IA (Gemini)».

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

**¿Quién puede ver lo que hago?**
El administrador ve en *Auditoría* los inicios de sesión, exportaciones y cambios de configuración. Esos registros no se pueden editar ni borrar.

**¿Otro sistema de la empresa puede leer los datos?**
Sí, con una clave que entrega el administrador (US-35). Solo ve su flota y tiene un límite de consultas por minuto.
