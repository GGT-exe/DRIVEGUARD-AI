# US-36 — Guía rápida de DriveGuard AI

Una página por rol. Para el detalle de cada pantalla ver el manual `docs/H25-manual-usuario-y-api.md`.

**Dirección del sistema:** la URL del dashboard que entrega el equipo en el acta (`US-36-acta-entrega.md`).
**Primer ingreso del día:** el servidor gratuito se duerme; la primera carga puede tardar hasta 1 minuto.

---

## Conductor

1. **Crear la cuenta:** en el login pulsa *Crear una cuenta nueva* (nombre, correo, contraseña). La cuenta queda con rol conductor.
2. **Inicio:** tu nivel de seguridad y la clasificación de riesgo de tus últimos recorridos.
3. **Alertas:** cada frenada brusca o exceso aparece al instante, con su severidad (bajo, medio, alto).
4. **Historial y Mapa:** dónde y cuándo ocurrieron tus incidentes.
5. Solo ves **tus** datos. Si ves algo de otro conductor, avisa al administrador.

## Supervisor de flota

1. Ingresa con el correo y la contraseña que te dio el administrador.
2. **Campana (arriba a la derecha):** notificaciones críticas en vivo (nivel de seguridad bajo, incidentes repetidos). Márcalas como leídas al atenderlas.
3. **Alertas:** lo que pasa en este momento en tu flota.
4. **Mapa:** elige un recorrido; los marcadores tienen el color del nivel de riesgo.
5. **Historial:** filtra por conductor, tipo de vehículo y fechas.
6. **Cámara:** registra un incidente con imagen.
7. Si tienes una flota asignada, solo ves esa flota.

## Gerente de flota

Todo lo del supervisor, y además:

1. **Ranking:** conductores ordenados de mayor a menor riesgo, con su tendencia (sube, estable, baja). «Datos insuficientes» = pocos recorridos.
2. **Comparativo:** nivel de seguridad por conductor o vehículo en un rango de fechas.
3. **Reportes:** descarga en PDF o Excel. Activa *Recibir reporte por correo* para que llegue solo cada lunes.
4. **Panel de IA (Inicio):** clasificación de cada recorrido con su confianza y una explicación corta.

## Administrador

Todo lo del gerente, y además:

1. **Usuarios:** crea usuarios, asigna el rol (supervisor, gerente, administrador) y desactiva a quien ya no deba entrar.
2. **Flotas:** crea flotas y asigna conductores, vehículos y usuarios.
3. **Umbrales:** cambia desde qué valor se considera frenada brusca, exceso de velocidad o evento crítico. Los valores fuera de rango se rechazan.
4. **Auditoría:** quién hizo qué y cuándo (inicios de sesión, cambios de rol, exportaciones, cambios de umbral).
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
