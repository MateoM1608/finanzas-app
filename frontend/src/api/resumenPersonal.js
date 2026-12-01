import { api } from './client.js';

// ciclo: 0 = el actual, -1 = el anterior…
export function obtenerResumenPersonal(ciclo = 0) {
  return api.get('/api/resumen-personal', { params: ciclo ? { ciclo } : {} }).then((r) => r.data);
}

// Informe "En qué gastas" del ciclo: por categoría y por día.
export function obtenerInformeGasto(ciclo = 0) {
  return api.get('/api/resumen-personal/informe-gasto', { params: ciclo ? { ciclo } : {} }).then((r) => r.data);
}
