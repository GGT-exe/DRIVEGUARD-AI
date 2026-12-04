# US-48 — El conductor registra su vehículo

Ampliación del Sprint 10, pedida el 04/12/2026. Las flotas mostraban 0 vehículos y el filtro por tipo de vehículo del
Historial quedaba vacío, porque solo se podían crear vehículos por SQL. Ahora el conductor registra su vehículo
desde «Mi viaje» y cada viaje queda ligado a él.

## Qué se implementó
| Parte | Detalle |
|---|---|
| Rutas (`backend/src/rutasVehiculos.js`) | `GET /mis-vehiculos`, `POST /mis-vehiculos`, `PATCH /mis-vehiculos/:id`, solo para el conductor |
| Validación (zod) | Tipo de una lista (carro, camioneta, camión, bus, buseta, moto, otro); placa de 5 a 7 letras y números, se guarda en mayúsculas sin espacios ni guiones; marca y modelo opcionales (50 caracteres); hasta 5 vehículos por conductor; no se aceptan otros campos |
| Reglas | Placa única (409 si ya existe); el vehículo queda en la flota del conductor; solo corrige sus propios vehículos (403); no se borran vehículos porque los viajes los referencian |
| Viaje (`backend/src/rutasViaje.js`) | `POST /viajes/iniciar` guarda el vehículo elegido si es del conductor; si no lo manda, usa el último que registró |
| Auditoría | `vehiculo_registrado` y `vehiculo_editado` con la cuenta, rol, IP, antes y después |
| Frontend (`MiVehiculo.jsx` en «Mi viaje») | Línea **Vehículo** con «Agregar mi vehículo», «Agregar otro», «Corregir» y, si tiene varios, la lista para elegir con cuál hace el viaje. Durante el viaje no se cambia |

## Pruebas realizadas (04/12/2026)
| Prueba | Resultado |
|---|---|
| `backend/tests/vehiculosConductor.test.js` (2 pruebas): 401/403, tipo y placa inválidos, placa repetida (aunque se escriba con guion o minúsculas), campos extra, flota del conductor, auditoría, corrección y vehículo de otro conductor; iniciar viaje con el vehículo propio | 2 de 2 pasan |
| Suite completa del backend (`npm test`) | 157 de 157 pasan |
| Vista previa local: conductora → Mi viaje → Agregar mi vehículo (carro, «abc 123») → Guardar | Muestra «Carro · ABC123» con «Agregar otro» y «Corregir»; `GET /vehiculos/tipos` (filtro del Historial) devuelve `carro` |
| `npm run lint` y `npm run build` del frontend | Sin errores |

## Limitaciones
- Los viajes hechos antes de registrar el vehículo siguen sin vehículo: el filtro por tipo no los incluye.
- Si el conductor no tiene flota asignada, su vehículo tampoco: el administrador lo asigna en la pestaña Flotas.
