-- Fecha de compra de las compras a cuotas personales (aditiva).
ALTER TABLE "compras_cuotas_personales" ADD COLUMN "fecha_compra" TIMESTAMP(3);

-- Las que ya existían: el día en que se registraron (hora de Colombia), o la
-- primera cuota si fue antes. Se puede corregir editando la compra.
UPDATE "compras_cuotas_personales"
SET "fecha_compra" = LEAST(
  date_trunc('day', ("creado_en" AT TIME ZONE 'UTC') AT TIME ZONE 'America/Bogota'),
  "fecha_primera_cuota"
);
