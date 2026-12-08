import { ORIGEN_MOVIMIENTO, iconoCategoria } from '../../../utils/movimientos.js';
import { hoyISO } from '../../../utils/format.js';

// Ícono de una fila: el del origen (hogar, tarjeta, préstamo…), si no el de
// su categoría, si no uno genérico.
export function iconoDeMovimiento(tipo, mov) {
  if (tipo === 'grupo') return mov.esHogar ? 'home' : iconoCategoria(mov.categoria?.nombre) ?? 'calendar';
  if (tipo === 'ingreso') return mov.origenConfigId ? 'repeat' : ORIGEN_MOVIMIENTO[mov.origen]?.icono ?? 'arrowDownLeft';
  return ORIGEN_MOVIMIENTO[mov.origen]?.icono ?? iconoCategoria(mov.categoria?.nombre) ?? (mov.origenConfigId ? 'repeat' : 'receipt');
}

// Etiqueta de un gasto: lo pendiente y las compras con tarjeta (su plata sale
// cuando se paga la tarjeta). Lo ya pagado no lleva etiqueta en la lista.
export function etiquetaGasto(mov) {
  if (mov.estado === 'pendiente') return { texto: 'Pendiente', clase: 'badge-warning' };
  if (mov.metodoPago?.tipo === 'tarjeta_credito') return { texto: 'Con tarjeta', clase: 'badge-neutral' };
  if (mov.metodoPago?.tipo === 'credito_almacen') return { texto: 'A crédito', clase: 'badge-neutral' };
  return { texto: 'Pagado', clase: 'badge-positive' };
}

const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

function isoMenosDias(iso, n) {
  const [a, m, d] = iso.split('-').map(Number);
  const f = new Date(Date.UTC(a, m - 1, d - n));
  return f.toISOString().slice(0, 10);
}

/** "Hoy", "Ayer" o "Jue 4 dic" (con el año si no es el actual). */
export function etiquetaDia(iso) {
  const hoy = hoyISO();
  if (iso === hoy) return 'Hoy';
  if (iso === isoMenosDias(hoy, 1)) return 'Ayer';
  const [a, m, d] = iso.split('-').map(Number);
  const f = new Date(Date.UTC(a, m - 1, d));
  const texto = `${DIAS[f.getUTCDay()]} ${d} ${MESES[m - 1]}`;
  const conAnio = a !== Number(hoy.slice(0, 4)) ? `${texto} ${a}` : texto;
  return conAnio.charAt(0).toUpperCase() + conAnio.slice(1);
}

/** Detalle corto de una fila: categoría u origen, y la cuenta. */
export function detalleFila(fila) {
  const { tipo, mov } = fila;
  if (tipo === 'grupo') {
    const partes = [`${mov.esHogar ? 'Hogar · ' : ''}${mov.pagadas}/${mov.total} cuotas`];
    if (mov.metodoPago) partes.push(mov.metodoPago.nombre);
    return partes.join(' · ');
  }
  let base;
  if (ORIGEN_MOVIMIENTO[mov.origen]) base = mov.origen === 'liquidacion_hogar' && tipo === 'ingreso' ? 'Reintegro del cuadre' : ORIGEN_MOVIMIENTO[mov.origen].badge;
  else if (mov.compra) base = `Cuota ${mov.numeroCuota}/${mov.compra.numeroCuotas}`;
  else base = mov.categoria?.nombre ?? (tipo === 'ingreso' ? 'Ingreso' : 'Gasto');
  // Sin repetir el título ("Salario · Salario"): un fijo dice que es fijo.
  if (mov.descripcion && base.toLowerCase() === mov.descripcion.trim().toLowerCase()) base = mov.origenConfigId ? 'Fijo' : tipo === 'ingreso' ? 'Ingreso' : 'Gasto';
  return mov.metodoPago ? `${base} · ${mov.metodoPago.nombre}` : base;
}

/** Título de un reintegro de cuadre: sin la fecha técnica que trae su descripción. */
export function tituloFila(fila, titulo) {
  const t = titulo(fila.mov, fila.tipo);
  return t.replace(/ del \d{4}-\d{2}-\d{2}/, '');
}
