import { HttpError } from '../middleware/errorHandler.js';

/**
 * Edición de movimientos personales (gastos e ingresos): una sola regla.
 * Todo se puede editar, en cualquier estado. Lo que viene del hogar sigue la
 * regla del hogar: el pago de un cuadre ya está cuadrado, así que su valor no
 * cambia; el pago de un gasto del hogar se edita desde ese gasto (si se
 * editara aquí, la próxima sincronización con el hogar borraría el cambio).
 * Lo que tiene un registro de origen (ahorro, inversión, meta) se edita aquí y
 * el origen se actualiza con el mismo valor, fecha y cuenta.
 */

export function requireEditableComoPersonal(fila, data) {
  if (fila.origen === 'pago_hogar') {
    throw new HttpError(409, 'Es el pago de un gasto del hogar: edítalo desde ese gasto en Hogar');
  }
  if (fila.origen === 'liquidacion_hogar' && data.monto !== undefined && data.monto !== fila.monto) {
    throw new HttpError(409, 'Viene de un cuadre del hogar ya cerrado: su valor no cambia');
  }
}

/**
 * Una ocurrencia de un fijo que cambia de día guarda la fecha a la que
 * corresponde (la primera vez), para que el generador no la vuelva a crear.
 */
export function datosAlMoverFijo(fila, data) {
  if (!fila.origenConfigId || fila.fechaOcurrencia || data.fecha === undefined) return {};
  if (new Date(data.fecha).getTime() === new Date(fila.fecha).getTime()) return {};
  return { fechaOcurrencia: fila.fecha };
}

/** Un cambio de fecha de una cuota de préstamo sin pagar mueve también su vencimiento. */
export function datosCuotaPrestamo(fila, data) {
  if (!fila.prestamoId || data.fecha === undefined) return {};
  const estado = data.estado ?? fila.estado;
  return estado === 'pendiente' ? { fechaVencimiento: data.fecha } : {};
}

/** Aporte o retiro de ahorro, inversión o meta: su registro de origen queda igual al movimiento. */
export async function sincronizarOrigen(tx, fila, data) {
  const cambios = {};
  if (data.monto !== undefined) cambios.monto = data.monto;
  if (data.fecha !== undefined) cambios.fecha = data.fecha;
  if (data.metodoPagoId !== undefined) cambios.metodoPagoId = data.metodoPagoId;
  if (!Object.keys(cambios).length) return;
  if (fila.ahorroTransaccionId) await tx.ahorroTransaccion.update({ where: { id: fila.ahorroTransaccionId }, data: cambios });
  if (fila.inversionMovId) await tx.inversionMovimiento.update({ where: { id: fila.inversionMovId }, data: cambios });
  if (fila.metaHogarMovId) await tx.metaHogarMovimiento.update({ where: { id: fila.metaHogarMovId }, data: cambios });
}

/** Dos ocurrencias del mismo fijo no pueden quedar el mismo día. */
export function traducirChoque(error) {
  if (error?.code === 'P2002') {
    throw new HttpError(409, 'Ya hay otra ocurrencia de este fijo en esa fecha');
  }
  throw error;
}
