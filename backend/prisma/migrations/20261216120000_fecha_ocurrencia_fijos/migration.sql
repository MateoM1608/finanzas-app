-- Ocurrencias de fijos que se movieron de día: la fecha a la que corresponden.
ALTER TABLE "gastos_personales" ADD COLUMN "fecha_ocurrencia" TIMESTAMP(3);
ALTER TABLE "ingresos_personales" ADD COLUMN "fecha_ocurrencia" TIMESTAMP(3);
