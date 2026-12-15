import { prisma } from '../../config/prisma.js';
import { HttpError } from '../../middleware/errorHandler.js';
import { hoyUTC } from '../../utils/fechas.js';
import { asegurarCuotasHogar, seVaAPagarSola } from '../../utils/cuentasFijas.js';
import { notificar, TIPOS_VENCIMIENTO } from '../../utils/notificaciones.js';
import { calcularPagosTarjetas } from '../metodosPagoPersonales/metodosPagoPersonales.service.js';
import { TIPOS_CREDITO } from '../../utils/tiposMetodo.js';
import { asegurarGastosFijos } from '../../utils/instanciasFijasPersonales.js';
import { fechasDeFijo, claveOcurrencia } from '../../utils/instanciasFijas.js';

/**
 * Avisos de lo que hay que pagar (entrega E2): lo atrasado, lo de hoy y lo de
 * los próximos DIAS_AVISO días. Se calculan en vivo (no se guardan) y, de paso,
 * dejan una notificación en la bandeja de quien tiene que pagar cada cosa:
 * una cuando se acerca, otra el día que vence y otra si queda atrasada.
 * Cuando algo se paga, sus notificaciones pendientes se marcan leídas solas.
 *
 * Aparte, `masAdelante`: lo que vence después de esos días y hasta el fin
 * del mes, para pagarlo por adelantado (sin notificaciones). Incluye las
 * ocurrencias de los gastos fijos manuales que todavía no se han generado
 * (`tipo: gasto_fijo`): se crean al pagarlas.
 */

export const DIAS_AVISO = 3;
const DIA = 24 * 60 * 60 * 1000;

const pesos = (n) => `$${Math.round(n).toLocaleString('es-CO')}`;
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const fechaCorta = (f) => {
  const d = new Date(f);
  return `${d.getUTCDate()} ${MESES[d.getUTCMonth()]}`;
};

function estadoDe(fecha, hoy) {
  const dias = Math.round((new Date(fecha) - hoy) / DIA);
  return { dias, estado: dias < 0 ? 'atrasado' : dias === 0 ? 'hoy' : 'proximo' };
}

function aviso(base, fecha, hoy) {
  return { ...base, fecha, ...estadoDe(fecha, hoy) };
}

/**
 * Avisos que ve el usuario: `personales` (lo suyo) y `hogar` (todo lo del
 * hogar por pagar; `paraMi` marca lo que le toca: es el responsable o quien
 * paga, o la cuenta no tiene responsable).
 */
export async function calcularAvisos(usuarioActual) {
  const usuarioId = usuarioActual.id;
  const hoy = hoyUTC();
  const limite = new Date(hoy.getTime() + DIAS_AVISO * DIA);
  // Hasta dónde se mira: fin del mes (o los días de aviso, si pasan de mes).
  const finMes = new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth() + 1, 0));
  const hasta = finMes > limite ? finMes : limite;
  await asegurarGastosFijos(usuarioId);

  // --- Personales: gastos pendientes que se pagan a mano ---
  const pendientes = await prisma.gastoPersonal.findMany({
    where: {
      usuarioId,
      estado: 'pendiente',
      fecha: { lte: hasta },
      origen: { not: 'pago_hogar' },
      AND: [
        { OR: [{ compraId: null }, { compra: { modoCobro: 'manual' } }] },
        { OR: [{ prestamoId: null }, { prestamo: { modoCobro: 'manual' } }] },
      ],
    },
    include: {
      categoria: { select: { nombre: true } },
      metodoPago: { select: { id: true, nombre: true, tipo: true } },
      compra: { select: { descripcion: true, numeroCuotas: true } },
      prestamo: { select: { nombre: true, numeroCuotas: true } },
    },
    orderBy: { fecha: 'asc' },
  });
  const personales = pendientes.map((g) => {
    const plan = g.compra ?? g.prestamo;
    const nombre = g.descripcion || g.categoria?.nombre || 'Gasto';
    return aviso(
      {
        id: `gasto:${g.id}`,
        tipo: g.prestamoId ? 'cuota_prestamo' : g.compraId ? 'cuota_compra' : 'gasto',
        ambito: 'personal',
        titulo: plan && g.numeroCuota ? `${nombre} (cuota ${g.numeroCuota}/${plan.numeroCuotas})` : nombre,
        monto: g.monto,
        // Para confirmar o corregir la cuenta al pagar desde "Para pagar".
        metodoPagoId: g.metodoPagoId,
        enlace: g.prestamoId ? '/patrimonio' : `/movimientos#gasto-${g.id}`,
        paraMi: true,
        // Con un crédito de almacén (Addi…) ya va dentro del "Pago de …" de ese
        // crédito: se muestra junto a él y se paga con él, no aparte.
        ...(g.metodoPago?.tipo === 'credito_almacen' && { credito: { id: g.metodoPago.id, nombre: g.metodoPago.nombre }, incluidoEnPago: true }),
      },
      g.fecha,
      hoy,
    );
  });

  // --- Gastos fijos manuales cuya ocurrencia todavía no se ha generado ---
  const fijos = await prisma.gastoFijoConfig.findMany({ where: { usuarioId, activo: true, modoCobro: 'manual' } });
  if (fijos.length) {
    const generados = await prisma.gastoPersonal.findMany({
      where: { origenConfigId: { in: fijos.map((f) => f.id) } },
      select: { origenConfigId: true, fecha: true, fechaOcurrencia: true },
    });
    for (const config of fijos) {
      const yaEstan = new Set(
        generados.filter((g) => g.origenConfigId === config.id).map((g) => claveOcurrencia(g.fechaOcurrencia ?? g.fecha, config.frecuencia)),
      );
      for (const fecha of fechasDeFijo(config, hasta)) {
        if (fecha <= hoy || yaEstan.has(claveOcurrencia(fecha, config.frecuencia))) continue;
        const dia = fecha.toISOString().slice(0, 10);
        personales.push(
          aviso(
            { id: `fijo:${config.id}:${dia}`, tipo: 'gasto_fijo', ambito: 'personal', titulo: config.nombre, monto: config.monto, metodoPagoId: config.metodoPagoIdDefault, enlace: '/personal/configuracion', paraMi: true },
            fecha,
            hoy,
          ),
        );
      }
    }
  }

  // --- Tarjetas: el día de pago se acerca o ya pasó sin registrar el pago ---
  const tarjetas = await prisma.metodoPagoPersonal.findMany({
    where: { usuarioId, tipo: { in: TIPOS_CREDITO }, diaPago: { not: null } },
    select: { id: true, nombre: true },
  });
  if (tarjetas.length) {
    const pagos = await calcularPagosTarjetas(usuarioId, { hoy });
    for (const t of tarjetas) {
      const p = pagos.get(t.id);
      // Si el anterior quedó sin pagar, se avisa ese (el próximo lo incluye).
      const cual = p?.atrasado ?? (p?.proximoPago && !p.proximoPago.registrado && p.proximoPago.fecha <= hasta ? p.proximoPago : null);
      // Las cuotas del hogar de un crédito de almacén tienen su propio aviso en el Hogar.
      const monto = (cual?.monto ?? 0) - (cual?.delHogar ?? 0);
      if (!cual || monto <= 0) continue;
      personales.push(
        aviso(
          { id: `tarjeta:${t.id}:${cual.fecha.toISOString().slice(0, 10)}`, tipo: 'tarjeta', ambito: 'personal', titulo: `Pago de ${t.nombre}`, monto, enlace: `/personal/tarjetas?metodo=${t.id}`, paraMi: true, credito: { id: t.id, nombre: t.nombre } },
          cual.fecha,
          hoy,
        ),
      );
    }
  }

  // --- Hogar: cuentas fijas y cuotas manuales sin pagar ---
  const hogar = [];
  if (usuarioActual.hogarId) {
    const hogarId = usuarioActual.hogarId;
    await asegurarCuotasHogar(hogarId, hoy);
    const [cuentas, cuotas, miembros] = await Promise.all([
      prisma.gastoRecurrenteInstancia.findMany({
        where: { estado: 'por_pagar', fecha: { lte: hasta }, concepto: { hogarId, activo: true } },
        include: {
          concepto: {
            select: { nombre: true, montoDefault: true, responsableUsuarioId: true, tipoMonto: true, pagoAutomatico: true, pagoAutomaticoDesde: true },
          },
        },
        orderBy: { fecha: 'asc' },
      }),
      prisma.gastoVariablePareja.findMany({
        where: { hogarId, estado: 'por_pagar', fecha: { lte: hasta }, OR: [{ compraId: { not: null } }, { prestamoId: { not: null } }] },
        include: { compra: { select: { numeroCuotas: true, metodoPago: { select: { id: true, nombre: true, tipo: true } } } }, prestamo: { select: { numeroCuotas: true } } },
        orderBy: { fecha: 'asc' },
      }),
      prisma.usuario.findMany({ where: { hogarId }, select: { id: true, nombre: true } }),
    ]);
    const nombre = new Map(miembros.map((m) => [m.id, m.nombre]));
    for (const c of cuentas) {
      // Las cuentas que se pagan solas no se avisan: se pagan en su fecha.
      if (seVaAPagarSola(c.concepto, c)) continue;
      const responsable = c.concepto.responsableUsuarioId;
      hogar.push(
        aviso(
          {
            id: `cuenta_hogar:${c.id}`,
            tipo: 'cuenta_hogar',
            ambito: 'hogar',
            titulo: c.concepto.nombre,
            monto: c.monto ?? c.concepto.montoDefault ?? null,
            enlace: `/hogar/cuentas#cuenta-${c.id}`,
            responsable: responsable ? (nombre.get(responsable) ?? null) : null,
            paraMi: !responsable || responsable === usuarioId,
          },
          c.fecha,
          hoy,
        ),
      );
    }
    for (const q of cuotas) {
      const plan = q.compra ?? q.prestamo;
      hogar.push(
        aviso(
          {
            id: `cuota_hogar:${q.id}`,
            tipo: q.prestamoId ? 'cuota_prestamo' : 'cuota_compra',
            ambito: 'hogar',
            titulo: `${q.item} (cuota ${q.numeroCuota}/${plan?.numeroCuotas ?? '?'})`,
            monto: q.valorTotal,
            enlace: q.prestamoId ? '/patrimonio' : `/hogar#gasto-hogar-${q.id}`,
            responsable: nombre.get(q.pagoUsuarioId) ?? null,
            paraMi: q.pagoUsuarioId === usuarioId,
            // Cuota de una compra con crédito de almacén: al pagarla se elige la cuenta.
            pideCuenta: q.compra?.metodoPago?.tipo === 'credito_almacen' && q.pagoUsuarioId === usuarioId,
            // El crédito (privado de quien paga), para juntar las cuotas que se pagan el mismo día.
            ...(q.compra?.metodoPago?.tipo === 'credito_almacen' && q.pagoUsuarioId === usuarioId && { credito: { id: q.compra.metodoPago.id, nombre: q.compra.metodoPago.nombre } }),
          },
          q.fecha,
          hoy,
        ),
      );
    }
  }

  const porFecha = (a, b) => new Date(a.fecha) - new Date(b.fecha);
  const pronto = (a) => new Date(a.fecha) <= limite;
  const masAdelante = [...personales, ...hogar].filter((a) => !pronto(a)).map((a) => ({ ...a, estado: 'este_mes' }));
  return {
    personales: personales.filter(pronto).sort(porFecha),
    hogar: hogar.filter(pronto).sort(porFecha),
    masAdelante: masAdelante.sort(porFecha),
    diasAviso: DIAS_AVISO,
  };
}

const FASE = { proximo: 'vence_pronto', hoy: 'vence_hoy', atrasado: 'atrasado' };

function textoNotificacion(a) {
  const monto = a.monto != null ? ` · ${pesos(a.monto)}` : '';
  if (a.estado === 'atrasado') {
    return { titulo: `${a.titulo} está atrasado`, mensaje: `Venció el ${fechaCorta(a.fecha)}${monto}. Márcalo cuando lo pagues.` };
  }
  if (a.estado === 'hoy') return { titulo: `${a.titulo} vence hoy`, mensaje: `Vence hoy${monto}.` };
  return {
    titulo: `${a.titulo} vence en ${a.dias} día${a.dias === 1 ? '' : 's'}`,
    mensaje: `Vence el ${fechaCorta(a.fecha)}${monto}.`,
  };
}

/** Deja en la bandeja las notificaciones de los avisos que le tocan al usuario. */
export async function generarNotificaciones(usuarioActual, avisos = null) {
  const { personales, hogar } = avisos ?? (await calcularAvisos(usuarioActual));
  const mios = [...personales, ...hogar.filter((a) => a.paraMi)];
  // Una sola consulta para saber cuáles ya existen: antes se intentaba crear
  // cada una y la base rechazaba las repetidas, una ida y vuelta por aviso.
  const claveDe = (a) => `${a.id}:${FASE[a.estado]}`;
  const yaEstan = mios.length
    ? new Set(
        (
          await prisma.notificacion.findMany({
            where: { usuarioId: usuarioActual.id, clave: { in: mios.map(claveDe) } },
            select: { clave: true },
          })
        ).map((n) => n.clave),
      )
    : new Set();
  for (const a of mios) {
    if (yaEstan.has(claveDe(a))) continue;
    const { titulo, mensaje } = textoNotificacion(a);
    await notificar(usuarioActual.id, { tipo: FASE[a.estado], titulo, mensaje, enlace: a.enlace, clave: claveDe(a) });
  }
  // Lo que ya se pagó (o dejó de tocarle) no se queda como pendiente sin leer.
  const vigentes = new Set(mios.map((a) => a.id));
  const sinLeer = await prisma.notificacion.findMany({
    where: { usuarioId: usuarioActual.id, leida: false, tipo: { in: TIPOS_VENCIMIENTO } },
    select: { id: true, clave: true },
  });
  const resueltas = sinLeer.filter((n) => !vigentes.has(n.clave.slice(0, n.clave.lastIndexOf(':')))).map((n) => n.id);
  if (resueltas.length) await prisma.notificacion.updateMany({ where: { id: { in: resueltas } }, data: { leida: true } });
}

// Para no recalcular en cada cambio de pantalla: una vez cada pocos minutos
// por usuario e instancia (no hay cron todavía; ver generarParaTodos).
const ultimaGeneracion = new Map();
const CADA_MS = 5 * 60 * 1000;

async function generarSiHaceFalta(usuarioActual, forzar = false) {
  const ultima = ultimaGeneracion.get(usuarioActual.id) ?? 0;
  if (!forzar && Date.now() - ultima < CADA_MS) return;
  ultimaGeneracion.set(usuarioActual.id, Date.now());
  await generarNotificaciones(usuarioActual);
}

/** GET /api/avisos: los avisos en vivo (y, de paso, sus notificaciones). */
export async function obtenerAvisos(usuarioActual) {
  const avisos = await calcularAvisos(usuarioActual);
  ultimaGeneracion.set(usuarioActual.id, Date.now());
  await generarNotificaciones(usuarioActual, avisos);
  return avisos;
}

export async function listarNotificaciones(usuarioActual) {
  await generarSiHaceFalta(usuarioActual);
  const [notificaciones, noLeidas] = await Promise.all([
    prisma.notificacion.findMany({ where: { usuarioId: usuarioActual.id }, orderBy: { creadaEn: 'desc' }, take: 60 }),
    prisma.notificacion.count({ where: { usuarioId: usuarioActual.id, leida: false } }),
  ]);
  return { notificaciones, noLeidas };
}

export async function contarNoLeidas(usuarioActual) {
  await generarSiHaceFalta(usuarioActual);
  return { noLeidas: await prisma.notificacion.count({ where: { usuarioId: usuarioActual.id, leida: false } }) };
}

export async function marcarLeida(usuarioActual, id, leida) {
  const n = await prisma.notificacion.findUnique({ where: { id } });
  if (!n || n.usuarioId !== usuarioActual.id) throw new HttpError(404, 'Notificación no encontrada');
  return prisma.notificacion.update({ where: { id }, data: { leida } });
}

export async function marcarTodasLeidas(usuarioActual) {
  await prisma.notificacion.updateMany({ where: { usuarioId: usuarioActual.id, leida: false }, data: { leida: true } });
}

/**
 * La APK registra el token de Firebase del teléfono (uno por dispositivo). Si
 * el token ya estaba con otro usuario, pasa al que lo registra: es el caso
 * normal de cerrar sesión y entrar con otra cuenta en el mismo teléfono. El
 * token solo lo conoce ese teléfono (Firebase lo genera ahí), así que nadie
 * puede "robarse" las notificaciones de otro sin tener su teléfono.
 */
export async function registrarDispositivo(usuarioActual, { token, plataforma }) {
  return prisma.dispositivoNotificacion.upsert({
    where: { token },
    create: { usuarioId: usuarioActual.id, token, plataforma: plataforma ?? 'android' },
    update: { usuarioId: usuarioActual.id, plataforma: plataforma ?? 'android', ultimoUsoEn: new Date() },
  });
}

export async function eliminarDispositivo(usuarioActual, token) {
  await prisma.dispositivoNotificacion.deleteMany({ where: { token, usuarioId: usuarioActual.id } });
}

/**
 * Para un cron diario (Vercel Cron, cuando haya push): genera las
 * notificaciones de todos los usuarios con hogar o movimientos.
 */
export async function generarParaTodos() {
  const usuarios = await prisma.usuario.findMany();
  let total = 0;
  for (const u of usuarios) {
    await generarNotificaciones(u);
    total += 1;
  }
  return { usuarios: total };
}
