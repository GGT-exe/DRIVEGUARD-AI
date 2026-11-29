# US-35 — Integración con sistemas externos mediante API

Otros sistemas de la empresa cliente (ERP, sistema de despachos, aseguradora) pueden **consultar los
incidentes y los niveles de riesgo** de su flota y **recibir un aviso (webhook)** cuando ocurre un
evento crítico. Cada sistema externo tiene su propia clave, ve solo su flota y tiene un límite de uso.

Código: `backend/src/integracionExterna.js` · Pruebas: `backend/tests/integracionExterna.test.js` (9 escenarios) ·
Cliente de ejemplo: `backend/scripts/cliente-externo-ejemplo.js`.

## 1. Datos que se exponen

| Dato | Ruta | Qué devuelve |
|---|---|---|
| Incidentes | `GET /api/externa/v1/incidentes` | id, tipo, nivel de riesgo, fecha, recorrido y conductor |
| Niveles de riesgo | `GET /api/externa/v1/niveles-riesgo` | por conductor: nivel de seguridad promedio de los últimos 10 recorridos (IA de US-38 o fórmula) y nivel de riesgo |
| Evento crítico (webhook) | `POST` a la URL del cliente | tipo, severidad, mensaje, conductor, recorrido, flota y fecha |

No se exponen contraseñas, correos, imágenes ni datos de otras flotas.

**Nivel de riesgo:** bajo (nivel ≥ 80) · medio (50–79) · alto (< 50) · `sin_datos` si el conductor aún no tiene recorridos con lecturas.

## 2. Alta de un sistema externo (administrador)

```http
POST /integraciones/clientes
Authorization: Bearer <token de administrador>
Content-Type: application/json

{ "nombre": "ERP Transportes Norte", "flota_id": "<uuid>", "limite_por_minuto": 60,
  "webhook_url": "https://erp.empresa.com/driveguard/webhook" }
```

Respuesta `201`: incluye `clave` (empieza por `dg_`) y `webhook_secreto`. **Se muestran una sola vez**:
en la base solo queda el hash SHA-256 de la clave. Entrégalas al otro equipo por un canal seguro.

| Ruta (administrador) | Uso |
|---|---|
| `GET /integraciones/clientes` | lista sin claves ni secretos (muestra el prefijo de la clave y el último uso) |
| `POST /integraciones/clientes/:id/rotar-clave` | genera una clave nueva; la anterior deja de servir de inmediato |
| `PUT /integraciones/clientes/:id/desactivar` | bloquea consultas y webhooks del cliente |
| `GET /integraciones/webhooks` | últimos envíos: estado, intentos y código HTTP |

Cada alta, rotación y desactivación queda en la auditoría (Historia 23).

## 3. Consulta desde el sistema externo

```bash
curl -H "x-api-key: dg_..." "https://driveguard-backend-4uk5.onrender.com/api/externa/v1/incidentes?desde=2026-11-01&hasta=2026-11-30&limite=100"
```

Parámetros de `/incidentes`: `desde` y `hasta` (AAAA-MM-DD, el día "hasta" se incluye completo) y `limite` (1–500, por defecto 100).

| Código | Cuándo |
|---|---|
| 200 | consulta correcta |
| 400 | fecha con formato inválido |
| 401 | falta la cabecera `x-api-key`, la clave no existe, fue rotada o el cliente está desactivado |
| 429 | se superó el límite por minuto; la cabecera `Retry-After` dice cuántos segundos esperar |

Todas las respuestas traen `X-RateLimit-Limit` y `X-RateLimit-Remaining`.

## 4. Webhooks de eventos críticos

Cuando la Historia 21 detecta un **nivel de seguridad bajo** o **incidentes repetidos**, el backend hace
`POST` a la `webhook_url` de cada cliente **activo** de la flota del conductor:

```json
{ "evento": "evento_critico", "version": "v1", "id": "<notificación>", "tipo": "nivel_seguridad_bajo",
  "severidad": "grave", "mensaje": "Nivel de seguridad bajo: 20/100 …", "conductor_id": "…",
  "recorrido_id": "…", "flota_id": "…", "fecha": "2026-11-26T15:00:00.000Z" }
```

- Cabecera `X-DriveGuard-Firma: sha256=<HMAC-SHA256 del cuerpo con el webhook_secreto>`. El receptor debe
  calcularla y compararla antes de confiar en el aviso (ver `firmaValida` en el cliente de ejemplo).
- Espera hasta 5 s por respuesta. Si falla o responde 5xx/429, reintenta hasta **3 veces** (0,5 s y 1 s de espera).
  Un 4xx distinto de 429 no se reintenta.
- Cada envío queda en la tabla `webhook_envios` como `entregado` o `fallido`.
- En producción la URL debe ser `https`.

## 5. Prueba con el cliente de ejemplo

```powershell
cd backend
$env:API_URL="https://driveguard-backend-4uk5.onrender.com"; $env:CLAVE_API="dg_..."; node scripts/cliente-externo-ejemplo.js
```

Muestra los últimos incidentes y el nivel de riesgo de cada conductor. Con `WEBHOOK_SECRETO` y `PUERTO_WEBHOOK`
también levanta un receptor que verifica la firma de los avisos.

## 6. Versionado

Las rutas llevan `/v1`. Un cambio que rompa el formato se publicará como `/v2` y `/v1` se mantendrá
mientras haya clientes usándolo (respuesta al riesgo del backlog: «cambios de la API rompen sistemas externos»).
