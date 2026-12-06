import { prisma } from '../../config/prisma.js';
import { listarGastosVariables } from '../gastosVariables/gastosVariables.service.js';
import { listarCompras } from '../comprasCuotasHogar/comprasCuotasHogar.service.js';
import { requireHogarId } from '../../utils/permisosHogar.js';
import { ocultarMetodoAjeno } from '../../utils/metodoPagoPrivado.js';
import { asegurarCuotasHogar } from '../../utils/cuentasFijas.js';
import { hoyUTC } from '../../utils/fechas.js';

/**
 * Gastos del Panel del hogar, una página a la vez: todo lo que gastó el
 * hogar en una sola lista —gastos variables, cada compra a cuotas como una
 * fila con su avance (en su fecha de compra) y las cuotas de cuentas fijas
 * ya pagadas—, con quién pagó, la parte del usuario y su estado. Lo que
 * nadie ha pagado de las cuentas fijas no sale aquí (vive en Cuentas fijas y
 * en Para pagar). Las cuotas y abonos de préstamos viven en Préstamos.
 * Todo sale filtrado por el hogar del usuario; la cuenta con que pagó otro
 * miembro no se muestra (ocultarMetodoAjeno).
 */

const TIPOS = new Set(['todos', 'gastos', 'compras', 'cuentas']);
const PAGADOS = ['pagado', 'en_cuadre', 'cuadrado'];

const dia = (fecha) => new Date(fecha).toISOString().slice(0, 10);

function normalizar(texto) {
  return String(texto ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}

const miParteDe = (repartos, usuarioId) => repartos?.find((r) => r.usuarioId === usuarioId)?.monto ?? 0;

function crearFiltro({ q, categoriaId, pagoUsuarioId, desde, hasta }) {
  const texto = normalizar(q?.trim());
  const digitos = texto.replace(/[$.\s]/g, '');
  const buscaMonto = /^\d+$/.test(digitos);
  return (f) => {
    if (categoriaId && (categoriaId === 'sin' ? f.categoria : f.categoria?.id !== categoriaId)) return false;
    if (pagoUsuarioId && f.pagador?.id !== pagoUsuarioId) return false;
    const d = dia(f.fecha);
    if (desde && d < desde) return false;
    if (hasta && d > hasta) return false;
    if (!texto) return true;
    if (buscaMonto && String(f.monto).includes(digitos)) return true;
    return [f.titulo, f.categoria?.nombre, f.pagador?.nombre].some((t) => normalizar(t).includes(texto));
  };
}

const claveOrden = (f) => `${dia(f.fecha)}|${new Date(f.creadoEn ?? 0).toISOString()}|${f.tipo}-${f.id}`;

export async function listarMovimientosHogar(usuarioActual, opciones) {
  const hogarId = requireHogarId(usuarioActual);
  const yo = usuarioActual.id;
  const tipo = TIPOS.has(opciones.tipo) ? opciones.tipo : 'todos';
  const limite = Math.min(Math.max(Number(opciones.limite) || 30, 1), 100);
  const hoy = hoyUTC();
  const hoyDia = dia(hoy);

  // Las cuotas de cuentas automáticas se dan por pagadas al consultar.
  await asegurarCuotasHogar(hogarId, hoy);
  const [variables, compras, cuotasCuentas] = await Promise.all([
    listarGastosVariables(usuarioActual),
    listarCompras(usuarioActual),
    prisma.gastoRecurrenteInstancia.findMany({
      where: { concepto: { hogarId }, estado: { in: PAGADOS } },
      include: {
        concepto: { select: { id: true, nombre: true, pagoAutomatico: true, categoria: { select: { id: true, nombre: true } } } },
        pagador: { select: { id: true, nombre: true } },
        metodoPago: { select: { id: true, nombre: true } },
        repartos: { include: { usuario: { select: { id: true, nombre: true } } } },
      },
    }),
  ]);

  const enTarjeta = (g) => Boolean(g.fechaCobro) && dia(g.fechaCobro) > hoyDia;

  const filasGastos = variables
    .filter((g) => !g.compraId)
    .map((g) => ({
      tipo: 'gasto',
      id: g.id,
      fecha: g.fecha,
      creadoEn: g.creadoEn,
      titulo: g.item,
      monto: g.valorTotal,
      miParte: miParteDe(g.repartos, yo),
      pagador: g.pagador,
      categoria: g.categoria,
      estado: enTarjeta(g) ? 'en_tarjeta' : g.estado,
      fechaCobro: g.fechaCobro,
      registro: g,
    }));

  const filasCompras = compras.map((c) => {
    const entraron = c.cuotas.filter((q) => PAGADOS.includes(q.estado) && dia(q.fecha) <= hoyDia);
    const antes = c.cuotasPagadasAntes ?? 0;
    const pagadas = antes + entraron.length;
    const total = antes + c.cuotas.length;
    const monto = c.cuotas.reduce((s, q) => s + q.valorTotal, 0);
    const pagado = entraron.reduce((s, q) => s + q.valorTotal, 0);
    return {
      tipo: 'compra',
      id: c.id,
      fecha: c.fechaCompra ?? c.fechaPrimeraCuota,
      creadoEn: c.creadoEn,
      titulo: c.item,
      monto,
      miParte: c.cuotas.reduce((s, q) => s + miParteDe(q.repartos, yo), 0),
      pagador: c.pagador,
      categoria: c.categoria,
      estado: pagadas >= total ? 'completa' : 'en_curso',
      avance: { pagadas, total, porcentaje: total ? Math.round((pagadas / total) * 100) : 0, pendiente: monto - pagado },
      registro: c,
    };
  });

  const filasCuentas = cuotasCuentas.map((q) => {
    const cuota = ocultarMetodoAjeno(q, usuarioActual);
    return {
      tipo: 'cuenta',
      id: q.id,
      fecha: q.fecha,
      creadoEn: q.fechaPago ?? q.creadoEn,
      titulo: q.concepto.nombre,
      monto: q.monto ?? 0,
      miParte: miParteDe(q.repartos, yo),
      pagador: q.pagador,
      categoria: q.concepto.categoria,
      estado: q.estado,
      pagoAutomatico: q.pagoAutomatico,
      registro: cuota,
    };
  });

  const coincide = crearFiltro(opciones);
  const fuentes = { gastos: filasGastos, compras: filasCompras, cuentas: filasCuentas };
  const filas = (tipo === 'todos' ? [...filasGastos, ...filasCompras, ...filasCuentas] : fuentes[tipo]).filter(coincide);
  const claves = new Map(filas.map((f) => [f, claveOrden(f)]));
  filas.sort((a, b) => (claves.get(a) < claves.get(b) ? 1 : claves.get(a) > claves.get(b) ? -1 : 0));

  // Totales del filtro completo: lo que ya entró al hogar (≤ hoy), cuota por
  // cuota en las compras.
  let gastado = 0;
  let miParte = 0;
  for (const f of filas) {
    if (f.tipo === 'compra') {
      for (const q of f.registro.cuotas) {
        if (!PAGADOS.includes(q.estado) || dia(q.fecha) > hoyDia) continue;
        if (opciones.desde && dia(q.fecha) < opciones.desde) continue;
        if (opciones.hasta && dia(q.fecha) > opciones.hasta) continue;
        gastado += q.valorTotal;
        miParte += miParteDe(q.repartos, yo);
      }
    } else if (dia(f.fecha) <= hoyDia) {
      gastado += f.monto;
      miParte += f.miParte;
    }
  }

  let inicio = 0;
  if (opciones.cursor) {
    const idx = filas.findIndex((f) => claves.get(f) < opciones.cursor);
    inicio = idx === -1 ? filas.length : idx;
  }
  let fin = inicio + limite;

  // Enlace a un gasto (#gasto-hogar-<id>, #compra-hogar-<id>, #cuota-<id>): la página llega hasta él.
  let ancla = null;
  if (!opciones.cursor && opciones.incluir) {
    const [t, id] = String(opciones.incluir).split(':');
    let objetivo = null;
    if (t === 'gasto') {
      const g = variables.find((x) => x.id === id);
      objetivo = g?.compraId ? (f) => f.tipo === 'compra' && f.id === g.compraId : (f) => f.tipo === 'gasto' && f.id === id;
    } else if (t === 'compra') objetivo = (f) => f.tipo === 'compra' && f.id === id;
    else if (t === 'cuenta') objetivo = (f) => f.tipo === 'cuenta' && f.id === id;
    const idx = objetivo ? filas.findIndex(objetivo) : -1;
    if (idx >= 0) {
      fin = Math.max(fin, idx + 1);
      ancla = `${filas[idx].tipo}-hogar-${filas[idx].id}`;
    }
  }

  const pagina = filas.slice(inicio, fin);
  return {
    filas: pagina,
    total: filas.length,
    siguiente: fin < filas.length && pagina.length ? claves.get(pagina[pagina.length - 1]) : null,
    totales: { gastado, miParte },
    ancla,
  };
}
