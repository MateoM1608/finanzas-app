import { validarReferenciasPropias } from '../../utils/pertenencia.js';
import { prisma } from '../../config/prisma.js';
import { HttpError } from '../../middleware/errorHandler.js';
import { datosEdicionFijo, fechasDeFijo, claveOcurrencia } from '../../utils/instanciasFijas.js';
import { hoyUTC } from '../../utils/fechas.js';

async function requireConfigDelUsuario(usuarioId, id) {
  const config = await prisma.gastoFijoConfig.findUnique({ where: { id } });
  if (!config || config.usuarioId !== usuarioId) {
    throw new HttpError(404, 'Gasto fijo no encontrado');
  }
  return config;
}

export function listarGastosFijos(usuarioActual) {
  return prisma.gastoFijoConfig.findMany({
    where: { usuarioId: usuarioActual.id },
    orderBy: { creadoEn: 'asc' },
  });
}

export async function crearGastoFijo(usuarioActual, data) {
  await validarReferenciasPropias(usuarioActual.id, data);
  return prisma.gastoFijoConfig.create({
    data: { ...data, usuarioId: usuarioActual.id },
  });
}

export async function actualizarGastoFijo(usuarioActual, id, data) {
  await validarReferenciasPropias(usuarioActual.id, data);
  const actual = await requireConfigDelUsuario(usuarioActual.id, id);
  // Al reactivarlo o cambiarle la frecuencia solo se generan ocurrencias
  // desde hoy (o la fecha que se elija), no las del tiempo en que estuvo apagado.
  return prisma.gastoFijoConfig.update({ where: { id }, data: datosEdicionFijo(actual, data, hoyUTC()) });
}

export async function eliminarGastoFijo(usuarioActual, id) {
  await requireConfigDelUsuario(usuarioActual.id, id);

  const tieneInstancias = await prisma.gastoPersonal.count({ where: { origenConfigId: id } });
  if (tieneInstancias) {
    throw new HttpError(
      409,
      'Este gasto fijo ya generó ocurrencias — desactívalo en vez de eliminarlo, para no perder ese historial',
    );
  }

  await prisma.gastoFijoConfig.delete({ where: { id } });
}

/**
 * Crea ya (pendiente) la ocurrencia de un fijo manual que todavía no llega,
 * para pagarla por adelantado desde "Para pagar". Queda igual a la que se
 * generaría sola en su fecha, así que después no se repite. Si ya existe,
 * devuelve esa.
 */
export async function crearOcurrenciaFijo(usuarioActual, id, fecha) {
  const config = await requireConfigDelUsuario(usuarioActual.id, id);
  if (!config.activo || config.modoCobro !== 'manual') {
    throw new HttpError(409, 'Solo se adelanta un gasto fijo activo que se paga a mano');
  }
  const dia = new Date(fecha);
  if (!fechasDeFijo(config, dia).some((f) => f.getTime() === dia.getTime())) {
    throw new HttpError(400, 'Esa fecha no corresponde al calendario de este gasto fijo');
  }
  const clave = claveOcurrencia(dia, config.frecuencia);
  const existentes = await prisma.gastoPersonal.findMany({ where: { origenConfigId: config.id } });
  const existente = existentes.find((g) => claveOcurrencia(g.fechaOcurrencia ?? g.fecha, config.frecuencia) === clave);
  if (existente) return existente;
  return prisma.gastoPersonal.create({
    data: {
      usuarioId: usuarioActual.id,
      origenConfigId: config.id,
      monto: config.monto,
      fecha: dia,
      descripcion: config.nombre,
      estado: 'pendiente',
      esObligatorio: config.esObligatorio,
      metodoPagoId: config.metodoPagoIdDefault,
      categoriaId: config.categoriaId,
      origen: 'app',
    },
  });
}
