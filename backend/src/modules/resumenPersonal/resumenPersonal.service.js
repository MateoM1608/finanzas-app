import { prisma } from '../../config/prisma.js';
import { calcularPeriodoPorIndice, dentroDelRango } from '../../utils/cicloPersonal.js';
import { asegurarInstanciasFijasPersonales } from '../../utils/instanciasFijasPersonales.js';
import { gastosDeConsumo, ingresosReales } from '../../utils/consumo.js';
import { valorInversionesDe } from '../inversiones/inversiones.service.js';
import { misAportesEnMetas } from '../metasHogar/metasHogar.service.js';
import { deudaPrestamosDe } from '../prestamos/prestamos.service.js';
import { totalAhorrosDe } from '../ahorrosPersonales/ahorrosPersonales.service.js';
import { calcularDeudaTarjetas } from '../metodosPagoPersonales/metodosPagoPersonales.service.js';
import { obtenerResumenLimites } from '../limitesPersonales/limitesPersonales.service.js';
import { armarInforme, cortesDelInforme } from '../../utils/informeGasto.js';
import { hoyUTC } from '../../utils/fechas.js';
import { TIPOS_CREDITO } from '../../utils/tiposMetodo.js';

const MESES_VENTANA = 6;

function claveMes(fecha) {
  // Fechas de calendario guardadas como medianoche UTC: leerlas en UTC (en
  // hora de Colombia el día 1 caía en el mes anterior).
  const d = new Date(fecha);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function sumarMontos(items) {
  return items.reduce((acc, i) => acc + i.monto, 0);
}

/**
 * Resumen del panel personal: reemplaza el antiguo dashboard de Fase 6.
 * `ciclo` es el índice relativo del ciclo consultado (0 = actual, -1 = el
 * anterior…, Etapa 6), según `Usuario.frecuenciaCicloPersonal`:
 * - `disponible` (caja) es histórico: en el actual, "cuánto tengo ahora";
 *   en un ciclo pasado, el saldo al cierre de ese ciclo (igual la deuda de
 *   tarjetas).
 * - `neto` compara ese ciclo contra el anterior a él.
 * - `compromisosPendientes`: en el actual, lo pendiente hasta el fin del
 *   ciclo; en uno pasado, lo de ese ciclo que sigue sin pagar/recibir.
 * - `serieMensual`: los últimos meses hasta el mes en que termina el ciclo;
 *   `porCategoria`: solo ese ciclo.
 * Ver Modulo_Panel_Personal_Ajustes.md secciones 5 y 7.4.
 */
export async function obtenerResumenPersonal(usuarioActual, indiceCiclo = 0) {
  const usuarioId = usuarioActual.id;
  await asegurarInstanciasFijasPersonales(usuarioId);

  const frecuencia = usuarioActual.frecuenciaCicloPersonal;
  const periodoActual = calcularPeriodoPorIndice(frecuencia, indiceCiclo);
  const periodoAnterior = calcularPeriodoPorIndice(frecuencia, indiceCiclo - 1);
  const esActual = indiceCiclo === 0;
  const finCiclo = periodoActual.fin;
  // Solo se lee lo que hace falta: la caja se suma en la base (no se traen
  // todas las filas del historial) y el consumo, desde el inicio de la serie
  // de meses o del ciclo anterior (lo que sea antes) hasta el fin del ciclo.
  const inicioSerie = new Date(Date.UTC(finCiclo.getUTCFullYear(), finCiclo.getUTCMonth() - (MESES_VENTANA - 1), 1));
  const desdeConsumo = new Date(Math.min(inicioSerie, periodoAnterior.inicio));
  const rangoConsumo = { gte: desdeConsumo, lte: finCiclo };
  // En un ciclo pasado, la caja llega hasta su último día.
  const hasta = esActual ? {} : { fecha: { lte: finCiclo } };
  const suma = (r) => r._sum.monto ?? 0;
  const [
    ingresosCaja,
    gastosCajaSinTarjeta,
    deudaPorTarjeta,
    gastosPendientes,
    ingresosPendientes,
    consumo,
    ingresosSinReintegros,
    ingresosSerie,
  ] = await Promise.all([
    // Vista de CAJA: todo lo que entró y salió (incluye el 100 % de lo pagado
    // del hogar, los pagos de cuadre y de tarjeta).
    prisma.ingresoPersonal.aggregate({ where: { usuarioId, estado: 'recibido', ...hasta }, _sum: { monto: true } }),
    prisma.gastoPersonal.aggregate({
      where: {
        usuarioId,
        estado: 'pagado',
        ...hasta,
        OR: [{ metodoPagoId: null }, { metodoPago: { tipo: { notIn: TIPOS_CREDITO } } }],
      },
      _sum: { monto: true },
    }),
    // Deuda de tarjetas: en el actual, los dólares a la TRM de hoy; en un
    // ciclo pasado, a lo que costaron en pesos (sin consultar la tasa).
    calcularDeudaTarjetas(usuarioId, esActual ? {} : { hasta: finCiclo, trm: null }),
    // Las cuotas futuras (de compras a cuotas o de pagos del hogar) no se
    // listan acá hasta que entren al ciclo actual: viven en "Mis próximos meses".
    prisma.gastoPersonal.findMany({
      where: {
        usuarioId,
        estado: 'pendiente',
        OR: [{ fecha: { lte: finCiclo } }, { compraId: null, prestamoId: null, origen: { not: 'pago_hogar' } }],
      },
      include: { categoria: true },
    }),
    prisma.ingresoPersonal.findMany({ where: { usuarioId, estado: 'pendiente' }, include: { categoria: true } }),
    // Vista de CONSUMO: lo que el usuario gastó (su parte del hogar incluida).
    gastosDeConsumo(usuarioId, rangoConsumo),
    ingresosReales(usuarioId, { gte: periodoAnterior.inicio, lte: finCiclo }),
    ingresosReales(usuarioId, rangoConsumo),
  ]);

  // Disponible (caja): lo que entró menos lo que salió. Una compra con
  // tarjeta de crédito no sale de la cuenta hasta que se paga la tarjeta
  // (ese pago es un gasto de origen pago_tarjeta, que sí cuenta).
  // En un ciclo pasado: solo lo que había pasado hasta su último día.
  const disponible = suma(ingresosCaja) - suma(gastosCajaSinTarjeta);
  const deudaTarjetas = [...deudaPorTarjeta.values()].reduce((acc, d) => acc + d, 0);

  // Neto del ciclo (consumo): ingresos reales menos lo que gastó, con su
  // parte del hogar y sin reintegros de cuadres.
  const netoEnRango = (rango) => {
    const ingresos = sumarMontos(ingresosSinReintegros.filter((i) => dentroDelRango(i.fecha, rango)));
    const gastos = sumarMontos(consumo.filter((g) => dentroDelRango(g.fecha, rango)));
    return ingresos - gastos;
  };
  const netoActual = netoEnRango(periodoActual);
  const netoAnterior = netoEnRango(periodoAnterior);
  const variacionPct = netoAnterior
    ? ((netoActual - netoAnterior) / Math.abs(netoAnterior)) * 100
    : null;

  const delCiclo = (items) => (esActual ? items : items.filter((m) => dentroDelRango(m.fecha, periodoActual)));
  const compromisosPendientes = [
    ...delCiclo(gastosPendientes).map((g) => ({
      tipo: 'gasto',
      id: g.id,
      monto: g.monto,
      fecha: g.fecha,
      descripcion: g.descripcion,
      categoria: g.categoria?.nombre ?? null,
      esObligatorio: g.esObligatorio,
    })),
    ...delCiclo(ingresosPendientes).map((i) => ({
      tipo: 'ingreso',
      id: i.id,
      monto: i.monto,
      fecha: i.fecha,
      descripcion: i.descripcion,
      categoria: i.categoria?.nombre ?? null,
    })),
  ].sort((a, b) => new Date(a.fecha) - new Date(b.fecha));

  // Serie mensual + desglose por categoría (consumo: la parte del hogar va
  // en la categoría "Hogar", en el mes de cada gasto).
  const totalesPorMes = new Map();
  for (const gasto of consumo) {
    const clave = claveMes(gasto.fecha);
    totalesPorMes.set(clave, (totalesPorMes.get(clave) ?? 0) + gasto.monto);
  }
  const mesCierre = claveMes(finCiclo);
  const mesesConDatos = [...totalesPorMes.keys()].filter((m) => m <= mesCierre).sort();
  const ultimosMeses = mesesConDatos.slice(-MESES_VENTANA);
  // Ingresos reales del mes (sin reintegros ni movimientos internos), para
  // comparar contra el consumo en "¿Cómo vengo mes a mes?".
  const ingresosPorMes = new Map();
  for (const ingreso of ingresosSerie) {
    const clave = claveMes(ingreso.fecha);
    ingresosPorMes.set(clave, (ingresosPorMes.get(clave) ?? 0) + ingreso.monto);
  }
  const serieMensual = ultimosMeses.map((periodo) => ({
    periodo,
    total: totalesPorMes.get(periodo),
    ingresos: ingresosPorMes.get(periodo) ?? 0,
  }));

  const totalesPorCategoria = new Map();
  for (const gasto of consumo.filter((g) => dentroDelRango(g.fecha, periodoActual))) {
    const categoria = gasto.categoria || 'Sin categoría';
    totalesPorCategoria.set(categoria, (totalesPorCategoria.get(categoria) ?? 0) + gasto.monto);
  }
  const porCategoria = [...totalesPorCategoria.entries()]
    .map(([categoria, total]) => ({ categoria, total }))
    .sort((a, b) => b.total - a.total);

  // Patrimonio (solo en el ciclo actual): lo que tengo menos lo que debo.
  let patrimonio = null;
  if (esActual) {
    const [inversiones, metasHogar, prestamos, ahorros] = await Promise.all([
      valorInversionesDe(usuarioActual),
      misAportesEnMetas(usuarioActual),
      deudaPrestamosDe(usuarioActual),
      totalAhorrosDe(usuarioId),
    ]);
    patrimonio = {
      total: disponible + ahorros + inversiones + metasHogar - deudaTarjetas - prestamos,
      disponible,
      ahorros,
      inversiones,
      metasHogar,
      deudaTarjetas,
      prestamos,
    };
  }

  return {
    ciclo: { indice: indiceCiclo, frecuencia, inicio: periodoActual.inicio, fin: periodoActual.fin },
    patrimonio,
    disponible,
    deudaTarjetas,
    neto: {
      actual: netoActual,
      anterior: netoAnterior,
      variacionPct,
      periodoActualInicio: periodoActual.inicio,
      periodoActualFin: periodoActual.fin,
    },
    compromisosPendientes,
    serieMensual,
    porCategoria,
  };
}

/**
 * Informe "En qué gastas" del ciclo personal: el consumo (con la parte del
 * hogar como "Hogar (tu parte)") por categoría y por día, contra el ciclo
 * anterior hasta la misma altura, con el límite de cada categoría si tiene.
 */
export async function obtenerInformeGastoPersonal(usuarioActual, indiceCiclo = 0) {
  const usuarioId = usuarioActual.id;
  await asegurarInstanciasFijasPersonales(usuarioId);
  const frecuencia = usuarioActual.frecuenciaCicloPersonal;
  const periodo = calcularPeriodoPorIndice(frecuencia, indiceCiclo);
  const anterior = calcularPeriodoPorIndice(frecuencia, indiceCiclo - 1);
  const { hasta, hastaAnterior, enCurso } = cortesDelInforme(periodo, anterior, hoyUTC());

  const [actual, anteriorCompleto, { limites }] = await Promise.all([
    // Lo ya pagado del ciclo cuenta aunque tenga fecha después de hoy (igual
    // que el Neto); la comparación sí va hasta el mismo día del anterior.
    gastosDeConsumo(usuarioId, { gte: periodo.inicio, lte: periodo.fin }),
    // El anterior completo: su acumulado día a día es la línea de referencia
    // de "¿Cómo voy?" (Panel personal → Análisis).
    gastosDeConsumo(usuarioId, { gte: anterior.inicio, lte: anterior.fin }),
    obtenerResumenLimites(usuarioActual, indiceCiclo),
  ]);
  const previo = anteriorCompleto.filter((g) => new Date(g.fecha) <= hastaAnterior);
  const normalizar = (g) => {
    const nombre = g.origen === 'hogar' ? 'Hogar (tu parte)' : g.categoria || 'Sin categoría';
    return { clave: nombre, nombre, monto: g.monto, fecha: g.fecha, descripcion: g.descripcion };
  };
  const mapaLimites = new Map();
  let limiteTotal = null;
  for (const l of limites) {
    const monto = l.actual?.limiteCalculado;
    if (monto == null) continue;
    if (l.tipoObjetivo === 'categoria' && l.categoria) mapaLimites.set(l.categoria, monto);
    else if (l.tipoObjetivo === 'todo_gasto') limiteTotal = monto;
  }
  const informe = armarInforme({
    periodo,
    hasta,
    enCurso,
    items: actual.map(normalizar),
    itemsAnterior: previo.map(normalizar),
    limites: mapaLimites,
    limiteTotal,
  });

  // Acumulado del ciclo anterior completo, por día desde su inicio.
  const DIA_MS = 86400000;
  const diasAnterior = Math.round((anterior.fin - anterior.inicio) / DIA_MS) + 1;
  const porDia = new Array(diasAnterior).fill(0);
  for (const g of anteriorCompleto) {
    const i = Math.round((new Date(g.fecha) - anterior.inicio) / DIA_MS);
    if (i >= 0 && i < diasAnterior) porDia[i] += g.monto;
  }
  let acumulado = 0;
  informe.acumuladoAnterior = porDia.map((m) => (acumulado += m));
  informe.anterior = { inicio: anterior.inicio.toISOString().slice(0, 10), fin: anterior.fin.toISOString().slice(0, 10) };

  // Límites que no son de una categoría (obligatorios, no obligatorios, todo).
  informe.limitesGenerales = limites
    .filter((l) => l.tipoObjetivo !== 'categoria' && l.actual)
    .map((l) => ({
      id: l.id,
      nombre: l.nombre,
      tipoObjetivo: l.tipoObjetivo,
      limite: l.actual.limiteCalculado,
      gastado: l.actual.montoGastado,
      estado: l.actual.estado,
    }));
  return informe;
}
