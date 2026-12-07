import { prisma } from '../config/prisma.js';
import { fechasDeFijo, claveOcurrencia } from './instanciasFijas.js';
import { hoyUTC } from './fechas.js';
import { asegurarCuotasHogar } from './cuentasFijas.js';
import { unaVez } from './revisionesRecientes.js';

/**
 * Genera (si no existen ya) las ocurrencias de cada gasto fijo activo entre
 * su `fechaInicio` y hoy — directamente como filas reales de GastoPersonal,
 * no como una tabla de "instancia" aparte: acá no hay corte que las convierta
 * en gasto real, la fila generada YA ES el gasto (en estado `pagado` si el
 * cobro es automático, `pendiente` si es manual).
 *
 * `skipDuplicates` se apoya en el único (origenConfigId, fecha): el panel
 * personal dispara varias consultas en paralelo que llaman a esto al mismo
 * tiempo, y sin él la segunda en llegar reventaba con un P2002.
 */
export function asegurarGastosFijos(usuarioId) {
  return unaVez(`gastos:${usuarioId}`, () => generarGastosFijos(usuarioId));
}

async function generarGastosFijos(usuarioId) {
  await pagarCuotasAutomaticasVencidas(usuarioId);
  const configs = await prisma.gastoFijoConfig.findMany({ where: { usuarioId, activo: true } });
  if (!configs.length) return;

  const hoy = hoyUTC();
  for (const config of configs) {
    const fechas = fechasDeFijo(config, hoy);

    const existentes = await prisma.gastoPersonal.findMany({
      where: { origenConfigId: config.id },
      select: { fecha: true, fechaOcurrencia: true },
    });
    // Ya existe si hay una ocurrencia en esa fecha (o, en mensual, en ese mes).
    // Una movida de día cuenta por la fecha a la que corresponde.
    const yaExisten = new Set(existentes.map((g) => claveOcurrencia(g.fechaOcurrencia ?? g.fecha, config.frecuencia)));
    const nuevas = fechas.filter((f) => !yaExisten.has(claveOcurrencia(f, config.frecuencia)));
    if (!nuevas.length) continue;

    await prisma.gastoPersonal.createMany({
      data: nuevas.map((fecha) => ({
        usuarioId,
        origenConfigId: config.id,
        monto: config.monto,
        fecha,
        descripcion: config.nombre,
        estado: config.modoCobro === 'automatico' ? 'pagado' : 'pendiente',
        esObligatorio: config.esObligatorio,
        metodoPagoId: config.metodoPagoIdDefault,
        categoriaId: config.categoriaId,
        origen: 'app',
      })),
      skipDuplicates: true,
    });
  }
}

/**
 * Las cuotas de una compra a cuotas personal de cobro automático (tarjeta,
 * débito automático) se crean `pendiente` y pasan solas a `pagado` cuando
 * llega su fecha — mismo patrón perezoso que los fijos (no hay cron).
 */
async function pagarCuotasAutomaticasVencidas(usuarioId) {
  await prisma.gastoPersonal.updateMany({
    where: {
      usuarioId,
      estado: 'pendiente',
      fecha: { lte: hoyUTC() },
      // cuotas automáticas de compras personales y movimientos de caja de
      // pagos del hogar con fecha futura (cuotas automáticas de compras del hogar)
      OR: [{ compra: { modoCobro: 'automatico' } }, { prestamo: { modoCobro: 'automatico' } }, { origen: 'pago_hogar' }],
    },
    data: { estado: 'pagado' },
  });
}

/** Mismo mecanismo que `asegurarGastosFijos`, para ingresos fijos. */
export function asegurarIngresosFijos(usuarioId) {
  return unaVez(`ingresos:${usuarioId}`, () => generarIngresosFijos(usuarioId));
}

async function generarIngresosFijos(usuarioId) {
  const configs = await prisma.ingresoFijoConfig.findMany({ where: { usuarioId, activo: true } });
  if (!configs.length) return;

  const hoy = hoyUTC();
  for (const config of configs) {
    const fechas = fechasDeFijo(config, hoy);

    const existentes = await prisma.ingresoPersonal.findMany({
      where: { origenConfigId: config.id },
      select: { fecha: true, fechaOcurrencia: true },
    });
    // Ya existe si hay una ocurrencia en esa fecha (o, en mensual, en ese mes).
    // Una movida de día cuenta por la fecha a la que corresponde.
    const yaExisten = new Set(existentes.map((i) => claveOcurrencia(i.fechaOcurrencia ?? i.fecha, config.frecuencia)));
    const nuevas = fechas.filter((f) => !yaExisten.has(claveOcurrencia(f, config.frecuencia)));
    if (!nuevas.length) continue;

    await prisma.ingresoPersonal.createMany({
      data: nuevas.map((fecha) => ({
        usuarioId,
        origenConfigId: config.id,
        monto: config.monto,
        fecha,
        descripcion: config.nombre,
        estado: config.modo === 'automatico' ? 'recibido' : 'pendiente',
        categoriaId: config.categoriaId,
        metodoPagoId: config.metodoPagoIdDefault,
        origen: 'app',
      })),
      skipDuplicates: true,
    });
  }
}

/**
 * Asegura gastos e ingresos fijos del usuario. Todo cálculo que lea el
 * período (Resumen, Límites, Ahorros) tiene que llamarlo ANTES de consultar:
 * si no, en la primera carga del panel esos cálculos corrían en paralelo con
 * el listado de gastos y veían el período sin los fijos del día todavía
 * generados — y Límites/Ahorros guardaban ese snapshot incompleto.
 */
export async function asegurarInstanciasFijasPersonales(usuarioId) {
  await asegurarGastosFijos(usuarioId);
  await asegurarPagosAutomaticosHogar(usuarioId);
  await asegurarIngresosFijos(usuarioId);
}

/**
 * Las cuentas fijas del hogar que se pagan solas dejan su movimiento en la
 * caja del responsable: se generan también al mirar el panel personal, no
 * solo al entrar al hogar.
 */
export function asegurarPagosAutomaticosHogar(usuarioId) {
  return unaVez(`hogar:${usuarioId}`, () => generarPagosAutomaticosHogar(usuarioId));
}

async function generarPagosAutomaticosHogar(usuarioId) {
  const usuario = await prisma.usuario.findUnique({ where: { id: usuarioId }, select: { hogarId: true } });
  if (usuario?.hogarId) await asegurarCuotasHogar(usuario.hogarId);
}
