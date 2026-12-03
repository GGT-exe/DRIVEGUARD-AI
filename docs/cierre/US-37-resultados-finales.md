# US-37 — Resultados finales del proyecto

Corte: **26 de noviembre de 2026**. Cada número indica su fuente y fecha. Lo que todavía no se ha
medido en producción aparece como **pendiente**, con el comando exacto para medirlo: no se rellena con estimaciones.

## 1. Alcance entregado

| Indicador | Valor | Fuente |
|---|---|---|
| Historias de usuario en el backlog | 43 (37 planificadas + US-38 a US-43) | Product Backlog actualizado (`docs/backlog/`) |
| Puntos de historia | 173 | ídem |
| Épicas | 8 | ídem |
| Sprints | 10 (el Sprint 8 se replanificó en los Sprints 9 y 10; el Sprint 10 tuvo una ampliación con los pendientes) | Sprint backlogs en Drive |

## 2. Calidad del software

| Indicador | Valor | Fecha | Fuente |
|---|---|---|---|
| Pruebas automáticas del backend | **130 de 130 pasan** | 28/11/2026 | `cd backend; npm test` |
| Pruebas de integración de extremo a extremo | 12 de 13 OK, 1 limitada (el dashboard no enviaba el token; corregido en H26 #2) | 25/10/2026 | `docs/evidencias/H24-resultados.md` |
| Hallazgos de la revisión de errores (H26) | 12 encontrados; 11 corregidos; 1 abierto que no es de código: las limitaciones del plan gratuito de Render, mitigadas con el plan H28 | 26/11/2026 | `docs/H26-errores-priorizados.md` |
| Build y lint del frontend | Correctos, sin errores | 26/11/2026 | `cd frontend; npm run build; npx eslint src` |

## 3. Precisión del modelo de riesgo (US-32)

Datos **sintéticos del simulador** (4 000 recorridos, 1 000 de prueba separados antes de entrenar), 26/11/2026,
`ia/resultados/US-32-comparacion-modelos.md`.

| Modelo | Precisión | Recall | F1 | Falsas alarmas | Sin detectar |
|---|---|---|---|---|---|
| v1 — fórmula fija | 0,300 | 0,949 | 0,456 | 481 | 11 |
| **v2 — regresión logística (publicado)** | **0,695** | **0,880** | **0,776** | **84** | 26 |

- Las falsas alarmas bajan **82,5 %** (481 → 84) y el F1 sube de 0,456 a 0,776.
- Costo: 15 recorridos riesgosos más quedan sin detectar (11 → 26). El recall de 0,88 cumple el criterio de US-08 (≥ 80 % de los patrones de riesgo).
- La clasificación en producción la hace Gemini (US-38) y v2 queda como respaldo. **Pendiente:** medir la precisión de Gemini y de v2 con datos reales: exportar con `backend/sql/07_exportar_dataset.sql` y correr `python ia/entrenar_modelo.py --csv datos_recorridos.csv`.

## 4. Tiempos de respuesta

| Indicador | Valor | Fuente |
|---|---|---|
| Consultas por recorrido (500 000 lecturas, base local) | de 25–32 ms a 1,3–3,7 ms (≈ 10–20 veces más rápido) tras los índices de H27 | `docs/H27-optimizacion-consultas.md` |
| Criterio de las consultas históricas | < 2 s | Backlog US-06, US-13, US-24 |
| p50 / p95 de los endpoints en Render (02/12/2026, 12 endpoints) | p50 entre 164 y 307 ms; **p95 máximo 617 ms** (`/ia/recorridos-recientes`). Cumple el criterio p95 < 1500 ms | `docs/evidencias/US-33-tiempos-endpoints.md` |
| **Pendiente:** prueba de carga con varias flotas (US-34) | — | `npm run sembrar:flotas` y luego `npm run carga:flotas`, como se explica en `docs/US-34-capacidad-y-escalabilidad.md` |

## 5. Disponibilidad

| Indicador | Valor |
|---|---|
| **Pendiente:** disponibilidad mensual del backend | Render → driveguard-backend → *Metrics* / *Events*, o un monitor externo gratuito (por ejemplo UptimeRobot cada 5 min sobre `GET /`). Anotar: % del mes, caídas y su causa. |
| Restricción conocida | Plan gratuito: el servicio se duerme tras 15 min sin uso (arranque ≈ 1 min) y la base vence a los 30 días (ya ocurrió una vez; se recuperó con H28). |

## 6. Incidentes detectados por el sistema

Medido el 02/12/2026 con `GET /incidentes/historial` (administrador): **11 incidentes** del 27/11 al 01/12/2026 —9 frenadas bruscas y 2 aceleraciones repentinas; 4 de riesgo alto, 1 medio y 6 bajo—, todos de las pruebas reales con el celular. Detalle en `docs/evidencias/US-33-tiempos-endpoints.md`.

Para el detalle completo (notificaciones y clasificaciones de la IA), consulta de solo lectura sobre la base de producción:

```sql
SELECT tipo, nivel_riesgo, count(*) FROM incidentes GROUP BY 1, 2 ORDER BY 3 DESC;
SELECT tipo, severidad, count(*) FROM notificaciones GROUP BY 1, 2 ORDER BY 3 DESC;
SELECT fuente, count(*), round(avg(confianza)::numeric, 2) AS confianza_media, round(avg(latencia_ms)) AS ms
  FROM clasificaciones_ia GROUP BY 1;
```

## 7. Registro de mediciones (lo completa el equipo)

| Indicador | Valor medido | Fecha | Quién |
|---|---|---|---|
| Disponibilidad del último mes | | | |
| p95 de `/incidentes/historial` en Render | 409 ms (p50 206 ms) | 02/12/2026 | Medición automática con usuario administrador |
| Prueba de carga (lecturas/s, errores, p95) | | | |
| Incidentes detectados (total) | 11 (9 frenadas, 2 aceleraciones) | 02/12/2026 | Consulta `GET /incidentes/historial` |
| Precisión con datos reales | | | |
