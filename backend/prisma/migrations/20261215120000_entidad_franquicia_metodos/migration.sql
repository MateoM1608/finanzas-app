-- Banco o entidad y franquicia de cada cuenta o tarjeta (para mostrar su logo).
ALTER TABLE "metodos_pago_personales" ADD COLUMN "entidad" TEXT;
ALTER TABLE "metodos_pago_personales" ADD COLUMN "franquicia" TEXT;
