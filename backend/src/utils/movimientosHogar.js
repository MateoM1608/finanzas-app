import { metodoSiEsDe } from './pertenencia.js';
import { prisma } from '../config/prisma.js';
import { hoyUTC } from './fechas.js';
import { actualizarFechaCobro } from './fechaCobroHogar.js';

/**
 * Movimientos de CAJA del hogar en el panel personal (origen `pago_hogar`):
 * cuando un miembro paga un gasto del hogar, en sus movimientos aparece el
 * 100 % con su método y fecha de pago (esa plata salió de su bolsillo). Su
 * parte de CONSUMO no sale de aquí: se calcula desde el hogar (consumo.js).
 *
 * El movimiento sigue al gasto del hogar: se crea al pagarlo, se actualiza
 * si cambia y desaparece si se deshace el pago (o se borra el gasto, por el
 * onDelete: Cascade de la relación).
 */

/** Sincroniza el movimiento de una cuota de cuenta fija (GastoRecurrenteInstancia). */
export async function sincronizarPagoCuota(tx, cuotaId) {
  const cuota = await tx.gastoRecurrenteInstancia.findUnique({
    where: { id: cuotaId },
    include: { concepto: { select: { nombre: true } } },
  });
  if (!cuota || cuota.estado === 'por_pagar' || !cuota.pagoUsuarioId || cuota.monto == null) {
    await tx.gastoPersonal.deleteMany({ where: { pagoCuotaHogarId: cuotaId } });
    return;
  }
  const fecha = cuota.fechaPago ?? cuota.fecha;
  await guardar(tx, { pagoCuotaHogarId: cuotaId }, {
    usuarioId: cuota.pagoUsuarioId,
    monto: cuota.monto,
    fecha,
    descripcion: `Hogar · ${cuota.concepto.nombre}`,
    metodoPagoId: cuota.metodoPagoId,
    registradoPorId: cuota.pagoRegistradoPorId ?? null,
  });
}

/** Sincroniza el movimiento de un gasto variable o una cuota de compra del hogar (GastoVariablePareja). */
export async function sincronizarPagoGasto(tx, gastoId) {
  // Con tarjeta de crédito, el gasto entra al saldo del hogar cuando la tarjeta lo cobra.
  await actualizarFechaCobro(tx, gastoId);
  const gasto = await tx.gastoVariablePareja.findUnique({
    where: { id: gastoId },
    include: {
      compra: { select: { numeroCuotas: true, metodoPagoId: true, metodoPago: { select: { tipo: true } } } },
      prestamo: { select: { numeroCuotas: true } },
    },
  });
  if (!gasto || gasto.estado === 'por_pagar') {
    await tx.gastoPersonal.deleteMany({ where: { pagoGastoHogarId: gastoId } });
    return;
  }
  const plan = gasto.compra ?? gasto.prestamo;
  const nombre = plan ? `${gasto.item} (cuota ${gasto.numeroCuota}/${plan.numeroCuotas})` : gasto.item;
  await guardar(tx, { pagoGastoHogarId: gastoId }, {
    usuarioId: gasto.pagoUsuarioId,
    monto: gasto.valorTotal,
    fecha: gasto.fechaPago ?? gasto.fecha,
    descripcion: `Hogar · ${nombre}`,
    // La cuota de una compra a cuotas sale con la cuenta de la compra (la tarjeta
    // que la cobra), salvo si es un crédito de almacén (Addi…): esa cuota se
    // paga desde una cuenta, la que quedó en la cuota (o ninguna).
    metodoPagoId: gasto.metodoPagoId ?? (gasto.compra?.metodoPago?.tipo === 'credito_almacen' ? null : gasto.compra?.metodoPagoId) ?? null,
    capital: gasto.capital,
    interes: gasto.interes,
    registradoPorId: gasto.registradoPorId ?? null,
  });
}

async function guardar(tx, enlace, datos) {
  // La cuenta va solo si es de quien pagó: la de una compra o un préstamo
  // registrado por otro miembro no debe aparecer (ni cargarse) en mi caja.
  datos = { ...datos, metodoPagoId: await metodoSiEsDe(tx, datos.usuarioId, datos.metodoPagoId) };
  // Una cuota automática con fecha futura todavía no ha salido: queda
  // pendiente y pasa a pagada sola en su fecha (pagarMovimientosVencidos).
  const estado = new Date(datos.fecha) <= hoyUTC() ? 'pagado' : 'pendiente';
  const existente = await tx.gastoPersonal.findFirst({ where: enlace, select: { id: true, usuarioId: true } });
  const data = { ...datos, estado, esObligatorio: false, origen: 'pago_hogar' };
  if (existente) {
    await tx.gastoPersonal.update({ where: { id: existente.id }, data });
  } else {
    await tx.gastoPersonal.create({ data: { ...data, ...enlace } });
  }
}

/** Sincroniza todos los pagos de un hogar (para backfill o tras regenerar cuotas). */
export async function sincronizarPagosHogar(hogarId, client = prisma) {
  const [cuotas, gastos] = await Promise.all([
    client.gastoRecurrenteInstancia.findMany({ where: { concepto: { hogarId } }, select: { id: true } }),
    client.gastoVariablePareja.findMany({ where: { hogarId }, select: { id: true } }),
  ]);
  for (const c of cuotas) await sincronizarPagoCuota(client, c.id);
  for (const g of gastos) await sincronizarPagoGasto(client, g.id);
}
