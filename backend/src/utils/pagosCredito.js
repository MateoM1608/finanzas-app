import { prisma } from '../config/prisma.js';
import { aPesos, trmParaDeuda } from './dolares.js';
import { corteQueIncluye, pagoDeCorte } from './ciclosTarjeta.js';
import { TIPOS_CREDITO } from './tiposMetodo.js';
import { cuotasHogarSinPagarEnCredito } from './cuotasHogarCredito.js';

const DIA = 24 * 60 * 60 * 1000;

/**
 * Día en que se paga un cargo a una tarjeta o crédito (como el extracto):
 * - una cuota, el primer día de pago en su fecha o después;
 * - un cargo suelto, el día de pago del extracto en que entra (el primer
 *   corte en su fecha o después); sin día de corte, como una cuota;
 * - sin día de pago, su propia fecha.
 */
export function diaDePagoDeCargo(fecha, metodo, esCuota) {
  if (!metodo.diaPago) return new Date(fecha);
  if (esCuota || !metodo.diaCorte) return corteQueIncluye(fecha, metodo.diaPago);
  return pagoDeCorte(corteQueIncluye(fecha, metodo.diaCorte), metodo.diaPago);
}

/**
 * Lo que toca pagarle a cada tarjeta o crédito (Addi…) en cada día de pago,
 * para "Mis próximos meses". Junta todos los cargos con el crédito (los que
 * ya existen, en cualquier estado, las cuotas del hogar todavía sin pagar de
 * compras hechas con el crédito, y los `extras` todavía no generados, como
 * las ocurrencias futuras de un fijo con tarjeta), los agrupa por día de pago
 * y les descuenta los pagos registrados, empezando por los más viejos. Lo que
 * quede de un día de pago anterior a `hoy`:
 * - si se registró algún pago para ese extracto (desde unas semanas antes de
 *   su día de pago), se pagó en parte: lo que faltó pasa al siguiente pago,
 *   como lo cobra el banco (igual que Tarjetas y cuentas, que no lo marca
 *   atrasado);
 * - sin día de pago (un crédito al que no se le ha puesto), no se sabe cuándo
 *   vence: va al mes actual sin marcarlo atrasado (`sinDiaDePago`);
 * - si no, sale como atrasado en el mes actual.
 *
 * `extras`: [{ metodoPagoId, fecha, monto, nombre }].
 * Devuelve { pagos: [{ metodoId, nombre, fecha, monto, yaPagado, atrasado, sinDiaDePago, partes }],
 *   gastosEnCredito: Set de ids de GastoPersonal ya contados en un pago,
 *   hogarEnCredito: Set de ids de gastos y cuotas del hogar que el usuario
 *   pagó con un crédito (su pago ya va completo en el del crédito) }.
 */
export async function pagosDeCreditos(usuarioId, { hoy, hasta, extras = [] }) {
  const metodos = await prisma.metodoPagoPersonal.findMany({
    where: { usuarioId, tipo: { in: TIPOS_CREDITO } },
    select: { id: true, nombre: true, diaCorte: true, diaPago: true },
  });
  const metodosCredito = new Map(metodos.map((m) => [m.id, m]));
  if (!metodos.length) return { pagos: [], gastosEnCredito: new Set(), hogarEnCredito: new Set() };

  const [cargos, abonos, hogarSinPagar] = await Promise.all([
    prisma.gastoPersonal.findMany({
      where: { usuarioId, metodoPagoId: { in: [...metodosCredito.keys()] }, origen: { not: 'pago_tarjeta' } },
      select: {
        id: true,
        metodoPagoId: true,
        fecha: true,
        monto: true,
        montoUsd: true,
        descripcion: true,
        compraId: true,
        numeroCuota: true,
        pagoGastoHogarId: true,
        pagoCuotaHogarId: true,
        pagoGastoHogar: { select: { compraId: true } },
      },
    }),
    prisma.gastoPersonal.findMany({
      where: { usuarioId, estado: 'pagado', origen: 'pago_tarjeta', tarjetaPagadaId: { in: [...metodosCredito.keys()] } },
      select: { tarjetaPagadaId: true, fecha: true, monto: true, montoUsd: true },
    }),
    cuotasHogarSinPagarEnCredito(usuarioId),
  ]);
  const hayUsd = cargos.some((c) => c.montoUsd) || abonos.some((a) => a.montoUsd);
  const trm = hayUsd ? await trmParaDeuda(usuarioId) : null;
  const valor = (x) => (x.montoUsd != null && trm ? aPesos(x.montoUsd, trm) : x.monto);

  // metodoId → Map(díaDePago ISO → { fecha, monto, partes })
  const porMetodo = new Map();
  const agregar = (metodoId, fecha, monto, nombre, esCuota) => {
    const metodo = metodosCredito.get(metodoId);
    const dia = diaDePagoDeCargo(fecha, metodo, esCuota);
    if (!porMetodo.has(metodoId)) porMetodo.set(metodoId, new Map());
    const dias = porMetodo.get(metodoId);
    const clave = dia.toISOString().slice(0, 10);
    const pago = dias.get(clave) ?? { fecha: dia, monto: 0, partes: [] };
    pago.monto += monto;
    pago.partes.push({ nombre, fecha, monto });
    dias.set(clave, pago);
  };
  const gastosEnCredito = new Set();
  const hogarEnCredito = new Set();
  for (const c of cargos) {
    gastosEnCredito.add(c.id);
    if (c.pagoGastoHogarId) hogarEnCredito.add(c.pagoGastoHogarId);
    if (c.pagoCuotaHogarId) hogarEnCredito.add(c.pagoCuotaHogarId);
    agregar(c.metodoPagoId, c.fecha, valor(c), c.descripcion || 'Compra', Boolean(c.compraId || c.pagoGastoHogar?.compraId));
  }
  for (const q of hogarSinPagar) {
    hogarEnCredito.add(q.id);
    agregar(q.metodoPagoId, q.fecha, q.monto, `${q.item} (${q.numeroCuota}/${q.compra.numeroCuotas})`, true);
  }
  for (const e of extras) agregar(e.metodoPagoId, e.fecha, e.monto, e.nombre, false);

  const abonado = new Map();
  for (const a of abonos) abonado.set(a.tarjetaPagadaId, (abonado.get(a.tarjetaPagadaId) ?? 0) + valor(a));

  const pagos = [];
  for (const [metodoId, dias] of porMetodo) {
    const metodo = metodosCredito.get(metodoId);
    let disponible = abonado.get(metodoId) ?? 0;
    const fechasPagos = abonos.filter((a) => a.tarjetaPagadaId === metodoId).map((a) => a.fecha);
    const conPagoPara = (dia) => fechasPagos.some((f) => f >= new Date(dia.getTime() - 25 * DIA));
    const vencido = (tipo) => ({ metodoId, nombre: metodo.nombre, fecha: hoy, monto: 0, yaPagado: 0, atrasado: tipo === 'atrasado', sinDiaDePago: tipo === 'sinDia', partes: [] });
    let atrasado = null;
    let sinDia = null;
    let arrastre = null; // lo que faltó de un extracto pagado en parte: va al siguiente pago
    const sumarA = (destino, falta, cubierto, partes) => {
      destino.monto += falta;
      destino.yaPagado += cubierto;
      destino.partes.push(...partes);
    };
    for (const pago of [...dias.values()].sort((a, b) => a.fecha - b.fecha)) {
      // Lo ya pagado cubre primero los extractos más viejos.
      const cubierto = Math.min(disponible, pago.monto);
      disponible -= cubierto;
      const falta = pago.monto - cubierto;
      const partes = pago.partes.sort((a, b) => new Date(a.fecha) - new Date(b.fecha));
      if (pago.fecha < hoy) {
        if (falta <= 0) continue;
        if (!metodo.diaPago) sumarA((sinDia ??= vencido('sinDia')), falta, cubierto, partes);
        else if (conPagoPara(pago.fecha)) {
          arrastre ??= { monto: 0, partes: [] };
          arrastre.monto += falta;
          arrastre.partes.push({ nombre: `Lo que faltó del pago del ${pago.fecha.toISOString().slice(0, 10)}`, fecha: pago.fecha, monto: falta });
        } else sumarA((atrasado ??= vencido('atrasado')), falta, cubierto, partes);
        continue;
      }
      const conArrastre = arrastre ? falta + arrastre.monto : falta;
      if (conArrastre > 0 && pago.fecha <= hasta) {
        pagos.push({
          metodoId,
          nombre: metodo.nombre,
          fecha: pago.fecha,
          monto: conArrastre,
          yaPagado: cubierto,
          atrasado: false,
          partes: [...(arrastre?.partes ?? []), ...partes],
        });
      }
      arrastre = null;
    }
    // Lo que faltó y no hay un pago siguiente con cargos: va al próximo día de pago.
    if (arrastre) {
      const proximo = corteQueIncluye(hoy, metodo.diaPago);
      if (proximo <= hasta) pagos.push({ metodoId, nombre: metodo.nombre, fecha: proximo, monto: arrastre.monto, yaPagado: 0, atrasado: false, partes: arrastre.partes });
    }
    if (atrasado) pagos.push(atrasado);
    if (sinDia) pagos.push(sinDia);
  }
  return { pagos, gastosEnCredito, hogarEnCredito };
}
