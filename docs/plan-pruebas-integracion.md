# Plan de pruebas de integración de extremo a extremo (H24, actualizado en US-33)

- **Responsable:** Sandrid
- **Entorno:** backend local (puerto 4000) y backend desplegado en Render
- **Alcance:** flujo completo de DriveGuard AI, desde la detección hasta los reportes.

## 1. Objetivo

Verificar que los módulos funcionan bien en conjunto: que un evento detectado llegue a la base de datos, genere una alerta, se vea en el dashboard y aparezca en los reportes exportados.

## 2. Flujo a probar

Detección (simulador) -> Backend (/lecturas, /incidentes, /gps) -> Base de datos -> Alertas (Socket.io) -> Dashboard -> Reportes (comparación, PDF, Excel)

## 3. Casos de prueba

| ID | Etapa | Precondición | Pasos | Resultado esperado | Resultado obtenido | Estado |
|---|---|---|---|---|---|---|
| IT-01 | Autenticación | Usuario activo | POST /login con correo y contrasena válidos | 200 y token JWT | | Pendiente |
| IT-02 | Autenticación | Ninguna | POST /login con contraseña incorrecta | 401 | | Pendiente |
| IT-03 | Detección | Backend activo | Enviar una lectura al endpoint /lecturas | 200/201 y registro guardado | | Pendiente |
| IT-04 | Detección | Backend activo | Enviar un incidente a /incidentes | 200/201 y registro guardado | | Pendiente |
| IT-05 | Detección | Backend activo | Enviar posición a /gps | 200/201 y posición guardada | | Pendiente |
| IT-06 | Alertas | Dashboard abierto | Generar un incidente de riesgo | La alerta llega al dashboard en tiempo real (Socket.io) | | Pendiente |
| IT-07 | Dashboard | Datos cargados | Abrir el dashboard con sesión válida | Se muestran conductores, alertas y gráficas con los datos reales | | Pendiente |
| IT-08 | Dashboard | Ninguna | Abrir el dashboard sin sesión | Redirige al login / 401 | | Pendiente |
| IT-09 | Reportes | Admin con token | GET /comparacion/nivel-seguridad?por=conductor | 200 con lista ordenada | | Pendiente |
| IT-10 | Reportes | Admin con token | GET /reportes/exportar?formato=pdf | 200 y PDF con los datos del incidente | | Pendiente |
| IT-11 | Reportes | Admin con token | GET /reportes/exportar?formato=excel | 200 y Excel con los mismos datos que el PDF | | Pendiente |
| IT-12 | Reportes | Supervisor con token | GET /reportes/exportar | 403 | | Pendiente |
| IT-13 | Extremo a extremo | Todo activo | Incidente -> alerta -> dashboard -> exportar | El incidente aparece en cada etapa con los mismos datos | | Pendiente |

## 4. Criterios de aceptación

- Todos los casos IT-01 a IT-29 en estado OK, o con el defecto registrado.
- Ningún caso crítico (autenticación, alertas, reportes) en falla.

## 5. Datos de prueba

Se usan usuarios y registros de prueba que se borran al terminar, porque la base de datos es compartida por el equipo. No se ejecuta /reportes/generar-ahora sin acuerdo del equipo.

## 6. Referencias

Resultados de las pruebas de acceso por rol y de exportación: ver `docs/evidencias/`.

## 7. Casos nuevos — Sprint 7 y Sprint 9 (US-33)

Automatizadas en `backend/tests/` (se corren con `npm test`): `ranking.test.js`, `reportesAutomaticos.test.js`, `iaRiesgo.test.js`, `flotas.test.js` y `server.test.js`.

| ID | Historia | Precondición | Pasos | Resultado esperado | Resultado obtenido | Estado |
|---|---|---|---|---|---|---|
| IT-14 | US-30 | Gerente con token | GET /ranking/conductores?periodo=semana | 200, ranking ordenado de mayor a menor riesgo, serie de 8 semanas y tendencia | | Pendiente |
| IT-15 | US-30 | Supervisor con token | GET /ranking/conductores | 403 | | Pendiente |
| IT-16 | US-30 | Gerente en el dashboard | Abrir la pestaña Ranking y cambiar a "Por mes" | Tabla, gráfico por conductor y tendencia | | Pendiente |
| IT-17 | US-31 | Gerente con token | GET /reportes/flota?formato=pdf y ?formato=excel | Archivos con resumen, incidentes por tipo y top 5 de riesgo | | Pendiente |
| IT-18 | US-31 | Gerente marcó "Recibir por correo" y SMTP configurado | Admin pulsa "Enviar ahora" | Correo con PDF y Excel; fila "Enviado" en Últimos envíos y en auditoría | | Pendiente |
| IT-19 | US-31 | Sin SMTP | Admin pulsa "Enviar ahora" | Estado "Correo no configurado" registrado, sin error 500 | | Pendiente |
| IT-20 | US-32 | Python con scikit-learn | python ia/entrenar_modelo.py | Tabla comparativa v1 vs v2 y modelo_v2.json actualizado | | Pendiente |
| IT-21 | US-38 | GEMINI_API_KEY en Render | GET /recorridos/:id/nivel-seguridad | `ia.fuente = gemini`, `confianza` entre 0 y 1, `explicacion` | | Pendiente |
| IT-22 | US-38 | GEMINI_API_KEY inválida | Mismo GET | `ia.fuente = modelo_local`, `ia.respaldo = true`, sin error | | Pendiente |
| IT-23 | US-32/38 | IA_PROVEEDOR=formula | Mismo GET | `ia.fuente = formula` y el mismo número que antes (vuelta atrás) | | Pendiente |
| IT-24 | US-38 | Supervisor en el dashboard | Abrir Inicio | Panel "Clasificación de riesgo por IA" con nivel, riesgo y barra de confianza | | Pendiente |
| IT-25 | US-34 | Dos flotas con un supervisor cada una | Frenada brusca en un conductor de la flota 1 | Solo el supervisor de la flota 1 (y el admin) recibe la alerta | | Pendiente |
| IT-26 | US-34 | Socket sin token | emit registrar_supervisor sin token | `registro_rechazado`, no recibe alertas | | Pendiente |
| IT-27 | US-34 | Flotas de prueba sembradas | node scripts/prueba-carga-flotas.js | 0 alertas mezcladas, < 1 % de errores, p95 anotado | | Pendiente |
| IT-28 | US-33 | Token de admin | node scripts/medir-endpoints.js | p95 < 1500 ms en todos los endpoints con 200 | | Pendiente |
| IT-29 | Regresión | Todo activo | IT-01 a IT-13 de nuevo | Siguen en OK; alertas y auditoría funcionan | | Pendiente |
