# US-29 — Informe final del proyecto DriveGuard AI

**Equipo Scrum:** Geraldine García Torrado (Product Owner), Sandrid Nogoa Rincón (Scrum Master), Euder Julián Pacheco (desarrollo)
**Institución:** Universidad Francisco de Paula Santander Ocaña — Ingeniería de Software
**Corte:** 26 de noviembre de 2026

## 1. Resumen

DriveGuard AI captura en tiempo real la velocidad, el GPS, las frenadas, la proximidad y las imágenes de los
vehículos de una flota; calcula un nivel de seguridad por recorrido con inteligencia artificial; alerta al
conductor, al supervisor y al gerente; y ofrece un dashboard web con historial, mapa, ranking de riesgo,
comparativos y reportes automáticos. Funciona con varias flotas, se integra con otros sistemas por API y
se respalda cada semana con prueba de restauración.

**Arquitectura:** simulador de sensores (Node) → backend Express + Socket.io (Render) → PostgreSQL + PostGIS →
IA (Gemini, con modelo local v2 de respaldo) → dashboard React (Vite). Monitoreo con Winston y Sentry.

## 2. Entregado por sprint

| Sprint | Historias | Resultado |
|---|---|---|
| 1 | US-01 a US-05 | Captura de velocidad, GPS, frenadas, proximidad e imágenes |
| 2 | US-06 a US-10 | PostgreSQL + PostGIS, registro de incidentes, IA de patrones, nivel de seguridad, anomalías |
| 3 | US-11 a US-15 | Alertas en tiempo real al conductor y supervisor, historial, mapa, resumen por conductor |
| 4 | US-16 a US-20 | Comparativo, reportes periódicos, login JWT, roles y permisos, exportación PDF/Excel |
| 5 | US-21 a US-25 | Notificaciones críticas al gerente, umbrales configurables, auditoría, pruebas E2E, despliegue en producción |
| 6 | US-26 a US-29, US-39 | Monitoreo de errores, usabilidad, seguridad y respaldos, rol conductor con datos aislados |
| 7 | US-30 a US-33 | Ranking de riesgo, reportes automáticos por correo, modelo reentrenado, pruebas de regresión |
| 8 | — | Se replanificó: US-34 pasó al Sprint 9 y US-35 a US-37 al Sprint 10 |
| 9 | US-34, US-38 | Varias flotas sin mezclar alertas, clasificación de riesgo con IA vía API (Gemini) |
| 10 | US-35 a US-37 | API para sistemas externos con webhooks, capacitación y entrega, resultados y plan de soporte |
| 10 (ampliación) | US-02/03 y US-05 con el celular, US-40 a US-43 y pendientes de US-19, US-22, US-26 a US-29 | Como sobró tiempo en el Sprint 10, se agregaron tareas: GPS y acelerómetro del celular en «Mi viaje», foto automática de la cámara en cada frenada (US-05), «Mis viajes», Asistente IA, recuperación de contraseña, rama del equipo como predeterminada, respaldos con prueba de restauración, reparación de la gestión de usuarios y correcciones finales (H26) |

## 3. Resultados medidos

Ver el detalle y las fuentes en `US-37-resultados-finales.md`. Lo principal:

- **130 pruebas automáticas** pasan (28/11/2026).
- Modelo v2: **F1 0,776** (antes 0,456) y **82,5 % menos falsas alarmas**, con recall 0,88 (datos sintéticos).
- Consultas por recorrido **10–20 veces más rápidas** tras los índices (H27, base local).
- **Pendientes de medir en producción:** disponibilidad mensual, tiempos p95 en Render, prueba de carga multi-flota e incidentes reales detectados.

## 4. Cambios respecto al plan

| Cambio | Motivo | Cómo se registró |
|---|---|---|
| US-38 (IA con Gemini) no estaba en el backlog | Se decidió reemplazar la fórmula fija por una IA real expuesta como API | Agregada como historia completada del Sprint 9 |
| Gemini en lugar de un servicio FastAPI propio | El plan gratuito de Render no alcanza para dos servicios activos todo el mes | `docs/US-38-ia-gemini.md`; el modelo scikit-learn queda como respaldo |
| Rol conductor y registro público (US-39) | Los conductores necesitaban ver su propio desempeño | Agregada como historia completada del Sprint 6 |
| Sprint 8 replanificado | La carga de US-34 y la IA no cabían en un solo sprint | Sprint 9 y Sprint 10 |
| US-40 (rama del equipo como predeterminada) | El equipo trabaja solo en `feature/HU01-preparacion-entorno` y GitHub no ejecutaba los respaldos programados mientras la predeterminada fuera `main`. Se decidió no migrar a main/develop y ajustar la Definición de Hecho n.º 1 | Ampliación del Sprint 10 |
| US-41 Asistente IA, US-42 Mis viajes y US-43 Recuperación de contraseña | Pedidos durante las pruebas con el celular: preguntarle a la IA sobre la flota, que el conductor revise sus viajes y recuperar la cuenta sin ayuda | Agregadas como historias completadas de la ampliación del Sprint 10 |
| US-44 Edición y eliminación de viajes con auditoría y US-45 Umbrales sin alterar el histórico | Pedidos el 03/12/2026: corregir o retirar viajes dejando rastro de quién, cuándo y por qué, y garantizar que cambiar un umbral no modifique lo ya registrado | Agregadas como historias completadas de la ampliación del Sprint 10 (evidencias en `docs/evidencias/US-44-…` y `US-45-…`) |
| Ajustes del 03/12/2026 tras las pruebas con el celular | Foto con las dos cámaras (conductor y vía); en «Mis viajes», buscar por fecha y ocultar viajes sin borrarlos; colores por tipo y gravedad en los mapas; puntos de los eventos en el mapa en vivo aunque se pierda el aviso; campana visible en el celular; fotos con su viaje, fecha y hora | Tareas nuevas de US-05, US-42 y US-27 en la ampliación del Sprint 10 (9 h) |
| Ampliación del Sprint 10 en lugar de un sprint nuevo | Las historias del Sprint 10 se terminaron antes de tiempo y el equipo, con la Product Owner, agregó al mismo sprint los pendientes del Sprint 6 y las correcciones encontradas en la revisión | Documento «Ampliación del Sprint 10» |

## 5. Lecciones aprendidas

> Propuestas a partir del historial del repositorio. El equipo debe validarlas, completarlas o cambiarlas en la retrospectiva (`US-29-retrospectiva.md`).

1. **Definir desde el inicio la rama de trabajo y configurarla en las herramientas.** La Definición de Hecho hablaba de develop/main, pero el equipo trabajó en una rama feature; GitHub no ejecutaba los respaldos programados hasta hacerla la rama predeterminada.
2. **Un nombre único para cada rol desde el inicio.** `admin` vs `administrador` dejó funciones de administración inutilizables hasta H26.
3. **Validar en el backend, no solo en la pantalla.** Los rangos de umbrales solo se validaban en el frontend.
4. **Revisar el impacto de un cambio de seguridad en otras pantallas.** Cerrar el registro público (US-39) dejó al administrador sin forma de crear gerentes y supervisores hasta la ampliación del Sprint 10.
5. **Los planes gratuitos tienen límites que afectan la arquitectura.** La base que vence a los 30 días y el servicio que se duerme llevaron al plan de contingencia y a elegir Gemini.
6. **Registrar en el backlog los cambios no planificados el mismo sprint en que se hacen**, para que el avance medido coincida con el código.

## 6. Mejoras futuras

- Configurar el correo (SMTP) en producción para que la recuperación de contraseña y los reportes lleguen por correo.
- Que un usuario desactivado pierda el acceso de inmediato (hoy su sesión abierta dura hasta 8 horas).
- Pantalla para administrar los sistemas externos (US-35); hoy se administran por API.
- Plan pago de Render con autoescalado y Redis para Socket.io con varias instancias (US-34).
- Reentrenar y evaluar el modelo con datos reales de producción.
- Aplicación móvil para el conductor con alertas push.

## 7. Conclusión

____ (la redacta el equipo después de la retrospectiva y la revisión final con el cliente).
