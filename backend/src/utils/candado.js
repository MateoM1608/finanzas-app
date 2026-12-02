/**
 * Candado de Postgres por clave, dentro de una transacción interactiva: dos
 * pedidos con la misma clave (un doble clic, dos pestañas) se atienden uno
 * detrás del otro. Se suelta solo al terminar la transacción, así que el
 * segundo ya ve lo que guardó el primero.
 */
export function bloquear(tx, clave) {
  return tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${clave}))::text`;
}
