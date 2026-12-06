import { api } from './client.js';

/**
 * Movimientos del panel personal, una página a la vez.
 * params: { tipo, q, categoriaId, metodoPagoId, desde, hasta, cursor, limite, incluir }
 * Devuelve { filas, total, siguiente, totales: { entradas, salidas }, ancla }.
 */
export function listarMovimientos(params = {}) {
  const limpios = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== '' && v != null));
  return api.get('/api/movimientos-personales', { params: limpios }).then((r) => r.data);
}
