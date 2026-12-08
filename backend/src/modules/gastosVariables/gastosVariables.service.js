import { registrarActividad, registrarPago } from '../../utils/actividadHogar.js';
import { prisma } from '../../config/prisma.js';
import { HttpError } from '../../middleware/errorHandler.js';
import { obtenerSplitVigenteGastosVariables, calcularReparto } from '../../utils/reparto.js';
import { hoyUTC } from '../../utils/fechas.js';
import { sincronizarPagoCuota, sincronizarPagoGasto } from '../../utils/movimientosHogar.js';
import { validarMetodoDelPagador, ocultarMetodoAjeno } from '../../utils/metodoPagoPrivado.js';
import { validarCategoriaHogar } from '../categoriasHogar/categoriasHogar.service.js';
import { requireHogarId, requirePermisoEdicion } from '../../utils/permisosHogar.js';
import { abonar, eliminarAbono } from '../prestamos/prestamos.service.js';
import { esCredito } from '../../utils/tiposMetodo.js';

const INCLUDE_GASTO = {
  compra: { select: { id: true, numeroCuotas: true, modoCobro: true } },
  pagador: { select: { id: true, nombre: true } },
  metodoPago: { select: { id: true, nombre: true } },
  categoria: { select: { id: true, nombre: true } },
  repartos: { include: { usuario: { select: { id: true, nombre: true } } } },
};

async function validarMiembroDelHogar(hogarId, usuarioId) {
  const pertenece = await prisma.usuario.count({ where: { id: usuarioId, hogarId } });
  if (!pertenece) {
    throw new HttpError(400, 'Ese usuario no pertenece a tu hogar');
  }
}

async function requireGastoDelHogar(hogarId, gastoId) {
  const gasto = await prisma.gastoVariablePareja.findUnique({ where: { id: gastoId } });
  if (!gasto || gasto.hogarId !== hogarId) {
    throw new HttpError(404, 'Gasto no encontrado');
  }
  if (gasto.prestamoId || gasto.abonoPrestamoId) {
    throw new HttpError(409, 'Es parte de un préstamo del hogar: manéjalo desde Préstamos');
  }
  return gasto;
}

async function resolverRepartos(hogarId, valorTotal, repartosInput, fecha) {
  if (repartosInput && repartosInput.length) {
    const suma = repartosInput.reduce((acc, r) => acc + r.monto, 0);
    if (suma !== valorTotal) {
      throw new HttpError(400, `Los montos del reparto deben sumar el valor total (${valorTotal})`);
    }
    for (const r of repartosInput) {
      await validarMiembroDelHogar(hogarId, r.usuarioId);
    }
    return repartosInput;
  }

  // Split vigente en la fecha del gasto, no el de hoy.
  const split = await obtenerSplitVigenteGastosVariables(hogarId, prisma, fecha);
  if (!split.length) {
    throw new HttpError(
      409,
      'Configura primero un split de porcentaje (general o de gastos variables) en Hogar → Configuración → Reparto, o especifica el reparto manualmente',
    );
  }
  return calcularReparto(valorTotal, split);
}

export async function listarGastosVariables(usuarioActual) {
  const hogarId = requireHogarId(usuarioActual);
  // Las cuotas y abonos de préstamos del hogar se ven y manejan en Préstamos.
  const gastos = await prisma.gastoVariablePareja.findMany({
    where: { hogarId, prestamoId: null, abonoPrestamoId: null },
    include: INCLUDE_GASTO,
    orderBy: [{ fecha: 'desc' }, { creadoEn: 'desc' }],
  });
  return gastos.map((g) => ocultarMetodoAjeno(g, usuarioActual));
}

/** Un gasto del hogar por id (cualquier tipo: suelto, cuota de compra o de préstamo), para editarlo. */
export async function obtenerGastoVariable(usuarioActual, gastoId) {
  const hogarId = requireHogarId(usuarioActual);
  const gasto = await prisma.gastoVariablePareja.findUnique({ where: { id: gastoId }, include: INCLUDE_GASTO });
  if (!gasto || gasto.hogarId !== hogarId) throw new HttpError(404, 'Gasto no encontrado');
  return ocultarMetodoAjeno(gasto, usuarioActual);
}

export async function crearGastoVariable(usuarioActual, data) {
  const hogarId = requireHogarId(usuarioActual);
  requirePermisoEdicion(usuarioActual);
  await validarMiembroDelHogar(hogarId, data.pagoUsuarioId);
  const repartos = await resolverRepartos(hogarId, data.valorTotal, data.repartos, data.fecha);
  const metodoPagoId = await validarMetodoDelPagador(usuarioActual, data.pagoUsuarioId, data.metodoPagoId);
  const categoriaId = await validarCategoriaHogar(hogarId, data.categoriaId);

  const creado = await prisma.$transaction(async (tx) => {
    const gasto = await tx.gastoVariablePareja.create({
      data: {
        hogarId,
        item: data.item,
        valorTotal: data.valorTotal,
        pagoUsuarioId: data.pagoUsuarioId,
        fecha: data.fecha,
        metodoPagoId,
        categoriaId,
        registradoPorId: usuarioActual.id,
      },
    });

    await tx.gastoVariableParejaReparto.createMany({
      data: repartos.map((r) => ({ gastoId: gasto.id, usuarioId: r.usuarioId, monto: r.monto })),
    });
    await sincronizarPagoGasto(tx, gasto.id);

    return tx.gastoVariablePareja.findUnique({ where: { id: gasto.id }, include: INCLUDE_GASTO });
  });
  if (data.pagoUsuarioId === usuarioActual.id) {
    await registrarActividad(usuarioActual, { tipo: 'gasto_variable', descripcion: `agregó ${data.item}`, monto: data.valorTotal });
  } else {
    await registrarPago(usuarioActual, data.pagoUsuarioId, { tipo: 'gasto_variable', item: data.item, monto: data.valorTotal });
  }
  return ocultarMetodoAjeno(creado, usuarioActual);
}

/**
 * Lo que mueve plata en un gasto del hogar: valor, quién pagó y reparto. Un
 * gasto ya cuadrado no los cambia (el cuadre ya se cerró con ellos); lo demás
 * (nombre, fecha, categoría, cuenta) sí.
 */
function requireSinCambioDePlata(gasto, data) {
  const cambiaValor = data.valorTotal !== undefined && data.valorTotal !== gasto.valorTotal;
  const cambiaPagador = data.pagoUsuarioId !== undefined && data.pagoUsuarioId !== gasto.pagoUsuarioId;
  const clave = (lista) => JSON.stringify([...lista].map((r) => [r.usuarioId, r.monto]).sort());
  const cambiaReparto = data.repartos !== undefined && clave(data.repartos) !== clave(gasto.repartos);
  if (cambiaValor || cambiaPagador || cambiaReparto) {
    throw new HttpError(409, 'Ya está cuadrado: el valor, quién pagó y el reparto no cambian');
  }
}

/**
 * Edita cualquier gasto del hogar, en cualquier estado: gasto suelto, cuota
 * de una compra a cuotas o de un préstamo del hogar. En el cuadre en curso
 * también (el borrador vuelve a leer su valor). Ya cuadrado, no cambia lo que
 * mueve plata. Un abono a préstamo que cambia de valor o fecha se vuelve a
 * registrar para recalcular las cuotas.
 */
export async function actualizarGastoVariable(usuarioActual, gastoId, data) {
  const hogarId = requireHogarId(usuarioActual);
  requirePermisoEdicion(usuarioActual);
  const gasto = await prisma.gastoVariablePareja.findUnique({ where: { id: gastoId }, include: { repartos: true } });
  if (!gasto || gasto.hogarId !== hogarId) {
    throw new HttpError(404, 'Gasto no encontrado');
  }
  if (gasto.estado === 'cuadrado') requireSinCambioDePlata(gasto, data);
  if (data.pagoUsuarioId) {
    await validarMiembroDelHogar(hogarId, data.pagoUsuarioId);
  }
  const vigente = gasto.abonoPrestamoId ? await reemplazarAbonoSiCambia(usuarioActual, gasto, data) : gasto;
  const id = vigente.id;

  // Si cambia quien pagó, el método del pagador anterior se quita; solo el
  // pagador puede poner el suyo.
  const pagadorFinal = data.pagoUsuarioId ?? vigente.pagoUsuarioId;
  let metodoPagoId;
  if (data.metodoPagoId !== undefined) {
    metodoPagoId = await validarMetodoDelPagador(usuarioActual, pagadorFinal, data.metodoPagoId);
  } else if (pagadorFinal !== vigente.pagoUsuarioId) {
    metodoPagoId = null;
  }
  const categoriaId =
    data.categoriaId === undefined ? undefined : await validarCategoriaHogar(hogarId, data.categoriaId, vigente.categoriaId);
  const valorTotalFinal = data.valorTotal ?? vigente.valorTotal;
  const fechaFinal = data.fecha ?? vigente.fecha;
  const debeRecalcularReparto = gasto.estado !== 'cuadrado' && (data.valorTotal !== undefined || data.repartos !== undefined);
  const nuevosRepartos = debeRecalcularReparto
    ? await resolverRepartos(hogarId, valorTotalFinal, data.repartos, fechaFinal)
    : null;

  const actualizado = await prisma.$transaction(async (tx) => {
    await tx.gastoVariablePareja.update({
      where: { id },
      data: {
        metodoPagoId,
        categoriaId,
        item: data.item ?? undefined,
        valorTotal: data.valorTotal ?? undefined,
        pagoUsuarioId: data.pagoUsuarioId ?? undefined,
        fecha: data.fecha ?? undefined,
        registradoPorId: usuarioActual.id,
      },
    });

    if (nuevosRepartos) {
      await tx.gastoVariableParejaReparto.deleteMany({ where: { gastoId: id } });
      await tx.gastoVariableParejaReparto.createMany({
        data: nuevosRepartos.map((r) => ({ gastoId: id, usuarioId: r.usuarioId, monto: r.monto })),
      });
    }

    await sincronizarPagoGasto(tx, id);
    return tx.gastoVariablePareja.findUnique({ where: { id }, include: INCLUDE_GASTO });
  });
  await registrarActividad(usuarioActual, { tipo: 'gasto_variable', descripcion: `editó ${actualizado.item}`, monto: actualizado.valorTotal, avisar: 'nadie' });
  return ocultarMetodoAjeno(actualizado, usuarioActual);
}

/** Abono a un préstamo del hogar con otro valor o fecha: se quita y se vuelve a registrar. */
async function reemplazarAbonoSiCambia(usuarioActual, gasto, data) {
  const cambiaMonto = data.valorTotal !== undefined && data.valorTotal !== gasto.valorTotal;
  const cambiaFecha = data.fecha !== undefined && new Date(data.fecha).getTime() !== new Date(gasto.fecha).getTime();
  if (!cambiaMonto && !cambiaFecha) return gasto;
  const abono = await prisma.prestamoAbono.findUnique({ where: { id: gasto.abonoPrestamoId } });
  const antes = { monto: abono.monto, fecha: abono.fecha, modo: abono.modo, metodoPagoId: abono.metodoPagoId, pagoUsuarioId: abono.pagoUsuarioId ?? undefined };
  const nuevo = {
    ...antes,
    monto: data.valorTotal ?? abono.monto,
    fecha: data.fecha ?? abono.fecha,
    pagoUsuarioId: data.pagoUsuarioId ?? antes.pagoUsuarioId,
    metodoPagoId: data.metodoPagoId !== undefined ? data.metodoPagoId : abono.metodoPagoId,
  };
  await eliminarAbono(usuarioActual, abono.prestamoId, abono.id);
  try {
    await abonar(usuarioActual, abono.prestamoId, nuevo);
  } catch (error) {
    await abonar(usuarioActual, abono.prestamoId, antes);
    throw error;
  }
  const reciente = await prisma.prestamoAbono.findFirst({ where: { prestamoId: abono.prestamoId }, orderBy: { creadoEn: 'desc' } });
  return prisma.gastoVariablePareja.findFirst({ where: { abonoPrestamoId: reciente.id } });
}

export async function eliminarGastoVariable(usuarioActual, gastoId) {
  const hogarId = requireHogarId(usuarioActual);
  requirePermisoEdicion(usuarioActual);
  const gasto = await requireGastoDelHogar(hogarId, gastoId);
  if (gasto.compraId) {
    throw new HttpError(409, 'Es una cuota de una compra a cuotas — elimina la compra completa');
  }
  if (gasto.estado !== 'pagado') {
    throw new HttpError(409, 'Solo se pueden eliminar gastos que todavía no estén en un cuadre');
  }

  await prisma.$transaction([
    prisma.gastoVariableParejaReparto.deleteMany({ where: { gastoId } }),
    prisma.gastoVariablePareja.delete({ where: { id: gastoId } }),
  ]);
  await registrarActividad(usuarioActual, { tipo: 'gasto_variable', descripcion: `eliminó ${gasto.item}`, monto: gasto.valorTotal });
}

/**
 * Marca como pagada una cuota de cobro manual (crédito de almacén) de una
 * compra a cuotas del hogar. Desde ahí entra al saldo y a los cuadres.
 * Si la compra se hizo con un crédito de almacén (Addi…), la cuota se paga
 * desde una cuenta: `metodoPagoId` es esa cuenta (sin ella, queda sin cuenta),
 * nunca el crédito, para que la plata salga de la caja de quien pagó.
 */
export async function pagarCuotaVariable(usuarioActual, gastoId, data) {
  const hogarId = requireHogarId(usuarioActual);
  requirePermisoEdicion(usuarioActual);
  const gasto = await requireGastoDelHogar(hogarId, gastoId);
  if (gasto.estado !== 'por_pagar') {
    throw new HttpError(409, 'Esta cuota ya está marcada como pagada');
  }
  if (data.pagoUsuarioId) {
    await validarMiembroDelHogar(hogarId, data.pagoUsuarioId);
  }
  const pagador = data.pagoUsuarioId ?? gasto.pagoUsuarioId;
  const compra = gasto.compraId
    ? await prisma.compraCuotasHogar.findUnique({ where: { id: gasto.compraId }, select: { metodoPago: { select: { tipo: true } } } })
    : null;
  const conAlmacen = compra?.metodoPago?.tipo === 'credito_almacen';
  let cuenta; // undefined: no se toca la cuenta de la cuota
  if (data.metodoPagoId !== undefined) {
    cuenta = await validarMetodoDelPagador(usuarioActual, pagador, data.metodoPagoId);
    if (cuenta && conAlmacen) {
      const m = await prisma.metodoPagoPersonal.findUnique({ where: { id: cuenta }, select: { tipo: true } });
      if (esCredito(m.tipo)) throw new HttpError(400, 'Esta cuota se paga desde una cuenta, no con una tarjeta ni un crédito');
    }
  } else if (conAlmacen) {
    cuenta = null;
  } else if (data.pagoUsuarioId && data.pagoUsuarioId !== gasto.pagoUsuarioId) {
    cuenta = null;
  }
  const pagada = await prisma.$transaction(async (tx) => {
    // Condicional: con doble clic o junto al pago automático, solo uno la paga.
    const { count } = await tx.gastoVariablePareja.updateMany({
      where: { id: gastoId, estado: 'por_pagar' },
      data: {
        estado: 'pagado',
        pagoUsuarioId: data.pagoUsuarioId ?? undefined,
        ...(cuenta !== undefined && { metodoPagoId: cuenta }),
        fechaPago: data.fechaPago ?? hoyUTC(),
        registradoPorId: usuarioActual.id,
      },
    });
    if (!count) throw new HttpError(409, 'Esta cuota ya está marcada como pagada');
    await sincronizarPagoGasto(tx, gastoId);
    return tx.gastoVariablePareja.findUnique({ where: { id: gastoId }, include: INCLUDE_GASTO });
  });
  await registrarPago(usuarioActual, pagada.pagoUsuarioId, {
    tipo: 'cuota_compra',
    item: `${pagada.item} (cuota ${pagada.numeroCuota})`,
    monto: pagada.valorTotal,
  });
  return ocultarMetodoAjeno(pagada, usuarioActual);
}

export async function deshacerPagoCuotaVariable(usuarioActual, gastoId) {
  const hogarId = requireHogarId(usuarioActual);
  requirePermisoEdicion(usuarioActual);
  const gasto = await prisma.gastoVariablePareja.findUnique({ where: { id: gastoId }, include: { compra: true } });
  if (!gasto || gasto.hogarId !== hogarId) {
    throw new HttpError(404, 'Gasto no encontrado');
  }
  if (gasto.compra?.modoCobro !== 'manual') {
    throw new HttpError(409, 'Solo se puede deshacer el pago de una cuota de cobro manual');
  }
  if (gasto.estado !== 'pagado') {
    throw new HttpError(409, 'Esta cuota no está pagada o ya está en un cuadre');
  }
  const deshecha = await prisma.$transaction(async (tx) => {
    await tx.gastoVariablePareja.update({ where: { id: gastoId }, data: { estado: 'por_pagar', fechaPago: null } });
    await sincronizarPagoGasto(tx, gastoId);
    return tx.gastoVariablePareja.findUnique({ where: { id: gastoId }, include: INCLUDE_GASTO });
  });
  await registrarActividad(usuarioActual, { tipo: 'cuota_compra', descripcion: `deshizo el pago de ${gasto.item} (cuota ${gasto.numeroCuota})`, avisar: 'nadie' });
  return ocultarMetodoAjeno(deshecha, usuarioActual);
}
