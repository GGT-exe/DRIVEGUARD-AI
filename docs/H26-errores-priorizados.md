# H26 – Errores y hallazgos priorizados

Encontrados al revisar el código y probarlo de punta a punta. Estado: ✅ corregido en este cambio · ⚠️ abierto.

| # | Prioridad | Hallazgo | Impacto | Estado |
|---|---|---|---|---|
| 1 | Crítica | Roles inconsistentes: el código comparaba `admin` y `administrador`; un admin real recibía 403 al guardar umbrales o exportar. | Funciones de admin inutilizables | ✅ `normalizarRol` + `verificarRol` (prueba de regresión incluida) |
| 2 | Crítica | El frontend no tenía login: todas las peticiones protegidas devolvían 401. | Dashboard sin datos | ✅ `Login.jsx`, `api.js` (token en cada petición, vuelta al login al vencer) |
| 3 | Alta | `import './Camara'` con archivo `camara.jsx`: funciona en Windows, **rompe el build en Linux/Render**. | Despliegue del frontend falla | ✅ Import corregido |
| 4 | Alta | La pantalla de umbrales (H22) esperaba un objeto y un único PUT; el backend devuelve lista y usa `PUT /configuracion/:clave`. Mostraba valores por defecto y no guardaba. | Configuración inoperante | ✅ Adaptada y probada en navegador |
| 5 | Alta | `POST /registro` público: cualquiera puede crearse un usuario (incluido rol privilegiado si el cuerpo lo permite). | Seguridad | ✅ El registro público crea siempre rol `conductor` (US-39); los administradores se crean con `scripts/crear-administrador.js` |
| 6 | Alta | Endpoints sin autenticación: `/incidentes`, `/lecturas`, `/gps`, `/test-alerta/:id`. | Datos falsos / abuso | ✅ Token o clave del simulador (`x-api-key`, US-28); `/prueba-simple` eliminado y `/test-alerta` bloqueado en producción y solo para administrador |
| 7 | Media | CORS abierto (`*`). | Cualquier sitio puede llamar la API | ✅ `CORS_ORIGIN` limita los dominios permitidos (configurar en Render) |
| 8 | Media | Umbrales de velocidad/frenada fijos en código dentro de `/lecturas`. | No respetan la pantalla H22 | ✅ `src/umbralesLectura.js`: se leen de `configuraciones_umbral` (caché 60 s, se vacía al guardar). El backend además valida el rango de cada umbral (US-22) |
| 9 | Media | Consultas por `recorrido_id` sin índice (barrido completo). | Lentitud con muchos datos | ✅ Ver H27 |
| 10 | Media | Mensajes de error 500 podían exponer detalles internos. | Fuga de información | ✅ `responderError` (`src/manejarError.js`) en las 37 rutas: mensaje genérico en producción, detalle en el log y en Sentry |
| 11 | Baja | Error de lint existente en `ComparacionSeguridad.jsx` (`set-state-in-effect`). | Solo calidad de código | ✅ `npx eslint src` sin errores (26/11/2026) |
| 12 | Baja | Render gratuito: la base expira a ~30 días y el servicio se duerme. | Caídas | ⚠️ Ver plan H28 |

## Observabilidad
Winston (logs) y Sentry (errores) quedaron configurados por Julián; en producción definir `NODE_ENV=production` y `SENTRY_DSN`. Los fallos de correo y de notificaciones se registran sin interrumpir la petición.

## Cómo se verificó
52 pruebas automáticas (`npm test`) + 13 pasos en navegador real en la primera revisión. Los puntos 5–8 y 10 se corrigieron después (US-28, US-39 y ampliación del Sprint 10); hoy `npm test` corre 100 pruebas, entre ellas las de acceso sin credenciales (US-28), rangos de umbrales y errores 500 (`tests/umbrales.test.js`) y gestión de usuarios (`tests/usuarios.test.js`). Las pruebas usan base simulada.
