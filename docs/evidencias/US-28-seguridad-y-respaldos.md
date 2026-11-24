# US-28 — Seguridad de endpoints y respaldos automáticos

## Cambios de seguridad (backend/src/server.js)
| Medida | Detalle |
|---|---|
| Cabeceras HTTP | `helmet()` activo en toda la API |
| CORS | Restringido con `CORS_ORIGIN` (dominios separados por coma); sin variable = abierto (solo desarrollo). También aplica a Socket.io |
| Rate limit | General 600 peticiones / 15 min por IP; `/login` y `/registro` 10 / 15 min; ingesta del simulador 1200 / min |
| Ingesta | `POST /lecturas`, `/gps`, `/incidentes` exigen JWT **o** cabecera `x-api-key` = `SIMULATOR_API_KEY` (comparación en tiempo constante) |
| Rutas de prueba | `/prueba-simple` eliminada; `/test-alerta` solo administrador y deshabilitada con `NODE_ENV=production` |
| Reportes | `/comparacion/nivel-seguridad` y `/reportes/periodico` solo administrador, gerente o supervisor; `/reportes/nivel-seguridad/:conductor_id` valida UUID y un conductor solo ve el suyo |
| Proxy | `trust proxy` = 1 (Render) para que el límite use la IP real |

## Variables de entorno nuevas (Render y .env local)
`SIMULATOR_API_KEY` (obligatoria para el simulador), `CORS_ORIGIN`. Ver `backend/.env.example`.
Simulador: `$env:SIMULATOR_API_KEY="..."` antes de `node vehicleDataSimulator.js`.

## Pruebas
`npm test` en `backend/`: 57 pruebas pasan (3 nuevas de US-28: ingesta sin credenciales, rutas de prueba y cabeceras de helmet).

## Respaldos
1. `node scripts/backup.js` genera `backend/backups/driveguard_*.dump` con `pg_dump` (conserva los últimos 7).
2. Programarlo: Programador de tareas de Windows (diario) o un Cron Job de Render.
3. **Prueba de restauración (nunca sobre la base real):** crear una base vacía `driveguard_restore` y ejecutar
   `pg_restore --no-owner -d "<URL_base_restore>" backups/<archivo>.dump`; luego comparar conteos
   (`SELECT count(*) FROM usuarios, recorridos, lecturas_sensor, incidentes`). Adjuntar captura como evidencia.
4. La base gratuita de Render no tiene respaldos propios y puede expirar: conservar copias fuera de Render.
