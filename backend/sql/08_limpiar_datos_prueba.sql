-- 08_limpiar_datos_prueba.sql — US-26 / H24: borrar los datos de prueba de la base de producción.
--
-- Datos de prueba = lo marcado así en las evidencias:
--   * usuarios y conductores con correo @prueba.test
--   * incidentes con imagen 'PRUEBA…' (por ejemplo b2836e1d-…, imagen PRUEBA-US27)
--
-- SEGURIDAD: el script termina en ROLLBACK, es decir, por defecto NO borra nada.
-- 1) Ejecútalo tal cual y revisa los conteos que muestra.
-- 2) Haz un respaldo (node scripts/backup.js o el flujo de GitHub Actions).
-- 3) Solo entonces cambia la última línea ROLLBACK por COMMIT y vuelve a ejecutarlo.
--
-- Uso:  psql "<DATABASE_URL externa>" -f backend/sql/08_limpiar_datos_prueba.sql

BEGIN;

CREATE TEMP TABLE _cond_prueba AS
  SELECT id FROM conductores WHERE correo ILIKE '%@prueba.test';

CREATE TEMP TABLE _rec_prueba AS
  SELECT id FROM recorridos WHERE conductor_id IN (SELECT id FROM _cond_prueba);

CREATE TEMP TABLE _inc_prueba AS
  SELECT id FROM incidentes
  WHERE imagen_url ILIKE '%PRUEBA%'
     OR id = 'b2836e1d-e2b8-4ced-b7a9-158679a5bb43'   -- docs/evidencias/US-26-alertas-auditoria.md
     OR recorrido_id IN (SELECT id FROM _rec_prueba);

-- Lo que se va a borrar
SELECT 'usuarios'        AS tabla, count(*) FROM usuarios WHERE correo ILIKE '%@prueba.test'
UNION ALL SELECT 'conductores',     count(*) FROM _cond_prueba
UNION ALL SELECT 'recorridos',      count(*) FROM _rec_prueba
UNION ALL SELECT 'incidentes',      count(*) FROM _inc_prueba
UNION ALL SELECT 'lecturas_sensor', count(*) FROM lecturas_sensor WHERE recorrido_id IN (SELECT id FROM _rec_prueba)
UNION ALL SELECT 'notificaciones',  count(*) FROM notificaciones
  WHERE recorrido_id IN (SELECT id FROM _rec_prueba) OR conductor_id IN (SELECT id FROM _cond_prueba);

-- Borrado en orden de dependencias. La auditoría NO se toca: es inalterable (US-23).
DELETE FROM alertas_enviadas
  WHERE incidente_id IN (SELECT id FROM _inc_prueba) OR conductor_id IN (SELECT id FROM _cond_prueba);
DELETE FROM notificaciones
  WHERE recorrido_id IN (SELECT id FROM _rec_prueba) OR conductor_id IN (SELECT id FROM _cond_prueba);
DELETE FROM clasificaciones_ia WHERE recorrido_id IN (SELECT id FROM _rec_prueba);
DELETE FROM incidentes        WHERE id IN (SELECT id FROM _inc_prueba);
DELETE FROM lecturas_sensor   WHERE recorrido_id IN (SELECT id FROM _rec_prueba);
DELETE FROM recorridos        WHERE id IN (SELECT id FROM _rec_prueba);
DELETE FROM contactos_emergencia WHERE conductor_id IN (SELECT id FROM _cond_prueba);
DELETE FROM reportes_seguridad   WHERE conductor_id IN (SELECT id FROM _cond_prueba);
UPDATE vehiculos SET conductor_id = NULL WHERE conductor_id IN (SELECT id FROM _cond_prueba);
DELETE FROM conductores WHERE id IN (SELECT id FROM _cond_prueba);
DELETE FROM usuarios    WHERE correo ILIKE '%@prueba.test';

-- Umbrales originales (H24, pendiente 1)
UPDATE configuraciones_umbral SET valor = -3   WHERE clave = 'UMBRAL_FRENADA_BRUSCA';
UPDATE configuraciones_umbral SET valor = -4.5 WHERE clave = 'UMBRAL_FRENADA_MEDIO';
UPDATE configuraciones_umbral SET valor = -6   WHERE clave = 'UMBRAL_FRENADA_ALTO';
UPDATE configuraciones_umbral SET valor = 80   WHERE clave = 'LIMITE_VELOCIDAD';

ROLLBACK; -- cámbialo por COMMIT cuando hayas revisado los conteos y tengas un respaldo
