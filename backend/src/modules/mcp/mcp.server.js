import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { HttpError } from '../../middleware/errorHandler.js';
import { MONTO_MAX, fechaApp } from '../../utils/validacion.js';
import { hoyUTC } from '../../utils/fechas.js';
import { obtenerResumenPersonal } from '../resumenPersonal/resumenPersonal.service.js';
import { listarGastosPersonales, crearGastoPersonal } from '../gastosPersonales/gastosPersonales.service.js';
import { listarIngresosPersonales, crearIngresoPersonal } from '../ingresosPersonales/ingresosPersonales.service.js';
import { obtenerAvisos } from '../avisos/avisos.service.js';
import { obtenerSaldo } from '../cuadres/cuadres.service.js';
import * as categoriasHogar from '../categoriasHogar/categoriasHogar.service.js';
import { listarCategorias as listarCategoriasPersonales } from '../categoriasPersonales/categoriasPersonales.service.js';
import { listarMetodosPago } from '../metodosPagoPersonales/metodosPagoPersonales.service.js';
import { obtenerResumenLimites } from '../limitesPersonales/limitesPersonales.service.js';
import { obtenerResumenAhorros } from '../ahorrosPersonales/ahorrosPersonales.service.js';
import { listarPrestamos } from '../prestamos/prestamos.service.js';
import { listarInversiones } from '../inversiones/inversiones.service.js';
import { listarMetas } from '../metasHogar/metasHogar.service.js';
import { listarMiembros } from '../hogares/hogares.service.js';
import { crearGastoVariable } from '../gastosVariables/gastosVariables.service.js';

/**
 * Servidor MCP de la app: las herramientas llaman a los mismos servicios que
 * la API, con el usuario dueño del token, así que heredan su alcance (solo
 * sus datos y los de su hogar) y sus validaciones. Las de registrar solo
 * existen si la conexión lo permite.
 */

const INSTRUCCIONES = `Finanzas personales y de hogar de un usuario en Colombia. Montos en pesos colombianos (COP) enteros, sin decimales; fechas YYYY-MM-DD en hora de Colombia.
"Disponible" es la plata real en cuentas (caja). El "consumo" (por categoría, Neto, límites) es lo que el usuario gastó, incluida su parte de los gastos del hogar; las compras con tarjeta de crédito son consumo al hacerlas aunque bajen el Disponible solo al pagar la tarjeta.
Antes de dar un consejo, consulta los datos reales. Antes de registrar algo, confirma con el usuario si es personal o del hogar: nunca asumas que es del hogar.`;

const ciclo = z
  .number()
  .int()
  .min(-24)
  .max(0)
  .optional()
  .describe('0 = ciclo actual (por defecto), -1 = el anterior, -2… hasta -24');
const fechaTexto = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Usa el formato YYYY-MM-DD');

const LECTURA = { readOnlyHint: true, openWorldHint: false };
const ESCRITURA = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };

function dia(fecha) {
  return fecha ? new Date(fecha).toISOString().slice(0, 10) : null;
}

/** Fecha de calendario (medianoche UTC), dentro de 2000–2100; por defecto hoy en Colombia. */
function fechaDe(texto) {
  return texto ? fechaApp.parse(texto) : hoyUTC();
}

function normalizar(texto) {
  return (texto ?? '')
    .toString()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
}

function respuesta(datos) {
  return { content: [{ type: 'text', text: JSON.stringify(datos, null, 2) }] };
}

/** Envuelve una herramienta: los errores de negocio vuelven como texto para el modelo. */
function herramienta(fn) {
  return async (args) => {
    try {
      return respuesta(await fn(args ?? {}));
    } catch (err) {
      if (err instanceof HttpError && err.status < 500) {
        return { isError: true, content: [{ type: 'text', text: err.message }] };
      }
      if (err?.name === 'ZodError') {
        return { isError: true, content: [{ type: 'text', text: 'Datos inválidos: ' + err.issues.map((i) => i.message).join('; ') }] };
      }
      console.error(err);
      return { isError: true, content: [{ type: 'text', text: 'Ocurrió un error interno. Intenta de nuevo.' }] };
    }
  };
}

/** Busca por id o por nombre (sin tildes ni mayúsculas) dentro de una lista. */
function resolver(lista, valor, que) {
  if (valor === undefined || valor === null || valor === '') return null;
  const buscado = normalizar(valor);
  const encontrado =
    lista.find((x) => x.id === valor) ??
    lista.find((x) => normalizar(x.nombre) === buscado) ??
    lista.find((x) => normalizar(x.nombre).includes(buscado));
  if (!encontrado) {
    const opciones = lista.map((x) => x.nombre).join(', ') || 'ninguna';
    throw new HttpError(400, `No encontré ${que} "${valor}". Opciones: ${opciones}`);
  }
  return encontrado.id;
}

function movimientoCompacto(m, tipo) {
  return {
    tipo,
    fecha: dia(m.fecha),
    monto: m.monto,
    descripcion: m.descripcion ?? null,
    categoria: m.categoria?.nombre ?? null,
    cuenta: m.metodoPago?.nombre ?? null,
    estado: m.estado,
    origen: m.origen ?? null,
    ...(m.montoUsd ? { montoUsd: m.montoUsd / 100, trm: m.trm } : {}),
  };
}

const DETALLE_LARGO = new Set(['cuotas', 'abonos', 'movimientos', 'valoraciones']);

/**
 * Quita ids y cambia listas de detalle (cuotas, abonos, movimientos,
 * valoraciones) por su cantidad: el modelo necesita los totales, no 30 cuotas
 * por préstamo.
 */
function compactar(valor) {
  if (Array.isArray(valor)) return valor.map(compactar);
  if (valor instanceof Date) return dia(valor);
  if (!valor || typeof valor !== 'object') return valor;
  const fuera = {};
  for (const [k, v] of Object.entries(valor)) {
    if (k === 'id' || k.endsWith('Id')) continue;
    if (DETALLE_LARGO.has(k) && Array.isArray(v)) {
      fuera[`${k}Cantidad`] = v.length;
      continue;
    }
    fuera[k] = compactar(v);
  }
  return fuera;
}

function sinHogar(usuario) {
  if (!usuario.hogarId) throw new HttpError(400, 'El usuario no pertenece a ningún hogar');
}

export function crearServidorMcp(usuario, { puedeRegistrar }) {
  const server = new McpServer(
    { name: 'finanzas-app', version: '1.0.0' },
    { instructions: INSTRUCCIONES },
  );

  server.registerTool(
    'resumen_personal',
    {
      title: 'Resumen personal',
      description:
        'Disponible, Neto del ciclo (vs. el anterior), deuda de tarjetas, patrimonio, compromisos pendientes y consumo por categoría de un ciclo personal.',
      inputSchema: { ciclo },
      annotations: LECTURA,
    },
    herramienta(async ({ ciclo: indice = 0 }) => {
      const r = await obtenerResumenPersonal(usuario, indice);
      return {
        ciclo: { inicio: dia(r.ciclo.inicio), fin: dia(r.ciclo.fin), frecuencia: r.ciclo.frecuencia },
        disponible: r.disponible,
        deudaTarjetas: r.deudaTarjetas,
        patrimonio: r.patrimonio,
        neto: { actual: r.neto.actual, anterior: r.neto.anterior, variacionPct: r.neto.variacionPct },
        consumoPorCategoria: r.porCategoria,
        compromisosPendientes: (r.compromisosPendientes ?? []).slice(0, 15),
        serieMensual: r.serieMensual,
      };
    }),
  );

  server.registerTool(
    'gasto_por_categoria',
    {
      title: 'Gasto por categoría',
      description:
        'Consumo personal por categoría en un ciclo comparado con el ciclo anterior (monto, % del total y cambio). Sirve para decidir en qué recortar.',
      inputSchema: { ciclo },
      annotations: LECTURA,
    },
    herramienta(async ({ ciclo: indice = 0 }) => {
      const [actual, anterior] = await Promise.all([
        obtenerResumenPersonal(usuario, indice),
        obtenerResumenPersonal(usuario, indice - 1),
      ]);
      const previo = new Map((anterior.porCategoria ?? []).map((c) => [c.categoria, c.total]));
      const total = (actual.porCategoria ?? []).reduce((s, c) => s + c.total, 0);
      return {
        ciclo: { inicio: dia(actual.ciclo.inicio), fin: dia(actual.ciclo.fin) },
        total,
        categorias: (actual.porCategoria ?? []).map((c) => {
          const monto = c.total;
          const antes = previo.get(c.categoria) ?? 0;
          return {
            categoria: c.categoria,
            monto,
            pctDelTotal: total ? Math.round((monto / total) * 1000) / 10 : 0,
            cicloAnterior: antes,
            cambioPct: antes ? Math.round(((monto - antes) / antes) * 1000) / 10 : null,
          };
        }),
      };
    }),
  );

  server.registerTool(
    'movimientos',
    {
      title: 'Movimientos',
      description:
        'Gastos e ingresos personales (la caja), del más reciente al más viejo, con filtros por fechas, tipo y texto (descripción, categoría o cuenta). Sin "hasta" llega hasta hoy (no incluye cuotas futuras).',
      inputSchema: {
        desde: fechaTexto.optional(),
        hasta: fechaTexto.optional(),
        tipo: z.enum(['gasto', 'ingreso', 'todos']).optional().describe('Por defecto: todos'),
        buscar: z.string().max(100).optional(),
        limite: z.number().int().min(1).max(300).optional().describe('Por defecto 50'),
      },
      annotations: LECTURA,
    },
    herramienta(async ({ desde, hasta = dia(hoyUTC()), tipo = 'todos', buscar, limite = 50 }) => {
      const [gastos, ingresos] = await Promise.all([
        tipo === 'ingreso' ? [] : listarGastosPersonales(usuario.id),
        tipo === 'gasto' ? [] : listarIngresosPersonales(usuario.id),
      ]);
      const texto = normalizar(buscar);
      const todos = [
        ...gastos.map((g) => movimientoCompacto(g, 'gasto')),
        ...ingresos.map((i) => movimientoCompacto(i, 'ingreso')),
      ]
        .filter((m) => (!desde || m.fecha >= desde) && m.fecha <= hasta)
        .filter(
          (m) =>
            !texto ||
            [m.descripcion, m.categoria, m.cuenta].some((v) => normalizar(v).includes(texto)) ||
            String(m.monto).includes(texto),
        )
        .sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : 0));
      const suma = (t) => todos.filter((m) => m.tipo === t).reduce((s, m) => s + m.monto, 0);
      return {
        encontrados: todos.length,
        totalGastos: suma('gasto'),
        totalIngresos: suma('ingreso'),
        movimientos: todos.slice(0, limite),
      };
    }),
  );

  server.registerTool(
    'para_pagar',
    {
      title: 'Para pagar',
      description: 'Lo atrasado, lo que vence hoy y lo de los próximos 3 días (personal y del hogar).',
      annotations: LECTURA,
    },
    herramienta(() => obtenerAvisos(usuario)),
  );

  server.registerTool(
    'hogar',
    {
      title: 'Hogar',
      description:
        'Saldo en vivo del hogar (quién le debe a quién con lo pagado y sin cuadrar), topes mensuales y gasto del hogar por categoría de un mes.',
      inputSchema: { mes: z.string().regex(/^\d{4}-\d{2}$/).optional().describe('YYYY-MM, por defecto el actual') },
      annotations: LECTURA,
    },
    herramienta(async ({ mes }) => {
      sinHogar(usuario);
      const [saldo, topes, porCategoria] = await Promise.all([
        obtenerSaldo(usuario),
        categoriasHogar.obtenerResumenTopes(usuario),
        categoriasHogar.obtenerGastoPorCategoria(usuario, mes),
      ]);
      return { saldo, topes, gastoPorCategoria: porCategoria };
    }),
  );

  server.registerTool(
    'limites_y_ahorros',
    {
      title: 'Límites y ahorros',
      description: 'Límites de gasto por categoría (dentro/excedido) y metas de ahorro personales de un ciclo.',
      inputSchema: { ciclo },
      annotations: LECTURA,
    },
    herramienta(async ({ ciclo: indice = 0 }) => {
      const [limites, ahorros] = await Promise.all([
        obtenerResumenLimites(usuario, indice),
        obtenerResumenAhorros(usuario, indice),
      ]);
      return { limites, ahorros };
    }),
  );

  server.registerTool(
    'patrimonio',
    {
      title: 'Préstamos, inversiones y metas',
      description: 'Préstamos (personales y del hogar), inversiones y metas de ahorro en pareja.',
      annotations: LECTURA,
    },
    herramienta(async () => {
      const [prestamos, inversiones, metas] = await Promise.all([
        listarPrestamos(usuario),
        listarInversiones(usuario),
        usuario.hogarId ? listarMetas(usuario) : [],
      ]);
      return compactar({ prestamos, inversiones, metasHogar: metas });
    }),
  );

  server.registerTool(
    'catalogos',
    {
      title: 'Categorías, cuentas y miembros',
      description:
        'Categorías personales, cuentas y tarjetas (métodos de pago), categorías del hogar y miembros del hogar. Úsalo para saber qué nombres usar al registrar.',
      annotations: LECTURA,
    },
    herramienta(async () => {
      const [categorias, metodos] = await Promise.all([listarCategoriasPersonales(usuario), listarMetodosPago(usuario)]);
      const hogar = usuario.hogarId
        ? await Promise.all([categoriasHogar.listarCategorias(usuario), listarMiembros(usuario)])
        : null;
      return {
        categoriasPersonales: categorias.map((c) => ({ nombre: c.nombre, aplicaA: c.aplicaA, activa: c.activo ?? c.activa })),
        cuentas: metodos.map((m) => ({ nombre: m.nombre, tipo: m.tipo, activa: m.activo ?? m.activa })),
        hogar: hogar && {
          categorias: hogar[0].map((c) => ({ nombre: c.nombre, activa: c.activa ?? c.activo })),
          miembros: hogar[1].map((m) => ({ nombre: m.nombre, usuario: m.usuario, soyYo: m.id === usuario.id })),
        },
      };
    }),
  );

  if (!puedeRegistrar) return server;

  const camposMovimiento = {
    monto: z.number().int().positive().max(MONTO_MAX).describe('En pesos, sin decimales'),
    descripcion: z.string().trim().min(1).max(255),
    fecha: fechaTexto.optional().describe('Por defecto hoy'),
    categoria: z.string().max(100).optional().describe('Nombre de una categoría personal (ver catalogos)'),
    cuenta: z.string().max(100).optional().describe('Nombre de la cuenta o tarjeta (ver catalogos)'),
  };

  async function referenciasPersonales({ categoria, cuenta }) {
    const [categorias, metodos] = await Promise.all([listarCategoriasPersonales(usuario), listarMetodosPago(usuario)]);
    return {
      categoriaId: resolver(categorias, categoria, 'la categoría'),
      metodoPagoId: resolver(metodos, cuenta, 'la cuenta'),
    };
  }

  server.registerTool(
    'registrar_gasto',
    {
      title: 'Registrar gasto personal',
      description: 'Registra un gasto personal (no del hogar). Confirma con el usuario antes de llamarla.',
      inputSchema: { ...camposMovimiento, pendiente: z.boolean().optional().describe('true si aún no se ha pagado') },
      annotations: ESCRITURA,
    },
    herramienta(async ({ monto, descripcion, fecha, categoria, cuenta, pendiente }) => {
      const refs = await referenciasPersonales({ categoria, cuenta });
      const gasto = await crearGastoPersonal(usuario.id, {
        monto,
        descripcion,
        fecha: fechaDe(fecha),
        estado: pendiente ? 'pendiente' : 'pagado',
        ...refs,
      });
      return { registrado: movimientoCompacto(gasto, 'gasto') };
    }),
  );

  server.registerTool(
    'registrar_ingreso',
    {
      title: 'Registrar ingreso personal',
      description: 'Registra un ingreso personal. Confirma con el usuario antes de llamarla.',
      inputSchema: { ...camposMovimiento, pendiente: z.boolean().optional().describe('true si aún no se ha recibido') },
      annotations: ESCRITURA,
    },
    herramienta(async ({ monto, descripcion, fecha, categoria, cuenta, pendiente }) => {
      const refs = await referenciasPersonales({ categoria, cuenta });
      const ingreso = await crearIngresoPersonal(usuario.id, {
        monto,
        descripcion,
        fecha: fechaDe(fecha),
        estado: pendiente ? 'pendiente' : 'recibido',
        ...refs,
      });
      return { registrado: movimientoCompacto(ingreso, 'ingreso') };
    }),
  );

  server.registerTool(
    'registrar_gasto_hogar',
    {
      title: 'Registrar gasto del hogar',
      description:
        'Registra un gasto variable del hogar, ya pagado, repartido con el split vigente. Solo si el usuario dijo claramente que es del hogar; confirma antes de llamarla.',
      inputSchema: {
        item: z.string().trim().min(1).max(150),
        valor: z.number().int().positive().max(MONTO_MAX).describe('Valor total en pesos'),
        fecha: fechaTexto.optional().describe('Por defecto hoy'),
        categoria: z.string().max(100).optional().describe('Categoría del hogar (ver catalogos)'),
        pagadoPor: z.string().max(100).optional().describe('Nombre o usuario del miembro que pagó; por defecto el usuario'),
        cuenta: z.string().max(100).optional().describe('Cuenta con que pagó, solo si pagó el usuario'),
      },
      annotations: ESCRITURA,
    },
    herramienta(async ({ item, valor, fecha, categoria, pagadoPor, cuenta }) => {
      sinHogar(usuario);
      const [categorias, miembros, metodos] = await Promise.all([
        categoriasHogar.listarCategorias(usuario),
        listarMiembros(usuario),
        listarMetodosPago(usuario),
      ]);
      let pagoUsuarioId = usuario.id;
      if (pagadoPor) {
        const buscado = normalizar(pagadoPor);
        const miembro = miembros.find((m) => normalizar(m.nombre) === buscado || normalizar(m.usuario) === buscado) ??
          miembros.find((m) => normalizar(m.nombre).includes(buscado));
        if (!miembro) throw new HttpError(400, `No encontré al miembro "${pagadoPor}". Miembros: ${miembros.map((m) => m.nombre).join(', ')}`);
        pagoUsuarioId = miembro.id;
      }
      if (cuenta && pagoUsuarioId !== usuario.id) {
        throw new HttpError(400, 'La cuenta solo se indica cuando pagó el propio usuario');
      }
      const gasto = await crearGastoVariable(usuario, {
        item,
        valorTotal: valor,
        pagoUsuarioId,
        fecha: fechaDe(fecha),
        categoriaId: resolver(categorias, categoria, 'la categoría del hogar'),
        metodoPagoId: resolver(metodos, cuenta, 'la cuenta'),
      });
      return {
        registrado: {
          item: gasto.item,
          valor: gasto.valorTotal,
          fecha: dia(gasto.fecha),
          pagadoPor: miembros.find((m) => m.id === gasto.pagoUsuarioId)?.nombre,
        },
      };
    }),
  );

  return server;
}
