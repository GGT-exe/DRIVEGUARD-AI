# US-32 — Comparación del modelo actual contra el nuevo

- Fecha: 2026-11-26T16:31:38+00:00
- Datos: 4000 recorridos, origen **sintético (simulador)**; 0 descartados en la limpieza.
- Prueba: 25 % de los recorridos (1000), separados antes de entrenar.

| Modelo | Precisión | Recall | F1 | Falsas alarmas | Sin detectar | µs por recorrido |
|---|---|---|---|---|---|---|
| v1 – fórmula fija (actual) | 0.3 | 0.949 | 0.456 | 481 | 11 | 0.95 |
| v2 – regresión logística (nuevo) | 0.695 | 0.88 | 0.776 | 84 | 26 | 0.47 |
| Bosque aleatorio (solo referencia) | 0.726 | 0.793 | 0.758 | 65 | 45 | 26.9 |

**Falsas alarmas**: recorridos normales marcados como riesgosos. **Sin detectar**: riesgosos que el modelo no vio.

## Decisión

Se publica v2 (`ia/modelos/modelo_v2.json`), que usa el backend como respaldo local de Gemini (US-38).
Para volver al modelo anterior sin desplegar código: en Render, `IA_PROVEEDOR=formula`.

Volver a correr con datos reales: `python ia/entrenar_modelo.py --csv datos_recorridos.csv`
(el CSV sale de `backend/sql/07_exportar_dataset.sql`).
