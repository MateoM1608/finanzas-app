import { ORIGENES_NO_INGRESO } from '../../utils/consumo.js';
import { prisma } from '../../config/prisma.js';
import { fechasDeFijo, claveOcurrencia } from '../../utils/instanciasFijas.js';
import { fechasDeCuenta, periodoDeCuota } from '../../utils/cuentasFijas.js';
import { obtenerSplitVigente } from '../../utils/reparto.js';
import { hoyUTC } from '../../utils/fechas.js';
import { TIPOS_CREDITO } from '../../utils/tiposMetodo.js';
import { pagosDeCreditos } from '../../utils/pagosCredito.js';

/**
 * "Mis próximos meses": lo que el usuario ya tiene comprometido en el mes
 * actual y los siguientes, contra lo que espera recibir. Solo su parte —
 * privado como el resto del panel personal.
 *
 * Comprometido = su parte de las cuentas fijas del hogar + su parte de las
 * cuotas de compras del hogar + sus gastos fijos personales + sus cuotas
 * personales. Los gastos personales que generan los cuadres del hogar
 * (origen cuadre_hogar) NO se suman aparte: son la misma plata que ya se
 * cuenta desde las tablas del hogar.
 *
 * Lo que se paga con una tarjeta o un crédito (Addi…) no sale en su fecha
 * sino en el pago de ese crédito, como el extracto (`pagosCredito`): un fijo,
 * una cuota o un gasto del hogar con tarjeta va solo ahí (lo del hogar,
 * completo: la parte del otro vuelve en el cuadre). Lo atrasado de un crédito
 * va al mes actual.
 */

function claveMes(fecha) {
  const f = new Date(fecha);
  return `${f.getUTCFullYear()}-${String(f.getUTCMonth() + 1).padStart(2, '0')}`;
}

function porcentajeDe(split, usuarioId) {
  return split.find((s) => s.usuarioId === usuarioId)?.porcentaje ?? 0;
}

/**
 * Costo MENSUAL promedio de cada cuenta variable: la suma de lo pagado en
 * cada mes, promediada sobre los últimos `meses` meses COMPLETOS (con todas
 * sus cuotas pagadas: 1 si es mensual, 2 si es quincenal — 3 meses de una
 * quincenal son 6 pagos). Un mes a medio pagar bajaría el promedio, así que
 * solo si todavía no hay ningún mes completo se usan los meses con algún
 * pago, escalando su total al mes completo.
 *
 * `pagadas` viene ordenado por fecha descendente; `cuotasPorMes` da cuántas
 * cuotas tiene al mes cada cuenta.
 */
export function costoMensualPromedio(pagadas, cuotasPorMes, meses) {
  const porConcepto = new Map();
  for (const p of pagadas) {
    const delConcepto = porConcepto.get(p.conceptoId) ?? new Map();
    const mes = claveMes(p.fecha);
    const acumulado = delConcepto.get(mes) ?? { total: 0, cuotas: 0 };
    acumulado.total += p.monto;
    acumulado.cuotas += 1;
    delConcepto.set(mes, acumulado);
    porConcepto.set(p.conceptoId, delConcepto);
  }
  const promedios = new Map();
  for (const [conceptoId, porMes] of porConcepto) {
    const esperadas = cuotasPorMes.get(conceptoId) ?? 1;
    const recientes = [...porMes.entries()].sort((a, b) => b[0].localeCompare(a[0]));
    const completos = recientes.filter(([, m]) => m.cuotas >= esperadas).slice(0, meses);
    const tomados = completos.length
      ? completos.map(([, m]) => m.total)
      : recientes.slice(0, meses).map(([, m]) => (m.total * esperadas) / m.cuotas);
    promedios.set(conceptoId, Math.round(tomados.reduce((a, b) => a + b, 0) / tomados.length));
  }
  return promedios;
}

export async function obtenerProyeccion(usuarioActual, numeroMeses = 6) {
  const usuarioId = usuarioActual.id;
  const hogarId = usuarioActual.hogarId;
  const hoy = hoyUTC();
  const inicio = new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth(), 1));
  const fin = new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth() + numeroMeses, 0));
  const enVentana = (f) => f >= inicio && f <= fin;

  const meses = new Map();
  for (let i = 0; i < numeroMeses; i += 1) {
    const clave = claveMes(new Date(Date.UTC(inicio.getUTCFullYear(), inicio.getUTCMonth() + i, 1)));
    meses.set(clave, {
      periodo: clave,
      hogarCuentasFijas: 0,
      hogarCuotas: 0,
      pagosCredito: 0,
      fijosPersonales: 0,
      cuotasPersonales: 0,
      ingresosEsperados: 0,
      estimado: false,
      detalle: [],
    });
  }
  const sumar = (fecha, campo, monto, nombre, { estimado = false, tipo, extra } = {}) => {
    const mes = meses.get(claveMes(fecha));
    if (!mes || !monto) return;
    mes[campo] += monto;
    if (estimado) mes.estimado = true;
    mes.detalle.push({ tipo: tipo ?? campo, nombre, fecha, monto, estimado, ...extra });
  };

  // --- Personal: gastos fijos (usa el monto real de la fila si ya se generó) ---
  const [configsGasto, gastosDeFijos, cuotasPersonales, configsIngreso, ingresosEnVentana, creditos] = await Promise.all([
    prisma.gastoFijoConfig.findMany({ where: { usuarioId, activo: true } }),
    prisma.gastoPersonal.findMany({
      where: { usuarioId, origenConfigId: { not: null }, fecha: { gte: inicio, lte: fin } },
      select: { origenConfigId: true, fecha: true, monto: true, metodoPagoId: true },
    }),
    prisma.gastoPersonal.findMany({
      // Cuotas de compras a cuotas y de préstamos personales.
      where: { usuarioId, OR: [{ compraId: { not: null } }, { prestamoId: { not: null } }], fecha: { gte: inicio, lte: fin } },
      include: { compra: { select: { numeroCuotas: true } }, prestamo: { select: { numeroCuotas: true } } },
    }),
    prisma.ingresoFijoConfig.findMany({ where: { usuarioId, activo: true } }),
    prisma.ingresoPersonal.findMany({
      where: { usuarioId, fecha: { gte: inicio, lte: fin }, origen: { notIn: ORIGENES_NO_INGRESO } },
      select: { origenConfigId: true, fecha: true, monto: true, descripcion: true },
    }),
    prisma.metodoPagoPersonal.findMany({ where: { usuarioId, tipo: { in: TIPOS_CREDITO } }, select: { id: true } }),
  ]);
  const esDeCredito = new Set(creditos.map((c) => c.id));

  // Una ocurrencia ya generada se reconoce por su fecha (o, en mensual, por su
  // mes: las anteriores al día ancla pueden tener otra fecha).
  const frecuenciaDe = new Map([...configsGasto, ...configsIngreso].map((c) => [c.id, c.frecuencia]));
  const llaveReal = (configId, fecha) => `${configId}|${claveOcurrencia(fecha, frecuenciaDe.get(configId))}`;
  const realGasto = new Map(gastosDeFijos.map((g) => [llaveReal(g.origenConfigId, g.fecha), g]));
  // Ocurrencias de fijos con tarjeta o crédito que todavía no existen: van al pago del crédito.
  const extrasCredito = [];
  for (const config of configsGasto) {
    for (const fecha of fechasDeFijo(config, fin).filter(enVentana)) {
      const real = realGasto.get(llaveReal(config.id, fecha));
      const metodoId = real ? real.metodoPagoId : config.metodoPagoIdDefault;
      if (esDeCredito.has(metodoId)) {
        // Si ya existe, va en el pago del crédito como cargo real.
        if (!real) extrasCredito.push({ metodoPagoId: metodoId, fecha, monto: config.monto, nombre: config.nombre });
        continue;
      }
      sumar(fecha, 'fijosPersonales', real?.monto ?? config.monto, config.nombre);
    }
  }

  // --- Tarjetas y créditos: lo que toca pagarles cada mes, como el extracto ---
  const { pagos: pagosCredito, hogarEnCredito } = await pagosDeCreditos(usuarioId, { hoy, hasta: fin, extras: extrasCredito });
  for (const p of pagosCredito) {
    sumar(p.fecha, 'pagosCredito', p.monto, `Pago de ${p.nombre}${p.atrasado ? ' (atrasado)' : p.sinDiaDePago ? ' (sin día de pago)' : ''}`, {
      tipo: 'pagoCredito',
      extra: { atrasado: p.atrasado, sinDiaDePago: p.sinDiaDePago ?? false, yaPagado: p.yaPagado, partes: p.partes },
    });
  }

  for (const cuota of cuotasPersonales) {
    if (esDeCredito.has(cuota.metodoPagoId)) continue; // ya va en el pago del crédito
    const total = (cuota.compra ?? cuota.prestamo).numeroCuotas;
    sumar(cuota.fecha, 'cuotasPersonales', cuota.monto, `${cuota.descripcion ?? 'Compra'} (${cuota.numeroCuota}/${total})`);
  }

  // --- Ingresos esperados: fijos proyectados + los ya registrados sueltos ---
  const realIngreso = new Map(
    ingresosEnVentana.filter((i) => i.origenConfigId).map((i) => [llaveReal(i.origenConfigId, i.fecha), i.monto]),
  );
  for (const config of configsIngreso) {
    for (const fecha of fechasDeFijo(config, fin).filter(enVentana)) {
      sumar(fecha, 'ingresosEsperados', realIngreso.get(llaveReal(config.id, fecha)) ?? config.monto, config.nombre, {
        tipo: 'ingreso',
      });
    }
  }
  for (const ingreso of ingresosEnVentana.filter((i) => !i.origenConfigId)) {
    sumar(ingreso.fecha, 'ingresosEsperados', ingreso.monto, ingreso.descripcion ?? 'Ingreso', { tipo: 'ingreso' });
  }

  // --- Hogar: mi parte de cuentas fijas y de cuotas de compras ---
  if (hogarId) {
    const [conceptos, cuotasCuentas, cuotasCompras, splitActual] = await Promise.all([
      prisma.conceptoRecurrentePareja.findMany({ where: { hogarId, activo: true } }),
      prisma.gastoRecurrenteInstancia.findMany({
        where: { concepto: { hogarId }, fecha: { gte: inicio, lte: fin } },
        include: { repartos: true },
      }),
      prisma.gastoVariablePareja.findMany({
        where: { hogarId, OR: [{ compraId: { not: null } }, { prestamoId: { not: null } }], fecha: { gte: inicio, lte: fin } },
        include: { repartos: true, compra: { select: { numeroCuotas: true } }, prestamo: { select: { numeroCuotas: true } } },
      }),
      obtenerSplitVigente(hogarId, 'general'),
    ]);

    // Cuentas de monto variable sin pagar: se estiman con su COSTO MENSUAL
    // promedio de los últimos 3 meses completos pagados (costoMensualPromedio);
    // cada cuota sin pagar toma la parte que le toca del mes (la mitad, si es
    // quincenal). Se marca como estimado.
    const pagadasVariables = await prisma.gastoRecurrenteInstancia.findMany({
      where: { concepto: { hogarId, tipoMonto: 'variable' }, monto: { not: null }, estado: { not: 'por_pagar' } },
      orderBy: { fecha: 'desc' },
      select: { conceptoId: true, monto: true, fecha: true },
    });
    const cuotasPorMes = new Map(conceptos.map((c) => [c.id, c.frecuencia === 'quincenal' ? 2 : 1]));
    const costoMensual = costoMensualPromedio(pagadasVariables, cuotasPorMes, 3);
    const estimadoPorCuota = new Map(
      [...costoMensual.entries()].map(([id, mensual]) => [id, Math.round(mensual / (cuotasPorMes.get(id) ?? 1))]),
    );
    const cuotaPorClave = new Map(cuotasCuentas.map((c) => [`${c.conceptoId}|${c.fecha.getTime()}`, c]));
    const conceptoPorId = new Map(conceptos.map((c) => [c.id, c]));
    // Un período ya pagado en otra fecha (la cuenta cambió de día) cuenta con ese pago.
    const pagadaPorPeriodo = new Map(
      cuotasCuentas
        .filter((c) => c.estado !== 'por_pagar' && conceptoPorId.has(c.conceptoId))
        .map((c) => [`${c.conceptoId}|${periodoDeCuota(conceptoPorId.get(c.conceptoId), c.fecha)}`, c]),
    );
    const miPorcentaje = porcentajeDe(splitActual, usuarioId);

    for (const concepto of conceptos) {
      for (const fecha of fechasDeCuenta(concepto, fin).filter(enVentana)) {
        const cuota =
          cuotaPorClave.get(`${concepto.id}|${fecha.getTime()}`) ??
          pagadaPorPeriodo.get(`${concepto.id}|${periodoDeCuota(concepto, fecha)}`);
        if (cuota && hogarEnCredito.has(cuota.id)) continue; // la pagué con un crédito: va en su pago
        const miReparto = cuota?.repartos.find((r) => r.usuarioId === usuarioId);
        if (miReparto) {
          sumar(fecha, 'hogarCuentasFijas', miReparto.monto, concepto.nombre);
          continue;
        }
        const montoTotal = cuota?.monto ?? concepto.montoDefault ?? estimadoPorCuota.get(concepto.id) ?? null;
        if (montoTotal == null) continue;
        const estimado = concepto.tipoMonto === 'variable';
        sumar(fecha, 'hogarCuentasFijas', Math.round((montoTotal * miPorcentaje) / 100), concepto.nombre, { estimado });
      }
    }
    for (const cuota of cuotasCompras) {
      if (hogarEnCredito.has(cuota.id)) continue; // la pagué con un crédito: va en su pago
      const miParte = cuota.repartos.find((r) => r.usuarioId === usuarioId)?.monto ?? 0;
      sumar(cuota.fecha, 'hogarCuotas', miParte, `${cuota.item} (${cuota.numeroCuota}/${(cuota.compra ?? cuota.prestamo).numeroCuotas})`);
    }
  }

  return {
    meses: [...meses.values()].map((m) => {
      const comprometido = m.hogarCuentasFijas + m.hogarCuotas + m.pagosCredito + m.fijosPersonales + m.cuotasPersonales;
      return {
        ...m,
        comprometido,
        libre: m.ingresosEsperados - comprometido,
        detalle: m.detalle.sort((a, b) => new Date(a.fecha) - new Date(b.fecha)),
      };
    }),
  };
}
