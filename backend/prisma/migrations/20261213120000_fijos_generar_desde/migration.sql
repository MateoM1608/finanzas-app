-- Desde cuándo se generan las ocurrencias de un fijo personal (aditiva).
-- NULL = desde su fecha de inicio (como hasta ahora). Al reactivarlo o
-- cambiarle la frecuencia queda en esa fecha, para no crear ocurrencias del
-- tiempo en que estuvo apagado; fecha_inicio sigue siendo el día ancla.
ALTER TABLE "gastos_fijos_config" ADD COLUMN "generar_desde" TIMESTAMP(3);
ALTER TABLE "ingresos_fijos_config" ADD COLUMN "generar_desde" TIMESTAMP(3);
