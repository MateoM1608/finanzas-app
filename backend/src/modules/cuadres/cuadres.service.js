import { registrarActividad } from '../../utils/actividadHogar.js';
import { prisma } from '../../config/prisma.js';
import { HttpError } from '../../middleware/errorHandler.js';
import { obtenerOrigenesDetalladosPorLote, origenClave } from '../../utils/cuadreItemOrigen.js';
import { asegurarCuotasHogar } from '../../utils/cuentasFijas.js';
import { hoyUTC } from '../../utils/fechas.js';
import { porDiaDeCobro } from '../../utils/fechaCobroHogar.js';
import { requireHogarId, requirePermisoEdicion as requirePermisoHogar } from '../../utils/permisosHogar.js';

const requirePermisoEdicion = (usuarioActual) => requirePermisoHogar(usuarioActual, 'cuadrar las cuentas del hogar');

/**
 * Cuadre de cuentas del hogar. Sin fechas de corte: el hogar lo inicia
 * cuando quiere y junta todo lo PAGADO y sin cuadrar con fecha ≤ hoy (cuotas
 * de cuentas fijas marcadas como pagadas + gastos variables), sin importar
 * qué tan atrás esté. Lo que se desmarca vuelve a `pagado` y aparece de
 * nuevo en el siguiente cuadre. Mientras está abierto es un borrador que se
 * refresca en cada consulta.
 */

const INCLUDE_CUADRE = {
  items: true,
  balances: { include: { usuario: { select: { id: true, nombre: true } } } },
  creadoPor: { select: { id: true, nombre: true } },
};

async function requireCuadreAbierto(hogarId, cuadreId) {
  const cuadre = await prisma.cuadre.findUnique({ where: { id: cuadreId } });
  if (!cuadre || cuadre.hogarId !== hogarId) {
    throw new HttpError(404, 'Cuadre no encontrado');
  }
  if (cuadre.estado !== 'abierto') {
    throw new HttpError(409, 'Este cuadre ya está cerrado');
  }
  return cuadre;
}

/**
 * Candado del hogar para todo lo que escribe en un cuadre (iniciar, refrescar,
 * marcar, descartar, confirmar): sin él, un miembro que abre el cuadre
 * mientras el otro lo confirma podía dejar gastos `en_cuadre` en un cuadre ya
 * cerrado. Se suelta solo al terminar la transacción.
 */
function bloquearHogar(tx, hogarId) {
  return tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${hogarId}))::text`;
}

/** Dentro de la transacción (ya con el candado): ¿sigue abierto el cuadre? */
async function sigueAbierto(tx, cuadreId) {
  const cuadre = await tx.cuadre.findUnique({ where: { id: cuadreId }, select: { estado: true } });
  return cuadre?.estado === 'abierto';
}

async function requireSigueAbierto(tx, cuadreId) {
  if (!(await sigueAbierto(tx, cuadreId))) {
    throw new HttpError(409, 'Este cuadre ya se cerró o se descartó — actualiza la pantalla');
  }
}

async function actualizarEstadoOrigen(tx, tipoOrigen, origenId, estado) {
  if (tipoOrigen === 'recurrente') {
    await tx.gastoRecurrenteInstancia.update({ where: { id: origenId }, data: { estado } });
  } else {
    await tx.gastoVariablePareja.update({ where: { id: origenId }, data: { estado } });
  }
}

/** Cambia el estado de muchos orígenes con una query por tipo (no una por ítem). */
async function actualizarEstadoOrigenes(tx, items, estado) {
  const ids = (tipo) => items.filter((i) => i.tipoOrigen === tipo).map((i) => i.origenId);
  const recurrentes = ids('recurrente');
  const variables = ids('variable');
  if (recurrentes.length) {
    await tx.gastoRecurrenteInstancia.updateMany({ where: { id: { in: recurrentes } }, data: { estado } });
  }
  if (variables.length) {
    await tx.gastoVariablePareja.updateMany({ where: { id: { in: variables } }, data: { estado } });
  }
}

function ordenarItems(items) {
  return [...items].sort((a, b) => new Date(a.fecha) - new Date(b.fecha));
}

async function enriquecer(cuadres) {
  const mapa = await obtenerOrigenesDetalladosPorLote(cuadres.flatMap((c) => c.items));
  return cuadres.map((cuadre) => ({
    ...cuadre,
    items: ordenarItems(cuadre.items.map((item) => ({ ...item, ...mapa.get(origenClave(item)), monto: item.monto }))),
    // Un borrador lleva el neto de lo marcado, con el mismo cálculo que se
    // usa al confirmar (la pantalla no lo recalcula por su lado).
    ...(cuadre.estado === 'abierto'
      ? { balancesPreview: balancesConNombres(cuadre.items.filter((i) => i.incluido), mapa) }
      : {}),
  }));
}

async function obtenerCuadreEnriquecido(cuadreId) {
  const cuadre = await prisma.cuadre.findUnique({ where: { id: cuadreId }, include: INCLUDE_CUADRE });
  // Pudo descartarse entre la consulta anterior y esta.
  if (!cuadre) return null;
  const [enriquecido] = await enriquecer([cuadre]);
  return enriquecido;
}

/**
 * Lo pagado y sin cuadrar: con `fecha` ≤ hoy es lo que entra a un cuadre; con
 * fecha futura (cuotas automáticas de una compra, cuentas pagadas antes de
 * tiempo) es lo que se puede ADELANTAR.
 */
async function buscarPagadosSinCuadrar(hogarId, filtroFecha) {
  const [cuotas, variables] = await Promise.all([
    prisma.gastoRecurrenteInstancia.findMany({
      where: { concepto: { hogarId }, estado: 'pagado', fecha: filtroFecha },
    }),
    prisma.gastoVariablePareja.findMany({
      // Lo pagado con tarjeta entra cuando la tarjeta lo cobra.
      where: { hogarId, estado: 'pagado', ...porDiaDeCobro(filtroFecha) },
    }),
  ]);
  return { cuotas, variables };
}

/**
 * Refresca un borrador: agrega lo pagado y sin cuadrar que todavía no está
 * en él (preseleccionado) y sincroniza el monto de los ítems con su origen
 * (un gasto desmarcado se puede editar mientras tanto). Los desmarcados en
 * ESTE borrador se quedan desmarcados — no se vuelven a agregar.
 * Devuelve false si el cuadre ya no está abierto (lo cerraron o descartaron).
 */
async function refrescarBorrador(hogarId, cuadreId) {
  const hoy = hoyUTC();
  const existentes = await prisma.cuadreItem.findMany({ where: { cuadreId } });
  const yaEnCuadre = new Set(existentes.map(origenClave));

  const aItems = ({ cuotas, variables }, incluido) => [
    ...cuotas
      .filter((c) => !yaEnCuadre.has(`recurrente:${c.id}`))
      .map((c) => ({ cuadreId, tipoOrigen: 'recurrente', origenId: c.id, monto: c.monto, incluido })),
    ...variables
      .filter((v) => !yaEnCuadre.has(`variable:${v.id}`))
      .map((v) => ({ cuadreId, tipoOrigen: 'variable', origenId: v.id, monto: v.valorTotal, incluido })),
  ];
  // Hasta hoy entra preseleccionado; lo futuro llega desmarcado, para adelantarlo si se quiere.
  const hastaHoy = aItems(await buscarPagadosSinCuadrar(hogarId, { lte: hoy }), true);
  const proximos = aItems(await buscarPagadosSinCuadrar(hogarId, { gt: hoy }), false);
  const nuevos = [...hastaHoy, ...proximos];

  const mapa = await obtenerOrigenesDetalladosPorLote(existentes);
  const desactualizados = existentes.filter((item) => {
    const origen = mapa.get(origenClave(item));
    return origen && origen.monto != null && origen.monto !== item.monto;
  });
  // Un ítem cuyo origen ya no existe o dejó de estar pagado (ej. se deshizo
  // el pago de una cuota desmarcada) sale del borrador.
  const huerfanos = existentes.filter((item) => {
    const origen = mapa.get(origenClave(item));
    return !origen || !['pagado', 'en_cuadre'].includes(origen.estado);
  });

  if (!nuevos.length && !desactualizados.length && !huerfanos.length) return true;

  return prisma.$transaction(async (tx) => {
    await bloquearHogar(tx, hogarId);
    if (!(await sigueAbierto(tx, cuadreId))) return false;
    if (nuevos.length) {
      // Dos consultas a la vez pueden intentar agregar lo mismo.
      await tx.cuadreItem.createMany({ data: nuevos, skipDuplicates: true });
      await actualizarEstadoOrigenes(tx, hastaHoy, 'en_cuadre');
    }
    for (const item of desactualizados) {
      await tx.cuadreItem.update({
        where: { id: item.id },
        data: { monto: mapa.get(origenClave(item)).monto },
      });
    }
    if (huerfanos.length) {
      await tx.cuadreItem.deleteMany({ where: { id: { in: huerfanos.map((h) => h.id) } } });
    }
    return true;
  });
}

export async function listarCuadres(usuarioActual) {
  const hogarId = requireHogarId(usuarioActual);
  const cuadres = await prisma.cuadre.findMany({
    where: { hogarId, estado: 'cerrado' },
    orderBy: [{ fecha: 'desc' }, { cerradoEn: 'desc' }],
    include: INCLUDE_CUADRE,
  });
  return enriquecer(cuadres);
}

export async function obtenerCuadreAbierto(usuarioActual) {
  const hogarId = requireHogarId(usuarioActual);
  const abierto = await prisma.cuadre.findFirst({ where: { hogarId, estado: 'abierto' } });
  if (!abierto) return null;
  await asegurarCuotasHogar(hogarId);
  if (!(await refrescarBorrador(hogarId, abierto.id))) return null;
  return obtenerCuadreEnriquecido(abierto.id);
}

export async function obtenerCuadre(usuarioActual, cuadreId) {
  const hogarId = requireHogarId(usuarioActual);
  const cuadre = await prisma.cuadre.findUnique({ where: { id: cuadreId } });
  if (!cuadre || cuadre.hogarId !== hogarId) {
    throw new HttpError(404, 'Cuadre no encontrado');
  }
  return obtenerCuadreEnriquecido(cuadreId);
}

export async function iniciarCuadre(usuarioActual) {
  const hogarId = requireHogarId(usuarioActual);
  requirePermisoEdicion(usuarioActual);

  const existente = await obtenerCuadreAbierto(usuarioActual);
  if (existente) return { cuadre: existente, motivo: null };

  const { cuotas, variables } = await buscarPagadosSinCuadrar(hogarId, {});
  if (!cuotas.length && !variables.length) {
    return {
      cuadre: null,
      motivo: 'No hay nada pagado pendiente de cuadrar: el hogar está al día',
    };
  }

  // Si los dos inician a la vez, el candado deja pasar uno y el otro
  // encuentra el borrador ya creado (nunca quedan dos abiertos).
  const cuadre = await prisma.$transaction(async (tx) => {
    await bloquearHogar(tx, hogarId);
    const abierto = await tx.cuadre.findFirst({ where: { hogarId, estado: 'abierto' } });
    return abierto ?? tx.cuadre.create({ data: { hogarId, creadoPorUsuarioId: usuarioActual.id } });
  });
  await refrescarBorrador(hogarId, cuadre.id);
  return { cuadre: await obtenerCuadreEnriquecido(cuadre.id), motivo: null };
}

export async function marcarItem(usuarioActual, cuadreId, itemId, incluido) {
  const hogarId = requireHogarId(usuarioActual);
  requirePermisoEdicion(usuarioActual);
  await requireCuadreAbierto(hogarId, cuadreId);

  const item = await prisma.cuadreItem.findUnique({ where: { id: itemId } });
  if (!item || item.cuadreId !== cuadreId) {
    throw new HttpError(404, 'Ítem no encontrado en este cuadre');
  }
  // Con la pantalla desactualizada se podía marcar algo cuyo pago ya se deshizo.
  const origen = (await obtenerOrigenesDetalladosPorLote([item])).get(origenClave(item));
  if (!origen || !['pagado', 'en_cuadre'].includes(origen.estado)) {
    throw new HttpError(409, 'Este gasto ya no está pagado: actualiza la pantalla del cuadre');
  }

  await prisma.$transaction(async (tx) => {
    await bloquearHogar(tx, hogarId);
    await requireSigueAbierto(tx, cuadreId);
    await tx.cuadreItem.update({ where: { id: itemId }, data: { incluido } });
    await actualizarEstadoOrigen(tx, item.tipoOrigen, item.origenId, incluido ? 'en_cuadre' : 'pagado');
  });

  return obtenerCuadreEnriquecido(cuadreId);
}

/** Descarta el borrador: todo lo que tenía vuelve a `pagado`, como si no se hubiera iniciado. */
export async function descartarCuadre(usuarioActual, cuadreId) {
  const hogarId = requireHogarId(usuarioActual);
  requirePermisoEdicion(usuarioActual);
  await requireCuadreAbierto(hogarId, cuadreId);

  await prisma.$transaction(async (tx) => {
    await bloquearHogar(tx, hogarId);
    await requireSigueAbierto(tx, cuadreId);
    const items = await tx.cuadreItem.findMany({ where: { cuadreId } });
    await actualizarEstadoOrigenes(tx, items.filter((i) => i.incluido), 'pagado');
    await tx.cuadreItem.deleteMany({ where: { cuadreId } });
    await tx.cuadre.delete({ where: { id: cuadreId } });
  });
}

function claveMes(fecha) {
  const f = new Date(fecha);
  return `${f.getUTCFullYear()}-${String(f.getUTCMonth() + 1).padStart(2, '0')}`;
}

/**
 * Calcula el neto de lo incluido: positivo = a ese miembro le deben, negativo
 * = debe. Quien pagó un ítem suma su monto; cada miembro resta su parte.
 */
function calcularBalances(itemsIncluidos, mapa) {
  const balance = new Map();
  const sumar = (usuarioId, delta) => balance.set(usuarioId, (balance.get(usuarioId) ?? 0) + delta);
  for (const item of itemsIncluidos) {
    const origen = mapa.get(origenClave(item));
    sumar(origen.pagador.id, item.monto);
    for (const reparto of origen.repartos) {
      sumar(reparto.usuarioId, -reparto.monto);
    }
  }
  return balance;
}

/** `calcularBalances` con el nombre de cada miembro, en la forma `{ usuario: { id, nombre }, balance }`. */
function balancesConNombres(itemsIncluidos, mapa) {
  const completos = itemsIncluidos.filter((item) => mapa.get(origenClave(item))?.pagador);
  const nombres = new Map();
  for (const item of completos) {
    const origen = mapa.get(origenClave(item));
    nombres.set(origen.pagador.id, origen.pagador.nombre);
    for (const reparto of origen.repartos) nombres.set(reparto.usuarioId, reparto.usuario?.nombre);
  }
  const balances = calcularBalances(completos, mapa);
  return [...nombres.entries()].map(([id, nombre]) => ({ usuario: { id, nombre }, balance: balances.get(id) ?? 0 }));
}

/**
 * Confirma el cuadre. Calcula el neto de cada miembro y registra la
 * LIQUIDACIÓN en sus movimientos personales (vista de caja): a quien le
 * deben le entra un reintegro (IngresoPersonal), quien debe paga (GastoPersonal),
 * ambos con origen `liquidacion_hogar`. Quien confirma puede indicar con qué
 * método pagó o recibió el suyo (privado); el de los demás queda sin método.
 *
 * La parte de CONSUMO de cada uno ya no se registra aquí: los informes la
 * calculan desde el hogar en la fecha de cada gasto (utils/consumo.js), y el
 * 100 % que pagó cada quien ya está en sus movimientos (pago_hogar).
 */
export async function confirmarCuadre(usuarioActual, cuadreId, { metodoPagoId } = {}) {
  const hogarId = requireHogarId(usuarioActual);
  requirePermisoEdicion(usuarioActual);
  await requireCuadreAbierto(hogarId, cuadreId);

  if (metodoPagoId) {
    const metodo = await prisma.metodoPagoPersonal.findUnique({ where: { id: metodoPagoId } });
    if (!metodo || metodo.usuarioId !== usuarioActual.id) {
      throw new HttpError(400, 'Método de pago no encontrado');
    }
  }

  // Sin refrescar aquí: se confirma exactamente lo que el hogar revisó. Lo
  // que se haya pagado mientras tanto entra al siguiente cuadre.
  const items = await prisma.cuadreItem.findMany({ where: { cuadreId, incluido: true } });
  if (!items.length) {
    throw new HttpError(409, 'No hay ningún gasto marcado para cuadrar');
  }
  const mapa = await obtenerOrigenesDetalladosPorLote(items);
  for (const item of items) {
    const origen = mapa.get(origenClave(item));
    if (origen?.estado !== 'en_cuadre') {
      throw new HttpError(409, 'El cuadre cambió mientras lo revisabas — vuelve a abrirlo antes de confirmar');
    }
    if (!origen.pagador || !origen.repartos.length) {
      throw new HttpError(409, `"${origen.nombre}" no tiene quién pagó o reparto definido`);
    }
  }

  const fechaCuadre = hoyUTC();
  const balances = calcularBalances(items, mapa);
  const descripcion = `Cuadre del hogar del ${fechaCuadre.toISOString().slice(0, 10)}`;
  const metodoDe = (usuarioId) => (usuarioId === usuarioActual.id ? (metodoPagoId ?? null) : null);

  await prisma.$transaction(async (tx) => {
    await bloquearHogar(tx, hogarId);
    await requireSigueAbierto(tx, cuadreId);
    // Lo marcado no pudo cambiar entre la revisión de arriba y el candado.
    const marcadosAhora = await tx.cuadreItem.findMany({ where: { cuadreId, incluido: true }, select: { id: true } });
    const idsRevisados = new Set(items.map((i) => i.id));
    if (marcadosAhora.length !== idsRevisados.size || marcadosAhora.some((i) => !idsRevisados.has(i.id))) {
      throw new HttpError(409, 'El cuadre cambió mientras lo revisabas — vuelve a abrirlo antes de confirmar');
    }
    await actualizarEstadoOrigenes(tx, items, 'cuadrado');
    await tx.cuadreBalanceMiembro.createMany({
      data: [...balances.entries()].map(([usuarioId, balance]) => ({ cuadreId, usuarioId, balance })),
    });
    for (const [usuarioId, balance] of balances.entries()) {
      if (balance > 0) {
        await tx.ingresoPersonal.create({
          data: {
            usuarioId,
            monto: balance,
            fecha: fechaCuadre,
            descripcion: `${descripcion} (reintegro)`,
            estado: 'recibido',
            metodoPagoId: metodoDe(usuarioId),
            origen: 'liquidacion_hogar',
            origenCuadreId: cuadreId,
          },
        });
      } else if (balance < 0) {
        await tx.gastoPersonal.create({
          data: {
            usuarioId,
            monto: -balance,
            fecha: fechaCuadre,
            descripcion,
            estado: 'pagado',
            esObligatorio: false,
            metodoPagoId: metodoDe(usuarioId),
            origen: 'liquidacion_hogar',
            origenCuadreId: cuadreId,
          },
        });
      }
    }
    // Los desmarcados no forman parte del cuadre cerrado: siguen `pagado` y
    // entran al siguiente.
    await tx.cuadreItem.deleteMany({ where: { cuadreId, incluido: false } });
    await tx.cuadre.update({
      where: { id: cuadreId },
      data: { estado: 'cerrado', fecha: fechaCuadre, cerradoEn: new Date() },
    });
  });

  const cerrado = await obtenerCuadreEnriquecido(cuadreId);
  const total = (cerrado.items ?? []).reduce((acc, i) => acc + (i.monto ?? 0), 0);
  await registrarActividad(usuarioActual, { tipo: 'cuadre', descripcion: 'confirmó un cuadre de cuentas', monto: total, enlace: '/cuadres' });
  return cerrado;
}

/**
 * Saldo en vivo entre los miembros con todo lo pagado y sin cuadrar con
 * fecha ≤ hoy (lo que entraría a un cuadre si se hiciera ahora).
 */
export async function obtenerSaldo(usuarioActual) {
  const hogarId = requireHogarId(usuarioActual);
  const hoy = hoyUTC();
  await asegurarCuotasHogar(hogarId, hoy);

  const [cuotas, variables, miembros] = await Promise.all([
    prisma.gastoRecurrenteInstancia.findMany({
      where: { concepto: { hogarId }, estado: { in: ['pagado', 'en_cuadre'] }, fecha: { lte: hoy } },
      select: { id: true, fecha: true },
    }),
    prisma.gastoVariablePareja.findMany({
      where: { hogarId, estado: { in: ['pagado', 'en_cuadre'] }, ...porDiaDeCobro({ lte: hoy }) },
      select: { id: true, fecha: true },
    }),
    prisma.usuario.findMany({ where: { hogarId }, select: { id: true, nombre: true }, orderBy: { creadoEn: 'asc' } }),
  ]);
  const items = [
    ...cuotas.map((c) => ({ tipoOrigen: 'recurrente', origenId: c.id })),
    ...variables.map((v) => ({ tipoOrigen: 'variable', origenId: v.id })),
  ];
  const mapa = await obtenerOrigenesDetalladosPorLote(items);
  const conMonto = items
    .map((i) => ({ ...i, monto: mapa.get(origenClave(i))?.monto }))
    .filter((i) => i.monto != null && mapa.get(origenClave(i)).pagador);
  const balances = calcularBalances(conMonto, mapa);

  // Lo que pagó cada uno y lo que le tocaba (su parte en los repartos): el
  // balance es la diferencia. El Panel del hogar lo muestra en "Entre nosotros".
  const pagado = new Map();
  const parte = new Map();
  for (const item of conMonto) {
    const origen = mapa.get(origenClave(item));
    pagado.set(origen.pagador.id, (pagado.get(origen.pagador.id) ?? 0) + item.monto);
    for (const r of origen.repartos) parte.set(r.usuarioId, (parte.get(r.usuarioId) ?? 0) + r.monto);
  }
  const fechas = [...cuotas, ...variables].map((x) => x.fecha.getTime());
  const conMontoIds = new Set(conMonto.map((i) => i.origenId));

  return {
    totalSinCuadrar: conMonto.reduce((acc, i) => acc + i.monto, 0),
    cantidadSinCuadrar: conMonto.length,
    // Fecha del gasto sin cuadrar más antiguo ("desde el 6 nov").
    desde: fechas.length && conMontoIds.size ? new Date(Math.min(...fechas)) : null,
    balances: miembros.map((m) => ({
      usuario: m,
      balance: balances.get(m.id) ?? 0,
      pagado: pagado.get(m.id) ?? 0,
      parte: parte.get(m.id) ?? 0,
    })),
  };
}

const MESES_RESUMEN = 6;

/**
 * Resumen para Panel del hogar por MES CALENDARIO según la fecha de cada
 * gasto pagado (cuotas pagadas + gastos variables), sin depender de cuándo
 * se cuadró. Solo meses que tienen movimientos de verdad, los últimos 6.
 */
export async function obtenerResumenHogar(usuarioActual) {
  const hogarId = requireHogarId(usuarioActual);
  const hoy = hoyUTC();
  const desde = new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth() - (MESES_RESUMEN - 1), 1));
  const estadosPagados = ['pagado', 'en_cuadre', 'cuadrado'];

  const [cuotas, variables, ultimoCuadre] = await Promise.all([
    prisma.gastoRecurrenteInstancia.findMany({
      where: { concepto: { hogarId }, estado: { in: estadosPagados }, fecha: { gte: desde, lte: hoy } },
      include: { pagador: { select: { id: true, nombre: true } } },
    }),
    prisma.gastoVariablePareja.findMany({
      where: { hogarId, estado: { in: estadosPagados }, fecha: { gte: desde, lte: hoy } },
      include: { pagador: { select: { id: true, nombre: true } } },
    }),
    prisma.cuadre.findFirst({
      where: { hogarId, estado: 'cerrado' },
      orderBy: { cerradoEn: 'desc' },
      include: { balances: { include: { usuario: { select: { id: true, nombre: true } } } } },
    }),
  ]);

  const porMes = new Map();
  const pagadoPorMiembro = new Map();
  const acumular = (fecha, campo, monto, pagador) => {
    const mes = claveMes(fecha);
    const fila = porMes.get(mes) ?? { periodo: mes, totalCuentasFijas: 0, totalVariables: 0 };
    fila[campo] += monto;
    porMes.set(mes, fila);
    if (pagador) {
      const actual = pagadoPorMiembro.get(pagador.id) ?? { nombre: pagador.nombre, total: 0 };
      actual.total += monto;
      pagadoPorMiembro.set(pagador.id, actual);
    }
  };
  for (const c of cuotas) acumular(c.fecha, 'totalCuentasFijas', c.monto ?? 0, c.pagador);
  for (const v of variables) acumular(v.fecha, 'totalVariables', v.valorTotal, v.pagador);

  return {
    serieMensual: [...porMes.values()].sort((a, b) => a.periodo.localeCompare(b.periodo)),
    pagadoPorMiembro: [...pagadoPorMiembro.values()],
    ultimoCuadre: ultimoCuadre
      ? {
          fecha: ultimoCuadre.fecha,
          balances: ultimoCuadre.balances.map((b) => ({ nombre: b.usuario.nombre, balance: b.balance })),
        }
      : null,
  };
}
