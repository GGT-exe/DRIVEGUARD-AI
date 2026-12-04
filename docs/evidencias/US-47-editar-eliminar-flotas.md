# US-47 — Editar y eliminar flotas (administrador y gerente)

Ampliación del Sprint 10, pedida el 04/12/2026. Antes una flota solo se podía crear y asignar (US-34); no había
forma de corregirle el nombre ni de retirarla. Ahora el **administrador** y el **gerente** pueden editarla y
eliminarla, dejando registro en la auditoría.

## Qué se implementó
| Parte | Detalle |
|---|---|
| Rutas (`backend/src/rutasFlotas.js`) | `PATCH /flotas/:id` y `DELETE /flotas/:id`, con validación zod (motivo de 10 a 500 caracteres) |
| Alcance | El administrador gestiona todas las flotas. Un gerente **con flota asignada** solo la suya (403 en otra); un gerente sin flota asignada, todas |
| Editar | Cambia nombre y descripción; guarda solo lo que cambió. 409 si el nombre ya existe; 400 si no hay cambios |
| Eliminar | Solo una flota **vacía**: si tiene conductores, vehículos, usuarios o sistemas externos responde 409 con cuántos tiene. Para confirmar se escribe el nombre exacto de la flota |
| Auditoría | `flota_editada` y `flota_eliminada` con la cuenta (id, nombre, correo, rol), rol, IP, fecha y hora, motivo, antes y después. Se registran en la misma transacción: si la auditoría falla, el cambio no se aplica |
| Frontend (`VistaFlotas.jsx`) | La pestaña **Flotas** ahora la ven el administrador y el gerente. Cada flota tiene **Editar** y **Eliminar** con su formulario (motivo; para eliminar, el nombre). Crear flotas y asignar miembros sigue siendo del administrador |

## Endpoints
| Endpoint | Roles | Respuestas |
|---|---|---|
| `PATCH /flotas/:id` `{motivo, nombre?, descripcion?}` | administrador, gerente | 200; 400 (UUID, motivo, sin cambios); 403; 404; 409 (nombre repetido) |
| `DELETE /flotas/:id` `{motivo, confirmacion}` | administrador, gerente | 200; 400 (motivo o confirmación); 403; 404; 409 (no está vacía, con los conteos) |

## Pruebas realizadas (04/12/2026)
| Prueba | Resultado |
|---|---|
| `backend/tests/flotasEdicion.test.js` (2 pruebas): 401/403, gerente en otra flota, sin motivo, nombre repetido, sin cambios, UUID inválido, flota inexistente, edición con antes/después y cuenta; eliminación negada con miembros (409 con conteos), confirmación incorrecta, eliminación de una flota vacía y su auditoría | 2 de 2 pasan |
| Suite completa del backend (`npm test`) | 155 de 155 pasan |
| Vista previa local: Flotas → Editar (nombre, motivo) → Eliminar la flota vacía «Temporal» | Muestra «Flota «Temporal» eliminada» y queda en Auditoría |
| `npm run lint` y `npm run build` del frontend | Sin errores |

## Limitaciones
- Una flota con miembros no se elimina: hay que moverlos antes a otra flota o a «Sin flota» (pestaña Flotas del administrador).
