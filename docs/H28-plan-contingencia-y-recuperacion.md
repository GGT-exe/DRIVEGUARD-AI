# H28 – Plan de contingencia y recuperación

## Componentes y puntos de fallo
| Componente | Dónde vive | Riesgo principal |
|---|---|---|
| Backend (Express + Socket.io) | Render Web Service | Se duerme (plan gratuito), deploy fallido |
| Base de datos (PostgreSQL + PostGIS) | Render Postgres | **Expira a ~30 días en plan gratuito** (ya ocurrió) |
| Frontend | local / hosting estático | URL de API incorrecta |
| Correo | SMTP externo | Credenciales caídas (no detiene el sistema) |

## Escenarios y respuesta
| Escenario | Detección | Acción | Tiempo objetivo |
|---|---|---|---|
| Servidor dormido | Primera petición tarda ~1 min | Esperar; opcional: ping periódico a `/` | 1–2 min |
| Deploy fallido | Render “Failed” | Ver logs; confirmar Root Directory `backend`, build `npm install && npx prisma generate`, start `node src/server.js`; hacer *Rollback* al último deploy bueno | 15 min |
| Base expirada o perdida | 500 en todo, logs con error de conexión | Crear Postgres nuevo → actualizar `DATABASE_URL` → redeploy (al arrancar, `scripts/preparar-bd.js` activa PostGIS y crea las tablas) → restaurar el último respaldo (abajo) → `node src/sembrar-umbrales.js` si no hay datos → `node scripts/crear-administrador.js` (el registro público solo crea conductores) | 30 min |
| Credenciales filtradas | Aviso o sospecha | Seguir el procedimiento «Rotación de credenciales» (abajo) | 15 min |
| Clave de un sistema externo filtrada (US-35) | Aviso del cliente o uso extraño en `ultimo_uso` | `POST /integraciones/clientes/:id/rotar-clave` y entregar la nueva clave; o `PUT …/desactivar` | 5 min |
| Correo caído | Aviso `[correo]` en logs | Nada urgente: las notificaciones siguen guardadas y en vivo; corregir credenciales | — |
| Error inesperado en producción | Alerta de Sentry | Revisar el evento, reproducir, corregir, redeploy | según prioridad H26 |

## Copias de seguridad
- **Automática (semanal):** el flujo de GitHub Actions `.github/workflows/prueba.yml` corre los domingos a las 3:00 UTC (y a mano con *Run workflow*). Hace `pg_dump`, **restaura el respaldo en una base PostGIS vacía**, compara el número de filas de 10 tablas y guarda el `.sql` como artefacto 90 días. El resumen de cada ejecución muestra la tabla original vs restaurada. Requisitos: `feature/HU01-preparacion-entorno` debe ser la **rama predeterminada** del repositorio (Settings → General → Default branch), porque GitHub solo programa y permite ejecutar a mano los flujos de esa rama, y el secreto `DATABASE_URL` debe existir en Settings → Secrets and variables → Actions.
- **Manual:** `node scripts/backup.js` (deja `backend/backups/*.dump`, conserva los últimos 7; la carpeta no se sube al repositorio).
- **Ensayo de restauración manual:** `RESTORE_DATABASE_URL=<base de prueba vacía> node scripts/probar-restauracion.js backups/<archivo>.dump`. El script se niega a restaurar sobre la base de producción y compara las filas tabla por tabla.
- **Restaurar de verdad** en una base nueva: `pg_restore --no-owner --no-privileges -d "<URL nueva>" archivo.dump` (o `psql "<URL nueva>" -f archivo.sql` si viene del artefacto de GitHub).
- La **estructura** siempre se puede recrear con `prisma db push`; los datos de simulación se regeneran con el simulador.
- Calendario: poner un recordatorio a los 25 días de crear la base para migrar o renovar.

## Rotación de credenciales
1. `JWT_SECRET`: en Render → driveguard-backend → Environment, generar un valor nuevo largo y aleatorio → *Save, rebuild and deploy*. Todas las sesiones abiertas se cierran (hay que volver a ingresar).
2. Contraseña de la base: en Render → driveguard-db → *Rotate password* (o crear un usuario nuevo) → copiar la nueva *Internal Database URL* en `DATABASE_URL` del backend y la *External* en el secreto `DATABASE_URL` de GitHub Actions.
3. `SIMULATOR_API_KEY`: generar una nueva en Render y ponerla en el `.env` del simulador.
4. `SENTRY_DSN`: en Sentry → Settings → Client Keys → crear una clave nueva y desactivar la anterior; actualizar Render.
5. SMTP y `GEMINI_API_KEY`: generar nuevas en el proveedor y actualizar Render.
6. Verificar: login, una lectura del simulador y que Sentry reciba un evento de prueba. Anotar fecha y responsable en la tabla de abajo.

## Lista de recuperación completa (de cero)
1. Postgres nuevo + PostGIS. 2. Variables en el servicio: `DATABASE_URL`, `JWT_SECRET`, `NODE_ENV=production`, `SENTRY_DSN`, `SMTP_*`, `DASHBOARD_URL`, `SIMULATOR_API_KEY`, `GEMINI_API_KEY`. 3. Deploy (crea PostGIS y tablas). 4. Restaurar el último respaldo o `node src/sembrar-umbrales.js`. 5. `node scripts/crear-administrador.js`. 6. Cambiar `VITE_API_URL` si cambió la URL. 7. Probar: login, `/configuracion`, una lectura de prueba, la campana.

## Responsables y comunicación
Backend/datos: Julián y Sandrid. Producto y comunicación: Geraldine. Ante una caída: avisar en el canal del equipo con hora, síntoma y acción en curso; al cerrar, registrar causa y lección en el daily.

## Pruebas del plan
- La migración a la cuenta nueva de Render (BD nueva + PostGIS + `db push` + login) siguió estos pasos y funcionó.
- La restauración desde un `pg_dump` con datos queda **automatizada**: cada ejecución del flujo semanal la ensaya y falla si la copia no se puede restaurar o le faltan tablas. La evidencia es el resumen de la ejecución en GitHub → Actions.

| Fecha | Prueba | Resultado | Responsable |
|---|---|---|---|
| | Primera ejecución manual del flujo de respaldo (rama feature como predeterminada) | | |
| | Rotación de credenciales (pasos 1 a 6) | | |
