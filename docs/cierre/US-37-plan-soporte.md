# US-37 — Plan de mantenimiento y soporte

> Propuesta del equipo para acordar con el cliente. Los campos marcados con «____» los define el equipo con el cliente al firmar el acta (`US-36-acta-entrega.md`).

## 1. Periodo y alcance

- **Periodo de soporte:** desde la fecha del acta hasta ____ (sugerido: 3 meses).
- **Incluye:** corrección de errores, ayuda de uso, restauración ante caídas, rotación de credenciales y actualizaciones de seguridad de dependencias.
- **No incluye:** funcionalidades nuevas (van al backlog y se priorizan como un sprint nuevo), costos de los planes pagos de Render, Gemini o SMTP.

## 2. Responsables

| Área | Responsable | Respaldo |
|---|---|---|
| Backend, base de datos y respaldos | Euder Julián Pacheco | Sandrid Nogoa |
| Frontend y dashboard | Sandrid Nogoa | Geraldine García |
| IA y simulador | Euder Julián Pacheco | Geraldine García |
| Producto, prioridades y comunicación con el cliente | Geraldine García (Product Owner) | Sandrid Nogoa (Scrum Master) |

## 3. Canales

| Canal | Para qué |
|---|---|
| **GitHub Issues** del repositorio | Registro oficial de cada error o pedido (plantilla abajo). Todo caso debe terminar aquí. |
| Correo del equipo: ____ | Reportes del cliente que no tiene cuenta de GitHub; el equipo crea el issue. |
| Teléfono / mensajería: ____ | Solo para prioridad **crítica**. |

## 4. Tiempos de respuesta

Horario de atención: lunes a viernes, ____ a ____ (hora de Colombia).

| Prioridad | Ejemplo | Primera respuesta | Solución o alternativa |
|---|---|---|---|
| **Crítica** | El sistema no carga, se perdieron datos, alertas no llegan | 4 horas hábiles | 1 día hábil (plan H28) |
| **Alta** | Una función principal falla (reportes, mapa, login de un rol) | 1 día hábil | 3 días hábiles |
| **Media** | Error con alternativa disponible, dato mal mostrado | 2 días hábiles | 1 semana |
| **Baja** | Texto, diseño, sugerencia | 5 días hábiles | Próxima versión |

Las prioridades siguen el criterio de `docs/H26-errores-priorizados.md`.

## 5. Mantenimiento preventivo

| Frecuencia | Tarea | Responsable |
|---|---|---|
| Semanal (lunes) | Revisar que el flujo *Respaldo de base de datos* del domingo terminó en verde (incluye la prueba de restauración) | Backend |
| Semanal | Revisar Sentry: errores nuevos o que se repiten | Backend |
| Mensual | `npm audit` en `backend/` y `frontend/`; actualizar dependencias con vulnerabilidades y correr `npm test` | Backend / Frontend |
| Mensual | Revisar `GET /integraciones/webhooks`: webhooks fallidos de sistemas externos | Backend |
| Cada 25 días (plan gratis) | Renovar o migrar la base de Render antes de que venza (H28) | Backend |
| Trimestral | Reentrenar el modelo con datos reales y comparar contra el actual (US-32) | IA |
| Trimestral | Rotar `JWT_SECRET`, claves de API y contraseñas (H28, «Rotación de credenciales») | Backend |

## 6. Plantilla de reporte (GitHub Issue)

```
Título: [Prioridad] Resumen corto
Qué pasó:
Qué esperaba:
Pasos para repetirlo:
Usuario / rol:
Fecha y hora:
Captura (si aplica):
```

## 7. Fin del soporte

Al terminar el periodo se entrega un resumen con los casos atendidos y su tiempo de solución, y el
cliente decide si renueva el soporte o asume la operación con la documentación entregada.
