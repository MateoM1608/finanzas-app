import { prisma } from '../../config/prisma.js';
import { HttpError } from '../../middleware/errorHandler.js';
import { hoyUTC } from '../../utils/fechas.js';
import { calcularPagosTarjetas } from '../metodosPagoPersonales/metodosPagoPersonales.service.js';
import { esCredito } from '../../utils/tiposMetodo.js';
import { cuotasHogarSinPagarEnCredito } from '../../utils/cuotasHogarCredito.js';

/**
 * Informe de un método de pago del usuario (privado): lo que salió y entró
 * por él en un mes y, si es tarjeta de crédito, su deuda, las compras a
 * cuotas vivas (personales y del hogar que el usuario paga con ella), los
 * pagos hechos a la tarjeta y lo que viene en los próximos meses separado
 * en capital e intereses.
 */

const MESES_PROXIMOS = 6;

function rangoMes(periodo) {
  const [anio, mes] = periodo.split('-').map(Number);
  return { gte: new Date(Date.UTC(anio, mes - 1, 1)), lte: new Date(Date.UTC(anio, mes, 0)) };
}

function claveMes(fecha) {
  const f = new Date(fecha);
  return `${f.getUTCFullYear()}-${String(f.getUTCMonth() + 1).padStart(2, '0')}`;
}

function sumar(items) {
  return items.reduce((acc, i) => acc + i.monto, 0);
}

const SELECT_MOV = {
  id: true,
  fecha: true,
  monto: true,
  descripcion: true,
  estado: true,
  origen: true,
  numeroCuota: true,
  capital: true,
  interes: true,
  montoUsd: true,
  categoria: { select: { nombre: true } },
};

export async function obtenerInforme(usuarioActual, metodoId, periodo) {
  const usuarioId = usuarioActual.id;
  const metodo = await prisma.metodoPagoPersonal.findUnique({ where: { id: metodoId } });
  if (!metodo || metodo.usuarioId !== usuarioId) {
    throw new HttpError(404, 'Método de pago no encontrado');
  }
  const hoy = hoyUTC();
  const mes = periodo ?? claveMes(hoy);
  const rango = rangoMes(mes);

  const [gastosMes, ingresosMes] = await Promise.all([
    prisma.gastoPersonal.findMany({
      where: { usuarioId, metodoPagoId: metodoId, estado: 'pagado', fecha: rango, origen: { not: 'saldo_inicial' } },
      select: SELECT_MOV,
      orderBy: { fecha: 'desc' },
    }),
    prisma.ingresoPersonal.findMany({
      where: { usuarioId, metodoPagoId: metodoId, estado: 'recibido', fecha: rango, origen: { not: 'saldo_inicial' } },
      select: { id: true, fecha: true, monto: true, descripcion: true, origen: true },
      orderBy: { fecha: 'desc' },
    }),
  ]);

  const informe = {
    metodo,
    mes: {
      periodo: mes,
      gastos: gastosMes,
      totalGastos: sumar(gastosMes),
      interesesMes: gastosMes.reduce((acc, g) => acc + (g.interes ?? 0), 0),
      ingresos: ingresosMes,
      totalIngresos: sumar(ingresosMes),
    },
    // Lo del mes agrupable por día: salidas y entradas (en una tarjeta se
    // reemplaza abajo por cargos, compras y pagos).
    movimientos: [
      ...gastosMes.map((g) => ({
        tipo: 'salida',
        id: g.id,
        fecha: g.fecha,
        titulo: g.descripcion || g.categoria?.nombre || 'Gasto',
        monto: g.monto,
        origen: g.origen,
        categoria: g.categoria?.nombre ?? null,
        numeroCuota: g.numeroCuota,
      })),
      ...ingresosMes.map((i) => ({ tipo: 'entrada', id: i.id, fecha: i.fecha, titulo: i.descripcion || 'Ingreso', monto: i.monto, origen: i.origen })),
    ].sort((a, b) => b.fecha - a.fecha),
    tarjeta: null,
  };
  if (!esCredito(metodo.tipo)) return informe;

  // --- Tarjeta de crédito ---
  const [deudas, cargos, pagos, hogarSinPagar] = await Promise.all([
    calcularPagosTarjetas(usuarioId, { hoy }),
    // Todo lo que se carga a la tarjeta (incluye cuotas futuras aún pendientes)
    prisma.gastoPersonal.findMany({
      where: { usuarioId, metodoPagoId: metodoId, origen: { not: 'pago_tarjeta' } },
      select: {
        ...SELECT_MOV,
        compraId: true,
        compra: { select: { id: true, descripcion: true, numeroCuotas: true, tasaMensual: true, cuotasPagadasAntes: true, fechaCompra: true, montoTotal: true } },
        pagoGastoHogar: {
          select: { compra: { select: { id: true, item: true, numeroCuotas: true, tasaMensual: true, cuotasPagadasAntes: true, fechaCompra: true, montoTotal: true } } },
        },
      },
      orderBy: { fecha: 'asc' },
    }),
    prisma.gastoPersonal.findMany({
      where: { usuarioId, origen: 'pago_tarjeta', tarjetaPagadaId: metodoId },
      select: { id: true, fecha: true, monto: true, montoUsd: true, metodoPago: { select: { nombre: true } } },
      orderBy: { fecha: 'desc' },
    }),
    // Cuotas del hogar todavía sin pagar de compras hechas con este crédito.
    cuotasHogarSinPagarEnCredito(usuarioId, { metodoIds: [metodoId] }),
  ]);

  // Compras a cuotas vivas: las que todavía tienen cuotas con fecha futura.
  const compras = new Map();
  for (const c of cargos) {
    const compraPersonal = c.compra;
    const compraHogar = c.pagoGastoHogar?.compra;
    if (!compraPersonal && !compraHogar) continue;
    const clave = compraPersonal ? `p:${compraPersonal.id}` : `h:${compraHogar.id}`;
    const actual = compras.get(clave) ?? {
      id: clave,
      nombre: compraPersonal ? compraPersonal.descripcion : compraHogar.item,
      fechaCompra: (compraPersonal ?? compraHogar).fechaCompra ?? c.fecha,
      montoTotal: (compraPersonal ?? compraHogar).montoTotal,
      origen: compraPersonal ? 'personal' : 'hogar',
      numeroCuotas: (compraPersonal ?? compraHogar).numeroCuotas,
      tasaMensual: (compraPersonal ?? compraHogar).tasaMensual,
      cuotasCobradas: (compraPersonal ?? compraHogar).cuotasPagadasAntes ?? 0,
      saldoPendiente: 0,
      interesPendiente: 0,
      proximaCuota: null,
      terminaEn: null,
      pendientes: 0,
    };
    if (c.fecha <= hoy) {
      actual.cuotasCobradas += 1;
    } else {
      actual.pendientes += 1;
      actual.saldoPendiente += c.monto;
      actual.interesPendiente += c.interes ?? 0;
      if (!actual.proximaCuota) actual.proximaCuota = { fecha: c.fecha, monto: c.monto };
    }
    actual.terminaEn = c.fecha;
    compras.set(clave, actual);
  }
  // Las cuotas del hogar sin pagar (atrasadas o futuras) también se deben. En
  // un crédito de almacén las pagadas no quedan con el crédito (se pagan desde
  // una cuenta), así que el avance de una compra del hogar sale de lo que falta.
  for (const q of hogarSinPagar) {
    const clave = `h:${q.compraId}`;
    const actual = compras.get(clave) ?? {
      id: clave,
      nombre: q.compra.item,
      fechaCompra: q.compra.fechaCompra ?? q.fecha,
      montoTotal: q.compra.montoTotal,
      origen: 'hogar',
      numeroCuotas: q.compra.numeroCuotas,
      tasaMensual: q.compra.tasaMensual,
      cuotasCobradas: 0,
      saldoPendiente: 0,
      interesPendiente: 0,
      proximaCuota: null,
      terminaEn: null,
      pendientes: 0,
    };
    actual.pendientes += 1;
    actual.saldoPendiente += q.monto;
    if (!actual.proximaCuota || q.fecha < new Date(actual.proximaCuota.fecha)) actual.proximaCuota = { fecha: q.fecha, monto: q.monto };
    if (!actual.terminaEn || q.fecha > actual.terminaEn) actual.terminaEn = q.fecha;
    compras.set(clave, actual);
  }
  for (const c of compras.values()) {
    if (c.origen === 'hogar') c.cuotasCobradas = Math.max(0, c.numeroCuotas - c.pendientes);
    delete c.pendientes;
  }

  // Próximos meses: lo que se cargará a la tarjeta, separado en capital e interés.
  const proximos = new Map();
  for (let i = 1; i <= MESES_PROXIMOS; i += 1) {
    const clave = claveMes(new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth() + i, 1)));
    proximos.set(clave, { periodo: clave, total: 0, capital: 0, interes: 0 });
  }
  const mesActual = claveMes(hoy);
  proximos.set(mesActual, { periodo: mesActual, total: 0, capital: 0, interes: 0 });
  for (const c of cargos) {
    if (c.fecha <= hoy) continue;
    const fila = proximos.get(claveMes(c.fecha));
    if (!fila) continue;
    fila.total += c.monto;
    fila.interes += c.interes ?? 0;
    fila.capital += c.monto - (c.interes ?? 0);
  }
  for (const q of hogarSinPagar) {
    // Las atrasadas se deben ya: van al mes actual.
    const fila = proximos.get(claveMes(q.fecha > hoy ? q.fecha : hoy));
    if (!fila) continue;
    fila.total += q.monto;
    fila.capital += q.monto;
  }

  // Movimientos del mes en la tarjeta: cargos sueltos, cada compra a cuotas una
  // sola vez en su fecha de compra (con su avance) y los pagos a la tarjeta.
  const enMes = (f) => f >= rango.gte && f <= rango.lte;
  const sueltos = cargos
    .filter((c) => !c.compra && !c.pagoGastoHogar?.compra && c.estado === 'pagado' && enMes(c.fecha))
    .map((c) => ({
      tipo: 'cargo',
      id: c.id,
      fecha: c.fecha,
      titulo: c.descripcion || c.categoria?.nombre || 'Gasto',
      monto: c.monto,
      montoUsd: c.montoUsd,
      origen: c.origen,
      categoria: c.categoria?.nombre ?? null,
    }));
  const comprasMes = [...compras.values()]
    .filter((c) => enMes(c.fechaCompra))
    .map((c) => {
      const cobradas = Math.min(c.cuotasCobradas, c.numeroCuotas);
      return {
        tipo: 'compra',
        id: c.id,
        fecha: c.fechaCompra,
        titulo: c.nombre,
        monto: c.montoTotal,
        origen: c.origen,
        cuotasCobradas: cobradas,
        numeroCuotas: c.numeroCuotas,
        completa: cobradas >= c.numeroCuotas,
        proximaCuota: c.proximaCuota,
      };
    });
  const pagosMes = pagos
    .filter((p) => enMes(p.fecha))
    .map((p) => ({ tipo: 'pago', id: p.id, fecha: p.fecha, titulo: 'Pago a la tarjeta', monto: p.monto, montoUsd: p.montoUsd, desde: p.metodoPago?.nombre ?? null }));
  informe.movimientos = [...sueltos, ...comprasMes, ...pagosMes].sort((a, b) => b.fecha - a.fecha);

  const estadoPago = deudas.get(metodoId);
  informe.tarjeta = {
    deuda: estadoPago?.deuda ?? 0,
    proximoPago: estadoPago?.proximoPago ?? null,
    // Cuotas del hogar sin pagar con este crédito: se pagan con "Lo pagué" en el Hogar.
    hogarSinPagar: hogarSinPagar.reduce((acc, q) => acc + q.monto, 0),
    atrasado: estadoPago?.atrasado ?? null,
    comprasVivas: [...compras.values()].filter((c) => c.saldoPendiente > 0),
    pagos,
    proximosPagos: [...proximos.values()].sort((a, b) => a.periodo.localeCompare(b.periodo)),
    interesesTotales: cargos.filter((c) => c.fecha <= hoy).reduce((acc, c) => acc + (c.interes ?? 0), 0),
  };
  return informe;
}
