-- A qué cuenta entra un ingreso fijo (como el método de un gasto fijo).
ALTER TABLE "ingresos_fijos_config" ADD COLUMN "metodo_pago_id_default" TEXT;

ALTER TABLE "ingresos_fijos_config" ADD CONSTRAINT "ingresos_fijos_config_metodo_pago_id_default_fkey" FOREIGN KEY ("metodo_pago_id_default") REFERENCES "metodos_pago_personales"("id") ON DELETE SET NULL ON UPDATE CASCADE;
