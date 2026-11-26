# US-34 — Escalabilidad para varias flotas

## 1. Cambios hechos

| Área | Cambio |
|---|---|
| Datos | Tabla `flotas`; `flota_id` en conductores, vehículos y usuarios. Pestaña *Flotas* (administrador). |
| Alertas sin mezclarse | Socket.io por salas: `flota:<id>` para cada flota y `flota:todas` para administradores. El supervisor se registra con su **token**; sin token no recibe nada. |
| Datos por flota | Supervisor o gerente con flota asignada solo ve su flota en conductores, recorridos, historial, comparativo, ranking y reporte. |
| Base de datos | Índices nuevos: `idx_conductores_flota`, `idx_vehiculos_flota`, `idx_recorridos_conductor_fecha`, `idx_incidentes_recorrido_nivel`, `idx_clasificaciones_recorrido_fecha`, `idx_envios_reporte_fecha`. |
| Caché | Conductor → flota en memoria (5 min) para no consultar la base en cada alerta; caché de la IA por recorrido. |
| Límite de ingesta | `RATE_LIMIT_SIMULADOR` (por defecto 1200 lecturas/min por IP) configurable para gateways con varias flotas. |

## 2. Recursos actuales (Render, plan gratis)

| Recurso | Límite del plan | Comentario |
|---|---|---|
| Backend | 0,1 CPU · 512 MB · 750 h/mes, se duerme a los 15 min | Un solo proceso Node. El plan gratis **no escala solo**. |
| PostgreSQL | 1 GB · vence a los 30 días | Cada lectura ocupa ~150 B con índices: 1 GB ≈ 6 millones de lecturas. |
| Gemini (gratis) | cupo por minuto y por día | Cubierto con caché + límite + respaldo local. |

## 3. Cálculo para varias flotas

Una flota de 10 vehículos enviando 1 lectura/s genera 600 lecturas/min y ~860 000 lecturas/día (~130 MB/día).
Con el plan gratis la base se llena en ~1 semana a esa tasa, por eso en la demo los simuladores corren por ratos.

## 4. Escalado automático

El plan gratis de Render no tiene autoescalado. Para producción real se recomienda el plan **Standard**
con *Autoscaling* (mín. 1, máx. 3 instancias, al 70 % de CPU) y el *adapter* de Redis de Socket.io
para que las salas funcionen entre instancias. Queda documentado y **no configurado**, porque requiere pago.

## 5. Prueba de carga (límites confirmados)

```
cd backend
node scripts/sembrar-flotas-prueba.js                 # 3 flotas x 5 conductores
API_URL=<url de Render> SIMULATOR_API_KEY=<clave> node scripts/prueba-carga-flotas.js
node scripts/sembrar-flotas-prueba.js --borrar        # limpia
```

Los resultados se escriben en `docs/evidencias/US-34-resultados-carga.md`: lecturas/s, errores, p50/p95/p99
y si alguna alerta llegó a la flota equivocada. **Esa tabla es la que confirma los límites; hay que correrla
contra Render y anotar aquí el resultado.**
