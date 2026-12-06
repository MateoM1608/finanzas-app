-- Gastos del hogar pagados con tarjeta: entran al saldo el día que la tarjeta los cobra.
ALTER TABLE "gastos_variables_pareja" ADD COLUMN "fecha_cobro" TIMESTAMP(3);
