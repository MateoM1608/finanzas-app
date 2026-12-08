import { prisma } from '../../config/prisma.js';
import { HttpError } from '../../middleware/errorHandler.js';
import { aPesos, trmParaDeuda } from '../../utils/dolares.js';
import { hoyUTC } from '../../utils/fechas.js';
import { corteDelMes, moverCorte } from '../../utils/ciclosTarjeta.js';
import { TIPOS_CREDITO, esCredito } from '../../utils/tiposMetodo.js';
import { cuotasHogarSinPagarEnCredito } from '../../utils/cuotasHogarCredito.js';

async function requireMetodoDelUsuario(usuarioId, id) {
  const metodo = await prisma.metodoPagoPersonal.findUnique({ where: { id } });
  if (!metodo || metodo.usuarioId !== usuarioId) {
    throw new HttpError(404, 'Método de pago no encontrado');
  }
  return metodo;
}

// Cuota de una compra a cuotas: personal, o del hogar que el usuario paga con la tarjeta.
const DE_COMPRA = { OR: [{ compraId: { not: null } }, { pagoGastoHogar: { is: { compraId: { not: null } } } }] };
// Cargo suelto: cualquier otro gasto con la tarjeta.
const SUELTO = { compraId: null, OR: [{ pagoGastoHogarId: null }, { pagoGastoHogar: { is: { compraId: null } } }] };
// Compras hechas hasta una fecha (para ciclos pasados).
const compraHasta = (hasta) => ({
  OR: [
    { compra: { is: { fechaCompra: { lte: hasta } } } },
    { compra: { is: { fechaCompra: null } }, fecha: { lte: hasta } },
    { pagoGastoHogar: { is: { compra: { is: { fechaCompra: { lte: hasta } } } } } },
  ],
});

/**
 * Deuda de cada tarjeta de crédito, como la muestra el banco y separada en
 * pesos y en dólares: lo que se ha cargado − los pagos registrados a la
 * tarjeta. Los cargos sueltos (gastos pagados con ella, pagos del hogar,
 * deuda inicial) cuentan en su fecha; una compra a cuotas cuenta entera desde
 * el día de la compra (todas sus cuotas, cobradas o no, con sus intereses),
 * aunque cada cuota baje el Disponible solo cuando se paga la tarjeta. Un
 * cargo o un pago con `montoUsd` va a la parte en dólares (en centavos); los
 * demás, a la de pesos. `pesosDeUsd` es lo que esos dólares costaron en pesos
 * (cargos − pagos), por si no hay tasa para valorarlos.
 * Las cuotas del hogar todavía sin pagar de compras hechas con la tarjeta
 * también son deuda (`cuotasHogarSinPagarEnCredito`).
 * `hasta`: solo lo que había pasado hasta esa fecha (ciclos pasados).
 */
export async function calcularDeudaTarjetasDetalle(usuarioId, hasta = null) {
  const deTarjeta = { usuarioId, metodoPago: { tipo: { in: TIPOS_CREDITO } } };
  const sueltos = { AND: [deTarjeta, { estado: 'pagado' }, SUELTO, ...(hasta ? [{ fecha: { lte: hasta } }] : [])] };
  const cuotas = { AND: [deTarjeta, DE_COMPRA, ...(hasta ? [compraHasta(hasta)] : [])] };
  const pagosW = { usuarioId, estado: 'pagado', origen: 'pago_tarjeta', tarjetaPagadaId: { not: null }, ...(hasta ? { fecha: { lte: hasta } } : {}) };
  const enUsd = { montoUsd: { not: null } };
  const porMetodo = (where, conUsd = false) =>
    prisma.gastoPersonal.groupBy({ by: ['metodoPagoId'], where: conUsd ? { AND: [where, enUsd] } : where, _sum: { monto: true, montoUsd: true } });
  const porTarjetaPagada = (conUsd = false) =>
    prisma.gastoPersonal.groupBy({ by: ['tarjetaPagadaId'], where: conUsd ? { ...pagosW, ...enUsd } : pagosW, _sum: { monto: true, montoUsd: true } });
  const [cargosSueltos, cargosCuotas, pagos, sueltosUsd, cuotasUsd, pagosUsd, hogarSinPagar] = await Promise.all([
    porMetodo(sueltos),
    porMetodo(cuotas),
    porTarjetaPagada(),
    porMetodo(sueltos, true),
    porMetodo(cuotas, true),
    porTarjetaPagada(true),
    cuotasHogarSinPagarEnCredito(usuarioId, { hasta }),
  ]);
  const deuda = new Map();
  const de = (id) => {
    if (!deuda.has(id)) deuda.set(id, { pesos: 0, usd: 0, pesosDeUsd: 0 });
    return deuda.get(id);
  };
  for (const c of [...cargosSueltos, ...cargosCuotas]) de(c.metodoPagoId).pesos += c._sum.monto ?? 0;
  for (const q of hogarSinPagar) de(q.metodoPagoId).pesos += q.monto;
  for (const p of pagos) de(p.tarjetaPagadaId).pesos -= p._sum.monto ?? 0;
  for (const c of [...sueltosUsd, ...cuotasUsd]) {
    const d = de(c.metodoPagoId);
    d.pesos -= c._sum.monto ?? 0;
    d.pesosDeUsd += c._sum.monto ?? 0;
    d.usd += c._sum.montoUsd ?? 0;
  }
  for (const p of pagosUsd) {
    const d = de(p.tarjetaPagadaId);
    d.pesos += p._sum.monto ?? 0;
    d.pesosDeUsd -= p._sum.monto ?? 0;
    d.usd -= p._sum.montoUsd ?? 0;
  }
  return deuda;
}

/** Deuda de una tarjeta en pesos: la parte en pesos + los dólares a la tasa de hoy. */
export function deudaEnPesos(d, trm) {
  if (!d) return 0;
  return d.pesos + (d.usd ? (trm ? aPesos(d.usd, trm) : d.pesosDeUsd) : 0);
}

/** Deuda de cada tarjeta valorada en pesos (los dólares a la TRM de hoy). */
export async function calcularDeudaTarjetas(usuarioId, { hasta = null, trm } = {}) {
  const detalle = await calcularDeudaTarjetasDetalle(usuarioId, hasta);
  // La TRM solo se consulta si alguna tarjeta debe dólares.
  const hayUsd = [...detalle.values()].some((d) => d.usd);
  const tasa = !hayUsd ? null : trm === undefined ? await trmParaDeuda(usuarioId) : trm;
  const deuda = new Map();
  for (const [id, d] of detalle) deuda.set(id, deudaEnPesos(d, tasa));
  return deuda;
}

const DIA = 24 * 60 * 60 * 1000;

/** Día `dia` del mes (`mes` puede pasarse de 0–11); en meses cortos, el último. */
function diaDelMes(anio, mes, dia) {
  const a = anio + Math.floor(mes / 12);
  const m = ((mes % 12) + 12) % 12;
  const ultimo = new Date(Date.UTC(a, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(a, m, Math.min(dia, ultimo)));
}

/**
 * Lo que toca pagar de cada tarjeta con día de pago, como el extracto del
 * banco. La deuda incluye las cuotas futuras de las compras a cuotas; lo que
 * se debe en un día de pago es la deuda menos lo que el banco cobra después:
 * las cuotas con fecha posterior a ese día de pago y, si la tarjeta tiene día
 * de corte, los cargos sueltos posteriores al corte de ese extracto (van al
 * siguiente); sin día de corte, los posteriores al día de pago.
 * - `proximoPago` {fecha, monto, registrado}: el próximo día de pago (hoy o
 *   después). `registrado` si ya hay un pago a la tarjeta después del día de
 *   pago anterior (puede haber sido un pago mínimo).
 * - `atrasado` {fecha, monto} o null: el día de pago anterior ya pasó, quedó
 *   algo por pagar a esa fecha y no se registró ningún pago desde unas
 *   semanas antes de ese día.
 * Devuelve Map tarjetaId → { deuda, detalle, trm, proximoPago, atrasado }.
 */
export async function calcularPagosTarjetas(usuarioId, { hoy = hoyUTC() } = {}) {
  const [tarjetas, detalle] = await Promise.all([
    prisma.metodoPagoPersonal.findMany({ where: { usuarioId, tipo: { in: TIPOS_CREDITO } }, select: { id: true, tipo: true, diaPago: true, diaCorte: true } }),
    calcularDeudaTarjetasDetalle(usuarioId),
  ]);
  const hayUsd = [...detalle.values()].some((d) => d.usd);
  const trm = hayUsd ? await trmParaDeuda(usuarioId) : null;
  // El corte del extracto anterior puede estar hasta dos meses atrás.
  const desde = new Date(hoy.getTime() - 75 * DIA);
  const [posterioresMov, pagos, hogarSinPagar] = await Promise.all([
    // Cargos con fecha reciente o futura: los que pueden quedar después de un día de pago.
    prisma.gastoPersonal.findMany({
      where: {
        AND: [
          { usuarioId, metodoPago: { tipo: { in: TIPOS_CREDITO } }, fecha: { gt: desde } },
          { OR: [DE_COMPRA, { AND: [SUELTO, { estado: 'pagado' }] }] },
        ],
      },
      select: { metodoPagoId: true, fecha: true, monto: true, montoUsd: true, compraId: true, pagoGastoHogar: { select: { compraId: true } } },
    }),
    prisma.gastoPersonal.findMany({
      where: { usuarioId, estado: 'pagado', origen: 'pago_tarjeta', tarjetaPagadaId: { not: null }, fecha: { gte: new Date(hoy.getTime() - 60 * DIA) } },
      select: { tarjetaPagadaId: true, fecha: true },
    }),
    cuotasHogarSinPagarEnCredito(usuarioId),
  ]);
  // Las cuotas del hogar sin pagar cuentan como cuotas de la tarjeta.
  const posteriores = [
    ...posterioresMov,
    ...hogarSinPagar.filter((q) => q.fecha > desde).map((q) => ({ metodoPagoId: q.metodoPagoId, fecha: q.fecha, monto: q.monto, montoUsd: null, compraId: q.compraId })),
  ];
  const valor = (c) => (c.montoUsd != null && trm ? aPesos(c.montoUsd, trm) : c.monto);

  const res = new Map();
  for (const t of tarjetas) {
    const d = detalle.get(t.id) ?? { pesos: 0, usd: 0, pesosDeUsd: 0 };
    const deuda = deudaEnPesos(d, trm);
    const item = { deuda, detalle: d, trm: d.usd ? trm : null, proximoPago: null, atrasado: null };
    // En un crédito de almacén, las cuotas del hogar se pagan con "Lo pagué"
    // en el Hogar (desde una cuenta): van en lo que se debe, pero aparte
    // (`delHogar`), sin avisar ni marcar atrasado el crédito por ellas.
    const delHogarAl = (pago) =>
      t.tipo === 'credito_almacen'
        ? hogarSinPagar.filter((q) => q.metodoPagoId === t.id && q.fecha <= pago).reduce((acc, q) => acc + q.monto, 0)
        : 0;
    res.set(t.id, item);
    if (!t.diaPago) continue;
    let proximo = diaDelMes(hoy.getUTCFullYear(), hoy.getUTCMonth(), t.diaPago);
    let anterior = diaDelMes(hoy.getUTCFullYear(), hoy.getUTCMonth() - 1, t.diaPago);
    if (proximo < hoy) {
      anterior = proximo;
      proximo = diaDelMes(hoy.getUTCFullYear(), hoy.getUTCMonth() + 1, t.diaPago);
    }
    // Corte del extracto que se paga ese día: el último corte antes del pago.
    const corteDe = (pago) => {
      if (!t.diaCorte) return pago;
      const corte = corteDelMes(pago, t.diaCorte);
      return corte < pago ? corte : moverCorte(corte, -1, t.diaCorte);
    };
    const debidoAl = (pago) => {
      const corte = corteDe(pago);
      const despues = posteriores.filter((c) => {
        if (c.metodoPagoId !== t.id) return false;
        const esCuota = c.compraId || c.pagoGastoHogar?.compraId;
        return c.fecha > (esCuota ? pago : corte);
      });
      return Math.max(0, deuda - despues.reduce((acc, c) => acc + valor(c), 0));
    };
    const pagosTarjeta = pagos.filter((p) => p.tarjetaPagadaId === t.id);
    const montoProximo = debidoAl(proximo);
    item.proximoPago = {
      fecha: proximo,
      monto: montoProximo,
      delHogar: Math.min(montoProximo, delHogarAl(proximo)),
      registrado: pagosTarjeta.some((p) => p.fecha > anterior),
    };
    const montoAnterior = Math.max(0, debidoAl(anterior) - delHogarAl(anterior));
    const pagoAnterior = pagosTarjeta.some((p) => p.fecha >= new Date(anterior.getTime() - 25 * DIA));
    if (montoAnterior > 0 && !pagoAnterior) item.atrasado = { fecha: anterior, monto: montoAnterior };
  }
  return res;
}

/**
 * Punto de partida de cada método: el saldo con que se empezó a usar la app
 * en una cuenta (IngresoPersonal origen saldo_inicial: sube el Disponible sin
 * ser ingreso real) o la deuda que ya traía una tarjeta de crédito
 * (GastoPersonal origen saldo_inicial con la tarjeta: sube su deuda sin ser
 * consumo). Uno por método; una tarjeta puede traer además una deuda
 * inicial en dólares (otra fila, con montoUsd y la tasa del día).
 */
async function saldosIniciales(usuarioId, metodoPagoId) {
  const where = { usuarioId, origen: 'saldo_inicial', ...(metodoPagoId ? { metodoPagoId } : {}) };
  const [ingresos, gastos] = await Promise.all([
    prisma.ingresoPersonal.findMany({ where, select: { metodoPagoId: true, monto: true, fecha: true } }),
    prisma.gastoPersonal.findMany({ where, select: { metodoPagoId: true, monto: true, fecha: true, montoUsd: true, trm: true } }),
  ]);
  const mapa = new Map();
  for (const s of [...ingresos, ...gastos]) {
    const actual = mapa.get(s.metodoPagoId) ?? { monto: 0, fecha: s.fecha, montoUsd: null, trm: null };
    if (s.montoUsd) {
      actual.montoUsd = s.montoUsd;
      actual.trm = s.trm;
    } else {
      actual.monto = s.monto;
    }
    actual.fecha = s.fecha;
    mapa.set(s.metodoPagoId, actual);
  }
  return mapa;
}

const publico = (s) => (s ? { monto: s.monto, fecha: s.fecha, montoUsd: s.montoUsd, trm: s.trm } : null);

/**
 * Métodos del usuario. Cada tarjeta trae su deuda: `deuda` (todo en pesos,
 * los dólares a la TRM de hoy), `deudaPesos`, `deudaUsd` (centavos) y, si
 * tiene cupo, `cupoDisponible` (el cupo es uno solo, en pesos: lo consumen
 * las dos partes). `trmDeuda` es la tasa usada (null si no hubo).
 * `proximoPago` y `pagoAtrasado`: ver calcularPagosTarjetas.
 */
/**
 * Lo que entró y salió sin cuenta asignada (caja): la suma de los saldos de
 * las cuentas más esto es el Disponible. Tarjetas y cuentas lo muestra
 * aparte para que cuadre.
 */
export async function saldoSinCuenta(usuarioActual) {
  const usuarioId = usuarioActual.id;
  const [entro, salio] = await Promise.all([
    prisma.ingresoPersonal.aggregate({ where: { usuarioId, estado: 'recibido', metodoPagoId: null }, _sum: { monto: true } }),
    prisma.gastoPersonal.aggregate({ where: { usuarioId, estado: 'pagado', metodoPagoId: null }, _sum: { monto: true } }),
  ]);
  return (entro._sum.monto ?? 0) - (salio._sum.monto ?? 0);
}

export async function listarMetodosPago(usuarioActual) {
  const usuarioId = usuarioActual.id;
  const [metodos, pagos, iniciales, entradas, salidas] = await Promise.all([
    prisma.metodoPagoPersonal.findMany({ where: { usuarioId }, orderBy: { nombre: 'asc' } }),
    calcularPagosTarjetas(usuarioId),
    saldosIniciales(usuarioId),
    // Saldo de cada cuenta (caja): lo que entró menos lo que salió por ella.
    // La suma de las cuentas (más lo registrado sin cuenta) es el Disponible.
    prisma.ingresoPersonal.groupBy({ by: ['metodoPagoId'], where: { usuarioId, estado: 'recibido' }, _sum: { monto: true } }),
    prisma.gastoPersonal.groupBy({ by: ['metodoPagoId'], where: { usuarioId, estado: 'pagado' }, _sum: { monto: true } }),
  ]);
  const sumaDe = (filas) => new Map(filas.map((f) => [f.metodoPagoId, f._sum.monto ?? 0]));
  const entro = sumaDe(entradas);
  const salio = sumaDe(salidas);
  return metodos.map((m) => {
    if (!esCredito(m.tipo)) {
      return { ...m, saldoInicial: publico(iniciales.get(m.id)), saldo: (entro.get(m.id) ?? 0) - (salio.get(m.id) ?? 0) };
    }
    const p = pagos.get(m.id);
    const d = p?.detalle ?? { pesos: 0, usd: 0 };
    const deuda = p?.deuda ?? 0;
    return {
      ...m,
      saldoInicial: publico(iniciales.get(m.id)),
      deuda,
      deudaPesos: d.pesos,
      deudaUsd: d.usd,
      trmDeuda: p?.trm ?? null,
      cupoDisponible: m.cupo ? m.cupo - deuda : null,
      proximoPago: p?.proximoPago ?? null,
      pagoAtrasado: p?.atrasado ?? null,
    };
  });
}

/**
 * Guarda (o quita, con monto 0) el punto de partida de un método. En una
 * tarjeta de crédito es lo que se debe hoy sin las cuotas que todavía no se
 * cobran (esas van en su compra a cuotas en curso). Un crédito de almacén no
 * lleva: sus compras se registran como compras a cuotas en curso.
 */
const errorSaldoAlmacen = () =>
  new HttpError(400, 'Un crédito de almacén no lleva saldo inicial: registra lo que debes como una compra a cuotas en curso');

export async function guardarSaldoInicial(usuarioActual, metodoId, { monto, fecha, montoUsd = null, trm = null }) {
  const usuarioId = usuarioActual.id;
  const metodo = await requireMetodoDelUsuario(usuarioId, metodoId);
  const actuales = await Promise.all([
    prisma.ingresoPersonal.findMany({ where: { usuarioId, metodoPagoId: metodoId, origen: 'saldo_inicial' }, select: { id: true } }),
    prisma.gastoPersonal.findMany({ where: { usuarioId, metodoPagoId: metodoId, origen: 'saldo_inicial' }, select: { id: true } }),
  ]);
  if ((monto > 0 || montoUsd > 0) && metodo.tipo === 'credito_almacen') throw errorSaldoAlmacen();
  const esTarjeta = metodo.tipo === 'tarjeta_credito';
  if (montoUsd > 0 && !esTarjeta) throw new HttpError(400, 'Solo una tarjeta de crédito lleva deuda en dólares');
  if (montoUsd > 0 && !trm) throw new HttpError(400, 'Escribe la tasa de cambio de la deuda en dólares');
  await prisma.$transaction(async (tx) => {
    await tx.ingresoPersonal.deleteMany({ where: { id: { in: actuales[0].map((x) => x.id) } } });
    await tx.gastoPersonal.deleteMany({ where: { id: { in: actuales[1].map((x) => x.id) } } });
    const comun = { usuarioId, metodoPagoId: metodoId, monto, fecha, origen: 'saldo_inicial' };
    if (esTarjeta && montoUsd > 0) {
      await tx.gastoPersonal.create({
        data: {
          ...comun,
          monto: aPesos(montoUsd, trm),
          montoUsd,
          trm,
          descripcion: `Deuda inicial en dólares de ${metodo.nombre}`,
          estado: 'pagado',
          esObligatorio: false,
        },
      });
    }
    if (!monto) return;
    if (esTarjeta) {
      await tx.gastoPersonal.create({
        data: { ...comun, descripcion: `Deuda inicial de ${metodo.nombre}`, estado: 'pagado', esObligatorio: false },
      });
    } else {
      await tx.ingresoPersonal.create({
        data: { ...comun, descripcion: `Saldo inicial de ${metodo.nombre}`, estado: 'recibido' },
      });
    }
  });
  return publico((await saldosIniciales(usuarioId, metodoId)).get(metodoId));
}

/**
 * Registra el pago de una tarjeta de crédito: un movimiento (origen
 * pago_tarjeta) que SÍ baja el Disponible, desde la cuenta con que se pagó.
 * No es consumo (las compras ya contaron al hacerse). Pago de la parte en
 * dólares: `montoUsd` son los US$ que cubre (centavos) y `monto` los pesos
 * que costó (la tasa queda guardada); la diferencia de cambio no es consumo.
 */
export async function registrarPagoTarjeta(usuarioActual, tarjetaId, data) {
  const tarjeta = await requireMetodoDelUsuario(usuarioActual.id, tarjetaId);
  if (!esCredito(tarjeta.tipo)) {
    throw new HttpError(400, 'Solo se registran pagos de una tarjeta o un crédito');
  }
  if (data.metodoPagoId) {
    const desde = await requireMetodoDelUsuario(usuarioActual.id, data.metodoPagoId);
    if (esCredito(desde.tipo)) {
      throw new HttpError(400, 'Un crédito no se paga con otra tarjeta o crédito: elige una cuenta');
    }
  }
  return prisma.gastoPersonal.create({
    data: {
      usuarioId: usuarioActual.id,
      monto: data.monto,
      fecha: data.fecha,
      descripcion: `Pago de ${tarjeta.nombre}`,
      estado: 'pagado',
      esObligatorio: false,
      metodoPagoId: data.metodoPagoId ?? null,
      tarjetaPagadaId: tarjetaId,
      origen: 'pago_tarjeta',
      ...(data.montoUsd ? { montoUsd: data.montoUsd, trm: Math.round((data.monto * 10000) / data.montoUsd) / 100 } : {}),
    },
  });
}

/**
 * Los datos de tarjeta (corte, pago, cupo, últimos 4) solo aplican a tarjeta
 * de crédito y crédito de almacén; para los demás tipos se limpian.
 */
function datosMetodo(data, actual = {}) {
  const tipo = data.tipo ?? actual.tipo ?? 'otro';
  const esCredito = tipo === 'tarjeta_credito' || tipo === 'credito_almacen';
  const valor = (campo) => (data[campo] === undefined ? (actual[campo] ?? null) : data[campo]);
  return {
    nombre: data.nombre ?? actual.nombre,
    tipo,
    ultimos4: tipo === 'tarjeta_credito' || tipo === 'debito' ? valor('ultimos4') : null,
    // El efectivo no tiene banco; la franquicia solo va en tarjetas (crédito o débito).
    entidad: tipo === 'efectivo' ? null : valor('entidad'),
    franquicia: tipo === 'tarjeta_credito' || tipo === 'debito' ? valor('franquicia') : null,
    diaCorte: tipo === 'tarjeta_credito' ? valor('diaCorte') : null,
    diaPago: esCredito ? valor('diaPago') : null,
    cupo: esCredito ? valor('cupo') : null,
    tasaMensual: esCredito ? (data.tasaMensual ?? actual.tasaMensual ?? 0) : 0,
    sistemaInteres: data.sistemaInteres ?? actual.sistemaInteres ?? 'capital_fijo',
  };
}

export async function crearMetodoPago(usuarioActual, data) {
  // Se valida antes de crear, para no dejar la cuenta creada si el saldo no aplica.
  if ((data.saldoInicial?.monto > 0 || data.saldoInicial?.montoUsd > 0) && data.tipo === 'credito_almacen') throw errorSaldoAlmacen();
  const metodo = await prisma.metodoPagoPersonal.create({
    data: { usuarioId: usuarioActual.id, ...datosMetodo(data) },
  });
  if (data.saldoInicial?.monto || data.saldoInicial?.montoUsd) {
    return { ...metodo, saldoInicial: await guardarSaldoInicial(usuarioActual, metodo.id, data.saldoInicial) };
  }
  return { ...metodo, saldoInicial: null };
}

export async function actualizarMetodoPago(usuarioActual, id, data) {
  const actual = await requireMetodoDelUsuario(usuarioActual.id, id);
  const metodo = await prisma.metodoPagoPersonal.update({ where: { id }, data: datosMetodo(data, actual) });
  // Si cambia de cuenta a tarjeta (o al revés), el punto de partida cambia de
  // sentido (saldo ↔ deuda): se vuelve a guardar con el tipo nuevo.
  const inicial = (await saldosIniciales(usuarioActual.id, id)).get(id);
  const eraTarjeta = actual.tipo === 'tarjeta_credito';
  const esTarjeta = metodo.tipo === 'tarjeta_credito';
  if (inicial && (eraTarjeta !== esTarjeta || metodo.tipo === 'credito_almacen')) {
    // Los dólares solo quedan si sigue siendo tarjeta (una cuenta no los lleva).
    await guardarSaldoInicial(usuarioActual, id, {
      monto: metodo.tipo === 'credito_almacen' ? 0 : inicial.monto,
      fecha: inicial.fecha,
      montoUsd: esTarjeta ? inicial.montoUsd : null,
      trm: inicial.trm,
    });
  }
  return { ...metodo, saldoInicial: publico((await saldosIniciales(usuarioActual.id, id)).get(id)) };
}

export async function eliminarMetodoPago(usuarioActual, id) {
  await requireMetodoDelUsuario(usuarioActual.id, id);
  // El punto de partida no cuenta como uso: se borra con el método.
  const sinOtrosMovimientos = { origen: { not: 'saldo_inicial' } };

  const [gastos, ingresos, gastosFijos, compras, comprasHogar, extractos, prestamos, movsAhorro] = await Promise.all([
    prisma.gastoPersonal.count({ where: { metodoPagoId: id, ...sinOtrosMovimientos } }),
    prisma.ingresoPersonal.count({ where: { metodoPagoId: id, ...sinOtrosMovimientos } }),
    prisma.gastoFijoConfig.count({ where: { metodoPagoIdDefault: id } }),
    prisma.compraCuotasPersonal.count({ where: { metodoPagoId: id } }),
    prisma.compraCuotasHogar.count({ where: { metodoPagoId: id } }),
    prisma.extractoTarjeta.count({ where: { metodoPagoId: id } }),
    prisma.prestamo.count({ where: { metodoPagoId: id } }),
    Promise.all([
      prisma.inversionMovimiento.count({ where: { metodoPagoId: id } }),
      prisma.metaHogarMovimiento.count({ where: { metodoPagoId: id } }),
      prisma.ahorroTransaccion.count({ where: { metodoPagoId: id } }),
    ]).then(([a, b, c]) => a + b + c),
  ]);
  if (gastos || ingresos || gastosFijos || compras || comprasHogar || extractos || prestamos || movsAhorro) {
    throw new HttpError(409, 'Este método de pago ya está en uso — no se puede eliminar');
  }

  await prisma.$transaction([
    prisma.ingresoPersonal.deleteMany({ where: { metodoPagoId: id, origen: 'saldo_inicial' } }),
    prisma.gastoPersonal.deleteMany({ where: { metodoPagoId: id, origen: 'saldo_inicial' } }),
    prisma.metodoPagoPersonal.delete({ where: { id } }),
  ]);
}
