# US-36 — Guía rápida de DriveGuard AI

Una página por rol. Para el detalle de cada pantalla ver el manual `docs/H25-manual-usuario-y-api.md`.

**Dirección del sistema:** la URL del dashboard que entrega el equipo en el acta (`US-36-acta-entrega.md`).
**Primer ingreso del día:** el servidor gratuito se duerme; la primera carga puede tardar hasta 1 minuto.

---

## Conductor

1. **Crear la cuenta:** en el login pulsa *Crear una cuenta nueva* (nombre, correo, contraseña). La cuenta queda con rol conductor.
2. **Mi viaje (en el celular, con https):** la primera vez pulsa **Agregar mi vehículo** (tipo, placa y, si quieres, marca y modelo); luego permite la ubicación y pulsa **Iniciar viaje**; permite también la cámara y, en iPhone, el sensor de movimiento. Pon el celular en un soporte con la pantalla hacia ti y la cámara trasera libre, mirando la vía, y deja la pantalla abierta. Cada frenada, aceleración o exceso aparece en grande, vibra, queda marcado en el mapa y va con una foto del momento: una imagen con el conductor (cámara delantera) y la vía (cámara trasera). El permiso de la cámara se pide una sola vez, al iniciar el viaje; para que salga también la foto de la vía, permite la cámara para este sitio en los ajustes del navegador. Pulsa **Finalizar viaje** al terminar.
3. **Mis viajes:** tus viajes con la ruta, los eventos, la distancia y el nivel de seguridad. Busca uno con **Buscar por fecha** y elígelo en la lista. Con **Ocultar este viaje** lo sacas de tu lista sin borrarlo (tu supervisor lo sigue viendo); en **Ocultos** lo puedes **Mostrar de nuevo**.
4. **Colores del mapa:** cada evento tiene su color —frenada en rojo, aceleración en azul, exceso de velocidad en morado— y el tono dice la gravedad: claro y pequeño si es leve, oscuro y grande si es grave. La leyenda está debajo del mapa.
5. **Inicio y Alertas:** tu nivel de seguridad, la clasificación de riesgo de tus recorridos y cada alerta con su severidad (bajo, medio, alto).
6. **Historial:** cuándo ocurrieron tus incidentes. (El Mapa de incidentes de la flota es para supervisores, gerentes y administradores.)
7. **Asistente IA:** pregúntale en lenguaje normal por tus viajes, por ejemplo «¿Cómo voy esta semana?».
8. Solo ves **tus** datos. Si ves algo de otro conductor, avisa al administrador.

## Supervisor de flota

1. Ingresa con el correo y la contraseña que te dio el administrador.
2. **Campana (arriba a la derecha):** notificaciones críticas en vivo (nivel de seguridad bajo, incidentes repetidos). Márcalas como leídas al atenderlas.
3. **Alertas:** lo que pasa en este momento en tu flota.
4. **Mapa:** arriba, **Conductores en vivo**: dónde va ahora cada conductor en viaje, con su velocidad; en **Conductor** eliges a quién seguir. Abajo, elige un recorrido; cada marcador tiene el color de su tipo (frenada rojo, aceleración azul, exceso morado) y un tono más oscuro y grande cuanto más grave es (leyenda debajo del mapa). Al elegir un recorrido ves su panel con sus datos.
5. **Historial:** filtra por conductor, tipo de vehículo y fechas.
6. **Cámara:** arriba ves al instante las fotos que toma el celular del conductor en cada frenada, aceleración repentina o exceso de velocidad; cada foto dice el conductor, la fecha y hora y **de qué viaje es**; toca una para verla en grande. Abajo puedes registrar un incidente a mano con la cámara de tu equipo.
7. **Asistente IA:** resumen de tu flota de los últimos 30 días y preguntas en lenguaje normal («¿Qué conductor debería recibir capacitación primero?»). Si debajo dice «IA (Gemini)», respondió la inteligencia artificial; si dice «Calculado con los datos de la flota», respondió el sistema con los datos.
8. Si tienes una flota asignada, solo ves esa flota.

## Gerente de flota

Todo lo del supervisor, y además:

1. **Ranking:** conductores ordenados de mayor a menor riesgo, con su tendencia (sube, estable, baja). «Datos insuficientes» = pocos recorridos.
2. **Comparativo:** nivel de seguridad por conductor o vehículo en un rango de fechas.
3. **Reportes:** descarga en PDF o Excel. Activa *Recibir reporte por correo* para que llegue solo cada lunes.
4. **Panel de IA (Inicio):** clasificación de cada recorrido con su confianza y una explicación corta.
5. **Corregir un viaje (Mapa):** elige el recorrido y pulsa **Editar** (conductor, vehículo, fechas, notas). Siempre se pide un motivo y queda registrado. Eliminar un viaje y ver su historial de cambios es solo del administrador.
6. **Flotas:** edita el nombre o la descripción de una flota, o elimínala si está vacía (con motivo y escribiendo su nombre). Si tienes flota asignada, solo gestionas la tuya.

## Administrador

Todo lo del gerente, y además:

1. **Usuarios:** crea usuarios, asigna el rol (supervisor, gerente, administrador) y desactiva a quien ya no deba entrar.
2. **Flotas:** crea, edita y elimina flotas (solo vacías, con motivo) y asigna conductores, vehículos y usuarios.
3. **Umbrales:** cambia desde qué valor se considera frenada brusca, exceso de velocidad o evento crítico. Los valores fuera de rango se rechazan. Antes de guardar confirmas el valor anterior y el nuevo y escribes el motivo. El cambio solo aplica a lecturas nuevas: lo ya registrado no se modifica. Debajo está el historial de cambios de umbrales.
4. **Auditoría:** quién hizo qué y cuándo (inicios de sesión, cambios de rol, exportaciones, cambios de umbral y de viajes). Arriba, **Generar informe de auditoría**: eliges el periodo y descargas el Word y el Excel de auditoría llenos con los datos reales. Luego, en **Viajes eliminados**, puedes **Restaurar** un viaje o **Borrar** definitivamente (con motivo y el código del viaje). Solo tú puedes eliminar un viaje (Mapa → elegir el recorrido → **Eliminar**) y ver su **Historial de cambios**.
5. **Sistemas externos (US-35):** da de alta un sistema de la empresa y entrégale su clave. Ver `docs/US-35-api-integracion.md`.
6. **Respaldos:** revisa cada lunes en GitHub → Actions que el *Respaldo de base de datos* del domingo terminó en verde.

---

### Qué hacer si…

| Situación | Acción |
|---|---|
| No carga | Espera 1 minuto y recarga. Si sigue, avisa a soporte (`US-37-plan-soporte.md`). |
| Me sacó al login | La sesión dura 8 horas. Vuelve a ingresar. |
| No veo una pestaña | Tu rol no la tiene. Pide el cambio al administrador. |
| Llegan demasiadas alertas | El administrador puede ajustar los umbrales. |
| Olvidé la contraseña | En el login, **¿Olvidaste tu contraseña?**: llega un código de 6 dígitos al correo. |
