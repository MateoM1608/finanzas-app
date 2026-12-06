/**
 * Revisiones perezosas (fijos personales, cuotas del hogar): cada pantalla
 * dispara varias consultas en paralelo y todas aseguran lo generado antes de
 * calcular; sin esto la misma revisión (decenas de consultas) corría 4-5
 * veces seguidas. Los pedidos simultáneos comparten una
 * sola revisión y, si terminó hace menos de VIGENCIA_MS, no se repite.
 * Cualquier pedido que escribe (POST/PUT/PATCH/DELETE) limpia todo con
 * `olvidarRevisiones` (app.js), así crear o cambiar un fijo, una compra o una
 * cuenta del hogar se ve en la siguiente consulta.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

const VIGENCIA_MS = 10_000;
const revisiones = new Map();
// Claves de las revisiones en curso en esta cadena de llamadas: una revisión
// puede volver a pedirse desde adentro (pagar una cuenta automática registra
// actividad, que revisa los topes, que asegura las cuotas del hogar). Esperar
// la promesa en curso ahí la dejaría esperándose a sí misma para siempre.
const enCurso = new AsyncLocalStorage();

export function unaVez(clave, fn) {
  const cadena = enCurso.getStore();
  if (cadena?.has(clave)) return fn();
  const previa = revisiones.get(clave);
  if (previa && (previa.enCurso || Date.now() - previa.hecha < VIGENCIA_MS)) return previa.promesa;
  const entrada = { enCurso: true, hecha: 0, promesa: null };
  entrada.promesa = enCurso.run(new Set([...(cadena ?? []), clave]), fn).then(
    () => {
      entrada.enCurso = false;
      entrada.hecha = Date.now();
    },
    (err) => {
      if (revisiones.get(clave) === entrada) revisiones.delete(clave);
      throw err;
    },
  );
  revisiones.set(clave, entrada);
  return entrada.promesa;
}

export function olvidarRevisiones() {
  revisiones.clear();
}
