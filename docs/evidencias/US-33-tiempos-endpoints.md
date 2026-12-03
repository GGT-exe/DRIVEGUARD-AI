# US-33 / US-37 — Tiempos de respuesta de los endpoints en producción

- **Fecha:** 2026-12-02T21:40:33Z (2 de diciembre de 2026, 4:40 p. m. hora de Colombia)
- **Servidor:** https://driveguard-backend-4uk5.onrender.com (Render, plan gratuito, ya despierto)
- **Cómo se midió:** 10 consultas seguidas a cada endpoint con un usuario administrador, desde el navegador
  del equipo (los tiempos incluyen la red entre Colombia y Render). Mismo método que `backend/scripts/medir-endpoints.js`.
- **IA activa:** Gemini, modelo `gemini-3.5-flash-lite`

| Historia | Endpoint | HTTP | p50 (ms) | p95 (ms) | Máx. (ms) |
|---|---|---|---|---|---|
| US-30 | `/ranking/conductores?periodo=semana` | 200 | 204 | 409 | 409 |
| US-30 | `/ranking/conductores?periodo=mes` | 200 | 204 | 392 | 392 |
| US-31 | `/reportes/flota?formato=json` | 200 | 206 | 438 | 438 |
| US-31 | `/reportes/envios` | 200 | 164 | 362 | 362 |
| US-38 | `/ia/recorridos-recientes?limite=6` | 200 | 303 | 617 | 617 |
| US-38 | `/ia/estado` | 200 | 205 | 446 | 446 |
| US-34 | `/flotas` | 200 | 206 | 409 | 409 |
| anterior | `/comparacion/nivel-seguridad?por=conductor` | 200 | 307 | 511 | 511 |
| anterior | `/incidentes/historial` | 200 | 206 | 409 | 409 |
| anterior | `/notificaciones?limite=50` | 200 | 204 | 313 | 313 |
| US-41 | `/ia/resumen-flota` | 200 | 207 | 614 | 614 |
| US-05 | `/incidentes/fotos?limite=24` | 200 | 206 | 440 | 440 |

**Resultado:** cumple. Criterio de aceptación: p95 < 1500 ms en Render (plan gratis) para todos los endpoints con
HTTP 200; el mayor p95 fue 617 ms (`/ia/recorridos-recientes`). La primera consulta después de que el servicio se
duerme (15 min sin uso) tarda cerca de 1 minuto: no se incluye porque es el arranque del plan gratuito, no la consulta.

## Incidentes registrados en producción (mismo día)

Consulta de solo lectura con `GET /incidentes/historial` (administrador, todas las flotas):

| Indicador | Valor |
|---|---|
| Total de incidentes | 11 (del 27/11/2026 al 01/12/2026) |
| Por tipo | 9 frenadas bruscas, 2 aceleraciones repentinas |
| Por nivel de riesgo | 4 alto, 1 medio, 6 bajo |

Son los eventos de las pruebas reales con el celular («Mi viaje»).
