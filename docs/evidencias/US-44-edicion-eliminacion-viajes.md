# US-44 — Edición y eliminación de viajes con auditoría (tarea 1)

Ampliación del Sprint 10, pedida el 03/12/2026. **Ajuste del 04/12/2026:** eliminar un viaje, ver su impacto y su historial de cambios es solo del administrador; el gerente puede editar. Permite corregir o retirar un viaje (tabla `recorridos`) dejando
registro completo de **quién**, **con qué rol**, **desde qué IP**, **cuándo**, **por qué**, **qué cambió** (antes y
después) y el **impacto** (lecturas, incidentes, imágenes, puntos GPS y nivel de seguridad antes y después).

## Qué se implementó
| Parte | Detalle |
|---|---|
| Esquema (`backend/prisma/schema.prisma`) | `recorridos`: `notas`, `eliminado_en`, `eliminado_por`, `motivo_eliminacion` (índice `idx_recorridos_eliminado`). `auditoria`: `entidad`, `entidad_id`, `rol`, `ip`, `motivo`, `antes`, `despues`, `impacto` (JSON; índice `idx_auditoria_entidad`). Todas opcionales: Render las crea al arrancar (`prisma db push`) sin tocar los datos. Aprobado por el equipo el 03/12/2026 |
| Rutas (`backend/src/rutasEdicionViajes.js`) | Editar, eliminar (borrado lógico), restaurar, borrar definitivamente, impacto, historial del viaje y su exportación |
| Auditoría (`backend/src/auditoria.js`) | `registrarAuditoria(prisma, usuario, accion, detalle, traza)` guarda la traza; `trazaDe(req)` toma rol e IP. Cada registro de un cambio a un viaje copia además la **cuenta** que lo hizo (`impacto.cuenta`: id, nombre, correo y rol), así sigue diciendo quién fue aunque luego cambien o se borren los datos del usuario (ajuste del 04/12/2026). Las acciones de editar, eliminar, restaurar y borrar se registran **dentro de la misma transacción**: si la auditoría falla, el cambio no se aplica |
| Viajes eliminados ocultos | No aparecen en `GET /recorridos` (mapa), historial de incidentes, comparativo, ranking, reportes (manuales y automáticos), nivel de seguridad del conductor, Asistente IA, fotos de emergencia, API externa ni «Mis viajes» del conductor. Sus datos se conservan |
| Estadísticas | El nivel de seguridad, los excesos, las frenadas y los incidentes no se editan: se calculan con `calcularEstadoRecorrido`. Un campo como `nivel_seguridad` en la edición se rechaza (400) |
| Viajes del celular | `iniciar_viaje`, `finalizar_viaje`, `ocultar_viaje` y `mostrar_viaje` ahora también guardan la traza, y salen en el historial del viaje |
| Frontend | **Mapa:** al elegir un recorrido aparece su panel con «Editar» (gerente y administrador) y «Eliminar» e «Historial de cambios» (solo administrador); el supervisor ve los datos del viaje. **Auditoría:** «Viajes eliminados» con «Restaurar», «Borrar» (definitivo) e historial (administrador) |

## Endpoints y permisos
| Endpoint | Roles | Qué hace |
|---|---|---|
| `GET /recorridos/:id/detalle` | administrador, gerente, supervisor | Datos del viaje con sus estadísticas calculadas |
| `GET /recorridos/opciones-edicion` | administrador, gerente | Conductores y vehículos que se pueden asignar |
| `GET /recorridos/:id/impacto` | administrador | Lecturas, incidentes, imágenes y puntos GPS que se ocultarían |
| `PATCH /recorridos/:id` `{motivo, conductor_id?, vehiculo_id?, fecha_inicio?, fecha_fin?, notas?}` | administrador, gerente | Edita con validación zod; guarda solo los campos que cambiaron |
| `DELETE /recorridos/:id` `{motivo}` | administrador (gerente, supervisor y conductor: 403; sin sesión: 401) | Borrado lógico. 409 si el viaje está en curso; 404 si ya está eliminado |
| `POST /recorridos/:id/restaurar` `{motivo}` | administrador | Deshace el borrado lógico |
| `DELETE /recorridos/:id/definitivo` `{motivo, confirmacion: "VJ-XXXXXXXX"}` | administrador | Solo para un viaje ya eliminado. Borra en una transacción alertas enviadas → incidentes (con sus imágenes) → lecturas (ruta GPS) → viaje. En la auditoría queda la referencia de cada imagen borrada, nunca la imagen |
| `GET /recorridos/eliminados` | administrador | Lista de viajes eliminados |
| `GET /recorridos/:id/historial-auditoria` | administrador | Línea de tiempo de cambios del viaje. El administrador la ve aun después del borrado definitivo |
| `GET /recorridos/:id/historial-auditoria/exportar?formato=xlsx\|pdf` | administrador | Exporta: código del viaje, fecha, cambio, motivo, responsable, antes, después e impacto |

Reglas comunes: motivo obligatorio de 10 a 500 caracteres; id UUID (400); viaje inexistente (404); un usuario con
flota asignada solo ve y cambia los viajes de su flota (403). El administrador ve todas las flotas, igual que en el
resto del sistema. Un conductor no edita ni elimina (403); en «Mis viajes» solo puede ocultar sus viajes.
El **código del viaje** es `VJ-` más los 8 primeros caracteres de su id; se pide escribirlo para confirmar.

## Cómo probarlo
```powershell
cd backend
npm test
```
Con el backend en marcha y el token de un administrador en `$t` (PowerShell; con un gerente, el `PATCH` funciona y el `DELETE` y el historial responden 403):
```powershell
$h = @{ Authorization = "Bearer $t"; "Content-Type" = "application/json" }
Invoke-RestMethod -Method Patch -Uri "http://localhost:4000/recorridos/<id>" -Headers $h -Body '{"notas":"Viaje de prueba","motivo":"Corrección pedida por la gerencia"}'
Invoke-RestMethod -Method Delete -Uri "http://localhost:4000/recorridos/<id>" -Headers $h -Body '{"motivo":"Viaje de prueba registrado por error"}'
Invoke-RestMethod -Uri "http://localhost:4000/recorridos/<id>/historial-auditoria" -Headers $h
```

## Pruebas realizadas (03/12/2026)
| Prueba | Resultado |
|---|---|
| `backend/tests/edicionViajes.test.js` (8 pruebas): permisos 401/403, validaciones 400/404, alcance por flota, edición con antes/después, rol, IP, motivo e impacto; borrado lógico, salida de listados y fotos; restauración; historial y exportación a Excel y PDF; borrado definitivo en orden, sin guardar imágenes en la auditoría | 8 de 8 pasan |
| Suite completa del backend (`npm test`) | 142 de 142 pasan |
| Vista previa local (datos de prueba en memoria): elegir un recorrido en el Mapa → Editar (nota y motivo) → Historial de cambios → Eliminar (impacto, motivo y código) → Auditoría → Viajes eliminados → Restaurar | Funciona; cada paso queda en el historial y en Auditoría |
| `npm run lint` y `npm run build` del frontend | Sin errores |

## Limitaciones
- El conteo de **puntos GPS** usa PostGIS: con la base de prueba en memoria sale 0; en Render cuenta los reales.
- Las clasificaciones de la IA (`clasificaciones_ia`) y las notificaciones de un viaje borrado definitivamente no se
  borran (no tienen relación en la base): quedan sin viaje y no se muestran en ninguna lista de viajes.
- La lista «Historial de auditoría» de la pestaña Auditoría no se actualiza sola al restaurar o borrar un viaje:
  pulsa «Buscar» para verla al día.
- Queda para la **tarea 2**: reemplazar o quitar la imagen de un incidente y editar o borrar puntos de la ruta GPS.
  Para la **tarea 3**: el informe de auditoría con las plantillas de DriveGuard-AI, redactado por la IA.
