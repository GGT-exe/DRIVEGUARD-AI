# US-31 — Reportes automáticos

## Diseño del reporte

Un solo reporte de la flota, en **PDF** y **Excel**, con tres partes:

1. **Resumen de la flota**: periodo, recorridos, conductores activos, nivel de seguridad promedio e incidentes (alto, medio, bajo).
2. **Incidentes por tipo**: total y nivel de riesgo de cada tipo (frenada brusca, cámara, exceso de velocidad…).
3. **Conductores con más riesgo**: los 5 primeros del ranking de US-30, con su puntaje, categoría y tendencia.

El Excel trae una hoja por parte. El periodo por defecto son los últimos 7 días.

## Cómo funciona

| Qué | Cómo |
|---|---|
| Se crea solo | Cron en el backend, **lunes 7:00 a. m. (hora de Colombia)**. Se cambia con `REPORTE_AUTOMATICO_CRON` (`off` lo apaga). |
| A quién llega | Gerentes y administradores **activos** que marcaron *Recibir este reporte por correo* en la pestaña Reportes. |
| Registro de cada envío | Tabla `envios_reporte` (fecha, origen, estado, destinatarios) y acción `envio_reporte` en la auditoría. Visible en *Reportes → Últimos envíos*. |
| Sin correo configurado | Se registra `smtp_no_configurado`; el reporte se puede descargar igual. |
| Descarga manual | `GET /reportes/flota?formato=pdf|excel|json` |
| Envío inmediato | `POST /reportes/enviar-ahora` (solo administrador) |

## Configurar el correo en Render

`SMTP_HOST`, `SMTP_PORT` (587), `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`. Con Gmail: `smtp.gmail.com` y una *contraseña de aplicación* (no la contraseña normal).

## Pruebas

`backend/tests/reportesAutomaticos.test.js`: destinatarios, envío con PDF y Excel adjuntos, sin SMTP, sin destinatarios y fallo del correo.
