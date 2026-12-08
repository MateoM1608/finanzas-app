import { prisma } from '../config/prisma.js';
import { TIPOS_CREDITO } from './tiposMetodo.js';

/**
 * Cuotas del hogar todavía sin pagar (`por_pagar`) de compras a cuotas que el
 * usuario hizo con una de sus tarjetas o créditos. Son deuda con ese crédito
 * desde el día de la compra, igual que las cuotas que ya tienen su movimiento
 * con la tarjeta: al marcarlas pagadas dejan de estar aquí (con la tarjeta
 * pasan a ser un cargo de su movimiento; con un crédito de almacén se pagan
 * desde una cuenta, y ese pago es el abono al crédito).
 *
 * `metodoIds`: solo esos métodos. `hasta`: solo compras hechas hasta esa fecha.
 * Devuelve [{ id, compraId, metodoPagoId, tipoMetodo, fecha, monto, item,
 *   numeroCuota, compra: { id, item, numeroCuotas, cuotasPagadasAntes,
 *   fechaCompra, montoTotal, tasaMensual } }].
 */
export async function cuotasHogarSinPagarEnCredito(usuarioId, { metodoIds = null, hasta = null } = {}) {
  const cuotas = await prisma.gastoVariablePareja.findMany({
    where: {
      estado: 'por_pagar',
      compra: {
        is: {
          pagoUsuarioId: usuarioId,
          metodoPago: { is: { usuarioId, tipo: { in: TIPOS_CREDITO } } },
          ...(metodoIds ? { metodoPagoId: { in: metodoIds } } : {}),
        },
      },
    },
    select: {
      id: true,
      fecha: true,
      valorTotal: true,
      item: true,
      numeroCuota: true,
      compra: {
        select: {
          id: true,
          item: true,
          numeroCuotas: true,
          cuotasPagadasAntes: true,
          fechaCompra: true,
          montoTotal: true,
          tasaMensual: true,
          metodoPagoId: true,
          metodoPago: { select: { tipo: true } },
        },
      },
    },
    orderBy: { fecha: 'asc' },
  });
  return cuotas
    .filter((q) => !hasta || (q.compra.fechaCompra ?? q.fecha) <= hasta)
    .map((q) => ({
      id: q.id,
      compraId: q.compra.id,
      metodoPagoId: q.compra.metodoPagoId,
      tipoMetodo: q.compra.metodoPago.tipo,
      fecha: q.fecha,
      monto: q.valorTotal ?? 0,
      item: q.item,
      numeroCuota: q.numeroCuota,
      compra: q.compra,
    }));
}
