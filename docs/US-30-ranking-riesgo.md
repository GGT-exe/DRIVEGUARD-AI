# US-30 — Tendencias y ranking de riesgo por conductor

**Endpoint:** `GET /ranking/conductores?periodo=semana|mes&periodos=2..24` · solo **gerente** y **administrador**.
**Dashboard:** pestaña *Ranking* (gerente y administrador).

## 1. Qué datos se usan (decisión del equipo)

Por cada recorrido del conductor:

| Dato | De dónde sale | Por qué |
|---|---|---|
| Excesos de velocidad | lecturas con `velocidad > 80` km/h | mismo límite del nivel de seguridad (US-09) |
| Frenadas bruscas | lecturas con `aceleracion < -4` m/s² | mismo límite del nivel de seguridad |
| Incidentes | tabla `incidentes` del recorrido | eventos ya confirmados por sensor o cámara |
| Incidentes de riesgo alto | `nivel_riesgo = 'alto'` | pesan más que los demás |

## 2. Cada cuánto se revisa

- **Por semana** (por defecto): últimas 8 semanas, de lunes a domingo. Sirve para el seguimiento del día a día.
- **Por mes**: últimos 6 meses. Sirve para las reuniones de gerencia.

## 3. Puntaje de riesgo (0 = sin riesgo, 100 = máximo)

```
nivel  = promedio de (100 - 5·excesos - 10·frenadas) de los recorridos con lecturas
riesgo = 0,7 · (100 - nivel) + mín(30, 10·incidentes/recorrido + 5·altos/recorrido)
```

- Categorías: **alto** ≥ 60 · **medio** 30–59 · **bajo** < 30.
- **Tendencia**: compara los dos últimos periodos con datos. Sube 5 puntos o más → *empeora*; baja 5 o más → *mejora*; si no → *estable*.
- Un gerente con flota asignada (US-34) solo ve su flota.

## 4. Rendimiento

Una sola consulta agregada por recorrido (índice nuevo `idx_recorridos_conductor_fecha` e `idx_incidentes_recorrido_nivel`). Tiempos medidos: `docs/evidencias/US-33-tiempos-endpoints.md`.
