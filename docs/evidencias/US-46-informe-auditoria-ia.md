# US-46 — Informe de auditoría con las plantillas de DriveGuard-AI, redactado por la IA

Ampliación del Sprint 10, pedida el 03/12/2026. En **Auditoría → Informe de auditoría**, el administrador elige el
periodo y pulsa **Generar informe de auditoría**. El sistema llena las plantillas del equipo y entrega dos archivos:
- el Word `Informe_Auditoria_AUD-AAAA-###.docx`;
- el Excel `Auditoria_AUD-AAAA-###.xlsx`.

Los datos son los reales del periodo: cambios a viajes (US-44), cambios de umbral e intentos denegados (US-45),
inicios de sesión fallidos e incidentes con y sin umbral registrado.

## Cómo funciona
| Paso | Quién lo hace | Detalle |
|---|---|---|
| 1. Datos del periodo | El sistema (`backend/src/informeAuditoria.js`, `recopilarDatos`) | Registros de auditoría del periodo, en hora de Colombia, e incidentes con o sin `umbral_aplicado`. Para cada viaje eliminado, comprueba si sigue en la base o si tiene un borrado definitivo registrado |
| 2. Controles y hallazgos | Reglas fijas, sin IA (`evaluar`) | Ocho controles (CTL-001 a CTL-008) con resultado Cumple / Cumple parcialmente / No cumple / No aplica. Los hallazgos, sus severidades, la matriz de riesgos (probabilidad × impacto), el plan de acción y la opinión salen de los datos |
| 3. Redacción | Gemini (`redactar`) | Solo escribe la conclusión, la justificación de la opinión, la causa, el efecto, la recomendación y la acción de cada hallazgo, y hasta 3 conclusiones y 3 recomendaciones. Recibe únicamente el resumen, los controles y los hallazgos, con los correos enmascarados. No puede cambiar resultados, severidades ni la opinión, y se descarta todo lo que devuelva para hallazgos que no existen. Si Gemini no responde, se usa una redacción fija con los mismos datos y el informe lo indica |
| 4. Plantillas | El sistema (`backend/src/plantillasAuditoria.js`) | Word: se borran la guía de uso y las notas «Instrucción para la IA»; se duplican las filas de cada tabla y el bloque 6.n por hallazgo; no queda ningún `{{marcador}}` (se comprueba antes de responder). Excel: se escriben las hojas Datos_Auditoria, Plan_Auditoria, Controles, Evidencias, Hallazgos, Matriz_Riesgos y Plan_Accion desde la fila 6. Las fórmulas, listas, estilos y dibujos de la plantilla se conservan, y el Resumen se calcula al abrir |
| 5. Registro | El sistema | La generación queda en la auditoría (`generar_informe_auditoria`) con el código, la opinión y el resumen. El código es consecutivo por año: AUD-2026-001, AUD-2026-002… |

Las plantillas están en `backend/plantillas/`. Son copias de `Plantilla_Informe_Auditoria_DriveGuard-AI.docx` y
`Plantilla_Auditoria_DriveGuard-AI.xlsx`, sin cambios.

## Controles evaluados
| ID | Control | Criterio |
|---|---|---|
| CTL-001 | Cada cambio a un viaje registra motivo, usuario, rol, IP, antes y después | US-44 |
| CTL-002 | Un viaje eliminado conserva sus datos, salvo que haya un borrado definitivo registrado | US-44 |
| CTL-003 | El borrado definitivo lo hace un administrador, con motivo, sobre un viaje eliminado antes | US-44 |
| CTL-004 | Cada cambio de umbral registra la cuenta, la fecha, el valor anterior y el nuevo, el motivo y la IP | US-45 |
| CTL-005 | Un intento de cambio de umbral sin permiso o inválido no altera el umbral y queda registrado (hallazgo si una cuenta tiene 3 o más) | US-45 |
| CTL-006 | Cada incidente conserva el umbral con el que se clasificó | US-45 |
| CTL-007 | Los inicios de sesión fallidos quedan registrados (hallazgo si hay 10 o más en el periodo) | US-28 |
| CTL-008 | Los registros de auditoría no se pueden editar ni borrar desde la aplicación | US-23 |

## Endpoint
`POST /auditoria/informe` `{ desde: "AAAA-MM-DD", hasta: "AAAA-MM-DD", responsable_area?, product_owner? }`.
Solo administrador; el periodo puede tener hasta 366 días.
- **Responde:** `codigo`, `opinion`, `resumen`, `hallazgos`, `redaccion` («gemini» o «reglas»), `marcadores_sin_llenar` (debe ser `[]`) y `archivos` (Word y Excel en base64).
- **Errores:** 400 si el periodo no es válido; 403 si el usuario no es administrador.

## Pruebas (03/12/2026)
| Prueba | Resultado |
|---|---|
| `backend/tests/informeAuditoria.test.js` (4 pruebas): reglas de los controles y orden de los hallazgos; la IA solo redacta (se descarta un hallazgo inventado, máximo 3 conclusiones, la IA no recibe correos completos); plantillas sin marcadores, sin guía y con el Excel lleno y las fórmulas intactas; endpoint con permisos, validación, archivos, auditoría y código consecutivo | 4 de 4 pasan |
| `npm test` en `backend` | 153 de 153 pasan |
| Archivos generados abiertos con Microsoft Word y Excel | Word: 9 páginas, sin marcadores. Excel: abre sin reparar y el Resumen calcula los mismos valores (8 controles, 57,1 % en el ejemplo) |
| Vista previa local: Auditoría → Generar informe de auditoría | Muestra el código, la opinión, los hallazgos y los botones para descargar el Word y el Excel |

## Limitaciones
- Gemini mejora la redacción, pero las causas que no constan en los registros quedan como «No evidenciado».
- La responsable o el responsable de los hallazgos y las acciones es el rol «Administrador del sistema». La plantilla
  no permite inventar nombres; los nombres del área auditada y del Product Owner se escriben en el formulario.
- Las firmas quedan con la fecha en blanco (`____ / ____ / ________`) para firmarlas a mano.
