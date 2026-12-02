import { HttpError } from '../middleware/errorHandler.js';

/** Guardas comunes de los módulos del hogar. */

/** El hogar del usuario; 409 si todavía no pertenece a ninguno. */
export function requireHogarId(usuarioActual) {
  if (!usuarioActual.hogarId) {
    throw new HttpError(409, 'No perteneces a ningún hogar todavía');
  }
  return usuarioActual.hogarId;
}

/**
 * Exige poder editar lo del hogar (admin o `puedeEditarGastos`). `accion`
 * completa el mensaje: "No tienes permiso para <accion>".
 */
export function requirePermisoEdicion(usuarioActual, accion = 'editar los gastos del hogar') {
  if (!usuarioActual.esAdmin && !usuarioActual.puedeEditarGastos) {
    throw new HttpError(403, `No tienes permiso para ${accion}`);
  }
}
