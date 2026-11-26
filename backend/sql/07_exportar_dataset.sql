-- US-32 — Datos reales para reentrenar el modelo de riesgo (ia/entrenar_modelo.py).
-- Una fila por recorrido con lecturas. Exportar a CSV desde psql:
--   \copy ( ...esta consulta... ) TO 'datos_recorridos.csv' WITH CSV HEADER
-- Luego: python ia/entrenar_modelo.py --csv datos_recorridos.csv
SELECT
  r.id AS recorrido_id,
  COUNT(ls.id) FILTER (WHERE ls.velocidad IS NOT NULL OR ls.aceleracion IS NOT NULL) AS total_lecturas,
  COUNT(ls.id) FILTER (WHERE ls.velocidad > 80)    AS excesos_velocidad,
  COUNT(ls.id) FILTER (WHERE ls.aceleracion < -4)  AS frenadas_bruscas,
  ROUND(AVG(ls.velocidad)::numeric, 1)             AS velocidad_media,
  MAX(ls.velocidad)                                AS velocidad_max,
  MIN(ls.aceleracion)                              AS aceleracion_min,
  (SELECT COUNT(*) FROM incidentes i WHERE i.recorrido_id = r.id)                            AS incidentes,
  (SELECT COUNT(*) FROM incidentes i WHERE i.recorrido_id = r.id AND i.nivel_riesgo = 'alto') AS incidentes_altos
FROM recorridos r
LEFT JOIN lecturas_sensor ls ON ls.recorrido_id = r.id
GROUP BY r.id
HAVING COUNT(ls.id) > 0;
