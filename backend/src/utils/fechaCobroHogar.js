import { corteQueIncluye, pagoDeCorte } from './ciclosTarjeta.js';

/**
 * Gastos del hogar pagados con tarjeta de crédito: no se cuadran hasta que
 * la tarjeta los cobra. Una compra entra al extracto del primer corte en o
 * después de su fecha y se cobra el día de pago de ese extracto (sin día de
 * corte, el primer día de pago después de la compra). `fecha` sigue siendo
 * el día de la compra; `fechaCobro` es el día en que entra al saldo y a los
 * cuadres. Las cuotas de compras a cuotas y de préstamos ya tienen su propia
 * fecha de pago: no llevan fecha de cobro.
 */

/** Día en que la tarjeta cobra una compra hecha en `fecha`, o null si no aplica. */
export function fechaCobroTarjeta(fecha, metodo) {
  if (!metodo || metodo.tipo !== 'tarjeta_credito' || !metodo.diaPago) return null;
  const corte = metodo.diaCorte ? corteQueIncluye(fecha, metodo.diaCorte) : new Date(fecha);
  const cobro = pagoDeCorte(corte, metodo.diaPago);
  return cobro > new Date(fecha) ? cobro : null;
}

/** Filtro de Prisma: lo que entra al saldo según su día de cobro (o su fecha si no tiene). */
export function porDiaDeCobro(filtro) {
  return {
    OR: [
      { fechaCobro: null, fecha: filtro },
      { fechaCobro: filtro },
    ],
  };
}

/**
 * Recalcula la fecha de cobro de un gasto suelto del hogar según su fecha y
 * su método. Solo mientras está `pagado` (sin cuadre): uno que ya entró a un
 * cuadre conserva la suya.
 */
export async function actualizarFechaCobro(tx, gastoId) {
  const gasto = await tx.gastoVariablePareja.findUnique({
    where: { id: gastoId },
    select: {
      fecha: true,
      estado: true,
      fechaCobro: true,
      compraId: true,
      prestamoId: true,
      abonoPrestamoId: true,
      metodoPago: { select: { tipo: true, diaCorte: true, diaPago: true } },
    },
  });
  if (!gasto || gasto.estado !== 'pagado') return;
  const suelto = !gasto.compraId && !gasto.prestamoId && !gasto.abonoPrestamoId;
  const fechaCobro = suelto ? fechaCobroTarjeta(gasto.fecha, gasto.metodoPago) : null;
  if ((fechaCobro?.getTime() ?? null) === (gasto.fechaCobro?.getTime() ?? null)) return;
  await tx.gastoVariablePareja.update({ where: { id: gastoId }, data: { fechaCobro } });
}
