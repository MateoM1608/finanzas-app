import { prisma } from '../../config/prisma.js';
import { HttpError } from '../../middleware/errorHandler.js';
import { hoyUTC } from '../../utils/fechas.js';
import { validarCategoriaHogar } from '../categoriasHogar/categoriasHogar.service.js';
import { requireHogarId, requirePermisoEdicion as requirePermisoHogar } from '../../utils/permisosHogar.js';

const requirePermisoEdicion = (usuarioActual) => requirePermisoHogar(usuarioActual, 'editar las cuentas del hogar');

/**
 * Cuentas fijas del hogar (modelo ConceptoRecurrentePareja): arriendo,
 * internet… con su propio calendario (frecuencia + día(s) + fecha de inicio)
 * y un responsable. Sus cuotas viven en GastoRecurrenteInstancia y se
 * generan perezosamente (utils/cuentasFijas.js) — ver módulo cuentasHogar.
 */

async function validarResponsableDelHogar(hogarId, responsableUsuarioId) {
  if (!responsableUsuarioId) return;
  const pertenece = await prisma.usuario.count({ where: { id: responsableUsuarioId, hogarId } });
  if (!pertenece) {
    throw new HttpError(400, 'El responsable debe ser un miembro de tu hogar');
  }
}

async function requireConceptoDelHogar(hogarId, conceptoId) {
  const concepto = await prisma.conceptoRecurrentePareja.findUnique({ where: { id: conceptoId } });
  if (!concepto || concepto.hogarId !== hogarId) {
    throw new HttpError(404, 'Cuenta no encontrada');
  }
  return concepto;
}

const INCLUDE_CONCEPTO = {
  responsable: { select: { id: true, nombre: true } },
  categoria: { select: { id: true, nombre: true } },
  metodoPagoAutomatico: { select: { id: true, nombre: true, tipo: true } },
};

/**
 * Pago automático: solo en cuentas de monto fijo y con responsable (es quien
 * paga). El método es privado del responsable: solo él lo elige y lo ve. Si
 * cambia el responsable o se apaga el automático, el método se borra.
 */
async function resolverPagoAutomatico(usuarioActual, { pagoAutomatico, tipoMonto, responsableUsuarioId, metodoPagoAutomaticoId, metodoActualId }) {
  if (!pagoAutomatico) return { pagoAutomatico: false, metodoPagoAutomaticoId: null };
  if (tipoMonto !== 'fijo') {
    throw new HttpError(400, 'Solo una cuenta de monto fijo se puede pagar sola: una variable necesita que alguien diga cuánto fue');
  }
  if (!responsableUsuarioId) {
    throw new HttpError(400, 'Elige un responsable: es quien paga la cuenta cuando se paga sola');
  }
  if (metodoPagoAutomaticoId === undefined) {
    return { pagoAutomatico: true, metodoPagoAutomaticoId: metodoActualId ?? null };
  }
  if (metodoPagoAutomaticoId === null) return { pagoAutomatico: true, metodoPagoAutomaticoId: null };
  if (responsableUsuarioId !== usuarioActual.id) {
    throw new HttpError(400, 'Solo el responsable puede elegir con qué cuenta o tarjeta se paga');
  }
  const metodo = await prisma.metodoPagoPersonal.findUnique({ where: { id: metodoPagoAutomaticoId } });
  if (!metodo || metodo.usuarioId !== usuarioActual.id) {
    throw new HttpError(400, 'Método de pago no encontrado');
  }
  return { pagoAutomatico: true, metodoPagoAutomaticoId };
}

/** El método del pago automático solo lo ve el responsable. */
function ocultarMetodoAutomatico(concepto, usuarioActual) {
  if (!concepto || concepto.responsableUsuarioId === usuarioActual.id) return concepto;
  return { ...concepto, metodoPagoAutomatico: null, metodoPagoAutomaticoId: null };
}

function normalizarCalendario(data) {
  return {
    frecuencia: data.frecuencia,
    diaMes: data.frecuencia === 'quincenal' ? (data.diaMes ?? 15) : (data.diaMes ?? null),
    diaMes2: data.frecuencia === 'quincenal' ? (data.diaMes2 ?? null) : null,
  };
}

export async function listarConceptos(usuarioActual) {
  const hogarId = requireHogarId(usuarioActual);
  const conceptos = await prisma.conceptoRecurrentePareja.findMany({
    where: { hogarId },
    include: INCLUDE_CONCEPTO,
    orderBy: { creadoEn: 'asc' },
  });
  return conceptos.map((c) => ocultarMetodoAutomatico(c, usuarioActual));
}

export async function crearConcepto(usuarioActual, data) {
  const hogarId = requireHogarId(usuarioActual);
  requirePermisoEdicion(usuarioActual);
  await validarResponsableDelHogar(hogarId, data.responsableUsuarioId);
  const categoriaId = await validarCategoriaHogar(hogarId, data.categoriaId);
  const automatico = await resolverPagoAutomatico(usuarioActual, {
    pagoAutomatico: data.pagoAutomatico,
    tipoMonto: data.tipoMonto,
    responsableUsuarioId: data.responsableUsuarioId ?? null,
    metodoPagoAutomaticoId: data.metodoPagoAutomaticoId ?? null,
  });

  const creado = await prisma.conceptoRecurrentePareja.create({
    data: {
      hogarId,
      nombre: data.nombre,
      tipoMonto: data.tipoMonto,
      montoDefault: data.tipoMonto === 'fijo' ? data.montoDefault : null,
      responsableUsuarioId: data.responsableUsuarioId ?? null,
      categoriaId,
      fechaInicio: data.fechaInicio,
      ...normalizarCalendario(data),
      ...automatico,
      // Una cuenta nueva automática se viene pagando sola desde su inicio.
      pagoAutomaticoDesde: automatico.pagoAutomatico ? data.fechaInicio : null,
    },
    include: INCLUDE_CONCEPTO,
  });
  return ocultarMetodoAutomatico(creado, usuarioActual);
}

export async function actualizarConcepto(usuarioActual, conceptoId, data) {
  const hogarId = requireHogarId(usuarioActual);
  requirePermisoEdicion(usuarioActual);
  const concepto = await requireConceptoDelHogar(hogarId, conceptoId);
  if (data.responsableUsuarioId !== undefined) {
    await validarResponsableDelHogar(hogarId, data.responsableUsuarioId);
  }

  const tipoMontoFinal = data.tipoMonto ?? concepto.tipoMonto;
  const montoDefaultFinal = data.montoDefault === undefined ? concepto.montoDefault : data.montoDefault;
  if (tipoMontoFinal === 'fijo' && montoDefaultFinal == null) {
    throw new HttpError(400, 'Las cuentas de monto fijo requieren el monto');
  }

  const frecuenciaFinal = data.frecuencia ?? concepto.frecuencia;
  const calendario = normalizarCalendario({
    frecuencia: frecuenciaFinal,
    diaMes: data.diaMes === undefined ? concepto.diaMes : data.diaMes,
    diaMes2: data.diaMes2 === undefined ? concepto.diaMes2 : data.diaMes2,
  });
  if (frecuenciaFinal === 'quincenal' && calendario.diaMes >= (calendario.diaMes2 ?? 31)) {
    throw new HttpError(400, 'En una cuenta quincenal el primer día debe ser antes que el segundo');
  }
  const fechaInicioFinal = data.fechaInicio ?? concepto.fechaInicio;
  const categoriaId =
    data.categoriaId === undefined ? undefined : await validarCategoriaHogar(hogarId, data.categoriaId, concepto.categoriaId);

  const cambiaCalendario =
    calendario.frecuencia !== concepto.frecuencia ||
    calendario.diaMes !== concepto.diaMes ||
    calendario.diaMes2 !== concepto.diaMes2 ||
    new Date(fechaInicioFinal).getTime() !== concepto.fechaInicio.getTime();
  const montoPorCuota = tipoMontoFinal === 'variable' ? null : montoDefaultFinal;

  const responsableFinal = data.responsableUsuarioId === undefined ? concepto.responsableUsuarioId : data.responsableUsuarioId;
  const cambiaResponsable = responsableFinal !== concepto.responsableUsuarioId;
  const automatico = await resolverPagoAutomatico(usuarioActual, {
    pagoAutomatico: data.pagoAutomatico ?? concepto.pagoAutomatico,
    tipoMonto: tipoMontoFinal,
    responsableUsuarioId: responsableFinal,
    metodoPagoAutomaticoId: data.metodoPagoAutomaticoId,
    // El método es del responsable: si cambia de responsable, se borra.
    metodoActualId: cambiaResponsable ? null : concepto.metodoPagoAutomaticoId,
  });
  // Activarlo en una cuenta que ya existe paga sola desde hoy: lo que ya
  // venció sin pagar sigue pendiente, porque no se sabe si se pagó. Lo mismo
  // al reactivar una cuenta desactivada: las cuotas del tiempo en que estuvo
  // apagada no se dan por pagadas solas.
  const seReactiva = data.activo === true && !concepto.activo;
  let pagoAutomaticoDesde = null;
  if (automatico.pagoAutomatico) {
    pagoAutomaticoDesde = concepto.pagoAutomatico && !seReactiva ? concepto.pagoAutomaticoDesde : hoyUTC();
  }

  const resultado = await prisma.$transaction(async (tx) => {
    const actualizado = await tx.conceptoRecurrentePareja.update({
      where: { id: conceptoId },
      data: {
        nombre: data.nombre ?? undefined,
        activo: data.activo ?? undefined,
        tipoMonto: data.tipoMonto ?? undefined,
        montoDefault: montoPorCuota,
        categoriaId,
        responsableUsuarioId:
          data.responsableUsuarioId === undefined ? undefined : data.responsableUsuarioId,
        fechaInicio: fechaInicioFinal,
        ...calendario,
        ...automatico,
        pagoAutomaticoDesde,
      },
      include: INCLUDE_CONCEPTO,
    });

    // Las cuotas que nadie ha pagado todavía siguen a la configuración nueva:
    // si cambió el calendario se borran (se regeneran solas con las fechas
    // nuevas); si no, se les actualiza el monto. Las ya pagadas no se tocan.
    if (cambiaCalendario) {
      await tx.gastoRecurrenteInstancia.deleteMany({ where: { conceptoId, estado: 'por_pagar' } });
    } else {
      await tx.gastoRecurrenteInstancia.updateMany({
        where: { conceptoId, estado: 'por_pagar' },
        data: { monto: montoPorCuota },
      });
    }

    // Desactivar deja de generar cuotas y quita las futuras sin pagar; las ya
    // vencidas sin pagar siguen ahí, porque son una obligación real.
    if (data.activo === false) {
      await tx.gastoRecurrenteInstancia.deleteMany({
        where: { conceptoId, estado: 'por_pagar', fecha: { gt: hoyUTC() } },
      });
    }

    return actualizado;
  });
  return ocultarMetodoAutomatico(resultado, usuarioActual);
}

export async function eliminarConcepto(usuarioActual, conceptoId) {
  const hogarId = requireHogarId(usuarioActual);
  requirePermisoEdicion(usuarioActual);
  await requireConceptoDelHogar(hogarId, conceptoId);

  const conPagos = await prisma.gastoRecurrenteInstancia.count({
    where: { conceptoId, estado: { not: 'por_pagar' } },
  });
  if (conPagos) {
    throw new HttpError(
      409,
      'Esta cuenta ya tiene pagos registrados — desactívala en vez de eliminarla, para no perder ese historial',
    );
  }

  await prisma.$transaction([
    prisma.gastoRecurrenteInstancia.deleteMany({ where: { conceptoId } }),
    prisma.conceptoRecurrentePareja.delete({ where: { id: conceptoId } }),
  ]);
}
