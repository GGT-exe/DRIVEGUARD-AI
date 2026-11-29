# US-38 — Clasificación de riesgo con IA (Gemini)

## Qué cambió

Antes el nivel de seguridad de un recorrido salía de una fórmula fija (`100 - 5·excesos - 10·frenadas`).
Ahora lo clasifica un **modelo de IA expuesto como API**: **Google Gemini** (API `generateContent` con salida JSON estructurada).
Para cada recorrido devuelve:

| Campo | Significado |
|---|---|
| `riesgoso` | si la conducción fue riesgosa |
| `nivel_riesgo` | bajo · medio · alto |
| `nivel_seguridad` | 0–100 (reemplaza al número de la fórmula) |
| `confianza` | 0–1, qué tan segura está la IA |
| `explicacion` | una o dos frases para el supervisor |

`GET /recorridos/:id/nivel-seguridad` ahora responde con esos datos (y deja `nivel_formula` para comparar).
`GET /ia/recorridos-recientes` alimenta el panel *Clasificación de riesgo por IA* del Inicio del dashboard.

## Arquitectura y respaldo

```
Backend Node ──► Gemini API (independiente, de Google)
      │ si falla, tarda > 8 s o se pasa del cupo por minuto
      └──► Modelo local v2 (US-32, regresión logística en JSON, sin Python)
               │ si no existe el archivo
               └──► Fórmula fija v1
```

Se usa la API de Gemini en lugar de un servicio FastAPI propio porque el plan gratis de Render no
alcanza para dos servicios despiertos todo el mes y Gemini ya es una API independiente. El modelo
scikit-learn sí existe (US-32): se entrena en `ia/` y el backend lo usa como respaldo.

- **Caché**: un recorrido no se vuelve a enviar a Gemini mientras no lleguen lecturas o incidentes nuevos (10 min).
- **Cupo**: máximo `GEMINI_MAX_POR_MINUTO` (10) llamadas por minuto; el resto usa el modelo local.
- **Registro**: cada clasificación queda en la tabla `clasificaciones_ia` (fuente, confianza, latencia).
- **Seguridad**: la clave va en la cabecera `x-goog-api-key`, nunca en la URL ni en el código.

## Configuración (Render → driveguard-backend → Environment)

| Variable | Valor |
|---|---|
| `GEMINI_API_KEY` | clave de https://aistudio.google.com/apikey |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` (o el modelo que se prefiera) |
| `GEMINI_TIMEOUT_MS` | `30000` (espera máxima por respuesta, en ms) |
| `GEMINI_THINKING` | `low` por defecto · `minimal` · `medium` · `high` · `off` |
| `IA_PROVEEDOR` | `auto` · `gemini` · `modelo` · `formula` |

**Por qué `gemini-3.5-flash-lite` (prueba en producción del 28/11/2026):** `gemini-flash-latest` no respondía en 60 s; `gemini-2.5-flash` ya no está disponible para claves nuevas (404); `gemini-3.8-flash` respondía, pero con el razonamiento por defecto tardaba más de 30 s y luego se le acabó el cupo gratuito (429). Con `gemini-3.5-flash-lite` y razonamiento bajo, el Asistente respondió en 2,3 s. Si un modelo devuelve 429, se cambia `GEMINI_MODEL` por otro «lite» sin tocar el código.

**Volver al modelo anterior sin tocar código:** `IA_PROVEEDOR=formula`.
`GET /ia/estado` (administrador) muestra qué proveedor está activo.

## Pruebas

`backend/tests/iaRiesgo.test.js`: respuesta de Gemini, clave en cabecera, fallo → respaldo, límite por minuto, caché y vuelta a la fórmula.
