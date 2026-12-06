import { listarGastosPersonales } from '../gastosPersonales/gastosPersonales.service.js';
import { listarIngresosPersonales } from '../ingresosPersonales/ingresosPersonales.service.js';
import { listarCompras } from '../comprasCuotasPersonales/comprasCuotasPersonales.service.js';
import { hoyUTC } from '../../utils/fechas.js';

/**
 * Movimientos del panel personal, una página a la vez.
 *
 * La caja personal se arma igual que antes en el navegador (gastos sueltos,
 * ingresos y cada compra a cuotas como una sola fila en su fecha de compra),
 * pero ahora aquí: la búsqueda, los filtros y los totales cubren todo el
 * historial aunque la pantalla cargue de a `limite` filas.
 *
 * - Las cuotas futuras de una compra o de un préstamo no cuentan hasta su fecha.
 * - Los totales (entró / salió) suman cuota por cuota en su fecha, no la compra
 *   entera el día en que se hizo.
 * - Todo sale de consultas filtradas por el usuario (listarGastosPersonales,
 *   listarIngresosPersonales, listarCompras).
 */

const TIPOS = new Set(['todos', 'gastos', 'ingresos', 'compras']);

function dia(fecha) {
  return new Date(fecha).toISOString().slice(0, 10);
}

function normalizar(texto) {
  return String(texto ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}

function claveCompra(g) {
  if (g.compraId) return `p-${g.compraId}`;
  if (g.pagoGastoHogar?.compraId) return `h-${g.pagoGastoHogar.compraId}`;
  return null;
}

const numeroCuota = (g) => g.numeroCuota ?? g.pagoGastoHogar?.numeroCuota ?? 0;

function agruparCompras(gastos, compras) {
  const porId = new Map(compras.map((c) => [c.id, c]));
  const mapa = new Map();
  for (const g of gastos) {
    const clave = claveCompra(g);
    if (!clave) continue;
    let grupo = mapa.get(clave);
    if (!grupo) {
      const compra = g.compraId ? porId.get(g.compraId) ?? null : null;
      const compraHogar = g.compraId ? null : g.pagoGastoHogar.compra;
      grupo = {
        id: clave,
        esHogar: !g.compraId,
        compra,
        descripcion: compra?.descripcion ?? compraHogar?.item ?? g.descripcion,
        fecha: compra?.fechaCompra ?? compraHogar?.fechaCompra ?? compra?.creadoEn ?? g.fecha,
        creadoEn: compra?.creadoEn ?? g.creadoEn,
        antes: compra?.cuotasPagadasAntes ?? 0,
        categoriaId: g.categoriaId,
        categoria: g.categoria,
        metodoPagoId: g.metodoPagoId,
        metodoPago: g.metodoPago,
        montoUsd: compra?.montoUsd ?? null,
        cuotas: [],
      };
      mapa.set(clave, grupo);
    }
    grupo.cuotas.push(g);
  }
  for (const grupo of mapa.values()) {
    grupo.cuotas.sort((a, b) => numeroCuota(a) - numeroCuota(b) || String(a.fecha).localeCompare(String(b.fecha)));
    const pagadas = grupo.cuotas.filter((q) => q.estado === 'pagado');
    grupo.monto = grupo.cuotas.reduce((a, q) => a + q.monto, 0);
    grupo.pagado = pagadas.reduce((a, q) => a + q.monto, 0);
    grupo.pendiente = grupo.monto - grupo.pagado;
    grupo.pagadas = grupo.antes + pagadas.length;
    grupo.total = grupo.antes + grupo.cuotas.length;
    grupo.porcentaje = grupo.total ? Math.round((grupo.pagadas / grupo.total) * 100) : 0;
    grupo.completa = grupo.pagadas >= grupo.total;
  }
  return mapa;
}

function crearFiltro({ q, categoriaId, metodoPagoId, desde, hasta }) {
  const texto = normalizar(q?.trim());
  const digitos = texto.replace(/[$.\s]/g, '');
  const buscaMonto = /^\d+$/.test(digitos);
  return (m) => {
    if (categoriaId && (categoriaId === 'sin' ? m.categoriaId : m.categoriaId !== categoriaId)) return false;
    if (metodoPagoId && (metodoPagoId === 'sin' ? m.metodoPagoId : m.metodoPagoId !== metodoPagoId)) return false;
    const f = dia(m.fecha);
    if (desde && f < desde) return false;
    if (hasta && f > hasta) return false;
    if (!texto) return true;
    if (buscaMonto && String(m.monto).includes(digitos)) return true;
    return [m.descripcion, m.categoria?.nombre, m.metodoPago?.nombre].some((t) => normalizar(t).includes(texto));
  };
}

/** Orden de la lista: más reciente primero; en el mismo día, lo último registrado arriba. */
function claveOrden(fila) {
  return `${dia(fila.mov.fecha)}|${new Date(fila.mov.creadoEn ?? 0).toISOString()}|${fila.tipo}-${fila.mov.id}`;
}

export async function listarMovimientosPersonales(usuarioActual, opciones) {
  const tipo = TIPOS.has(opciones.tipo) ? opciones.tipo : 'todos';
  const limite = Math.min(Math.max(Number(opciones.limite) || 30, 1), 100);
  const usuarioId = usuarioActual.id;

  const [gastos, ingresos, compras] = await Promise.all([
    listarGastosPersonales(usuarioId),
    listarIngresosPersonales(usuarioId),
    listarCompras(usuarioActual),
  ]);

  const hoy = dia(hoyUTC());
  const gastosALaFecha = gastos.filter((g) => (!claveCompra(g) && !g.prestamoId) || dia(g.fecha) <= hoy);
  const grupos = agruparCompras(gastos, compras);
  const coincide = crearFiltro(opciones);

  let filas;
  if (tipo === 'compras') {
    filas = [...grupos.values()].filter((g) => g.total > 1 && coincide(g)).map((mov) => ({ tipo: 'grupo', mov }));
  } else {
    const sueltos = tipo === 'ingresos' ? [] : gastosALaFecha.filter((g) => !claveCompra(g) && coincide(g)).map((mov) => ({ tipo: 'gasto', mov }));
    const deCompras = tipo === 'ingresos' ? [] : [...grupos.values()].filter(coincide).map((mov) => ({ tipo: 'grupo', mov }));
    const deIngresos = tipo === 'gastos' ? [] : ingresos.filter(coincide).map((mov) => ({ tipo: 'ingreso', mov }));
    filas = [...sueltos, ...deCompras, ...deIngresos];
  }
  const claves = new Map(filas.map((f) => [f, claveOrden(f)]));
  filas.sort((a, b) => (claves.get(a) < claves.get(b) ? 1 : claves.get(a) > claves.get(b) ? -1 : 0));

  // Totales del filtro completo (no solo de la página).
  let entradas = 0;
  let salidas = 0;
  if (tipo !== 'compras') {
    if (tipo !== 'gastos') for (const i of ingresos) if (i.estado === 'recibido' && coincide(i)) entradas += i.monto;
    if (tipo !== 'ingresos') for (const g of gastosALaFecha) if (g.estado === 'pagado' && coincide(g)) salidas += g.monto;
  }

  // Página: desde el cursor (la clave de la última fila ya cargada).
  let inicio = 0;
  if (opciones.cursor) {
    const idx = filas.findIndex((f) => claves.get(f) < opciones.cursor);
    inicio = idx === -1 ? filas.length : idx;
  }
  let fin = inicio + limite;

  // Enlace a un movimiento (#gasto-<id>, #ingreso-<id>): la página llega hasta él.
  let ancla = null;
  if (!opciones.cursor && opciones.incluir) {
    const [t, id] = String(opciones.incluir).split(':');
    let objetivo = null;
    if (t === 'ingreso') objetivo = (f) => f.tipo === 'ingreso' && f.mov.id === id;
    if (t === 'gasto') {
      const gasto = gastos.find((g) => g.id === id);
      const clave = gasto && claveCompra(gasto);
      objetivo = clave ? (f) => f.tipo === 'grupo' && f.mov.id === clave : (f) => f.tipo === 'gasto' && f.mov.id === id;
    }
    const idx = objetivo ? filas.findIndex(objetivo) : -1;
    if (idx >= 0) {
      fin = Math.max(fin, idx + 1);
      ancla = `${filas[idx].tipo}-${filas[idx].mov.id}`;
    }
  }

  const pagina = filas.slice(inicio, fin);
  return {
    filas: pagina,
    total: filas.length,
    siguiente: fin < filas.length && pagina.length ? claves.get(pagina[pagina.length - 1]) : null,
    totales: { entradas, salidas },
    ancla,
  };
}
