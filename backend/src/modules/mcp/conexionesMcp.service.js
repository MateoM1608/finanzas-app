import crypto from 'node:crypto';
import { prisma } from '../../config/prisma.js';
import { HttpError } from '../../middleware/errorHandler.js';
import { comparePassword } from '../../utils/password.js';
import { revisarBloqueo, sumarIntento, limpiarIntentos } from '../../utils/limiteIntentos.js';

/**
 * Conexiones MCP: cada una es un token de acceso que el usuario crea en
 * Cuenta → Conexiones y pega en su asistente (Claude Desktop, Claude Code…).
 * El token completo se devuelve una sola vez al crearlo; en la base queda su
 * SHA-256. Es aleatorio de 256 bits, así que un hash rápido basta y permite
 * buscarlo directo por índice único.
 */

const PREFIJO_TOKEN = 'fin_mcp_';
const MAX_CONEXIONES = 10;

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function aVista(c) {
  return {
    id: c.id,
    nombre: c.nombre,
    puedeRegistrar: c.puedeRegistrar,
    prefijo: c.prefijo,
    ultimoUso: c.ultimoUso,
    creadoEn: c.creadoEn,
  };
}

export async function listarConexiones(usuarioActual) {
  const conexiones = await prisma.conexionMcp.findMany({
    where: { usuarioId: usuarioActual.id },
    orderBy: { creadoEn: 'desc' },
  });
  return conexiones.map((c) => ({
    ...aVista(c),
    // Una conexión creada antes de cambiar la contraseña o cerrar las demás
    // sesiones ya no sirve: se muestra para que la borre y cree otra.
    vigente: c.sesionVersion === usuarioActual.sesionVersion,
  }));
}

export async function crearConexion(usuarioActual, { nombre, puedeRegistrar, password }, ip = 'desconocida') {
  // Una conexión da acceso a todos tus datos: se confirma con la contraseña,
  // con el mismo límite de intentos que el login y los códigos de recuperación.
  const clave = `login:u:${usuarioActual.usuario}:${ip}`;
  await revisarBloqueo(clave);
  if (!(await comparePassword(password, usuarioActual.passwordHash))) {
    const bloqueado = await sumarIntento(clave, { max: 5, ventanaMin: 15, bloqueoMin: 15 });
    throw new HttpError(bloqueado ? 429 : 400, bloqueado ? 'Demasiados intentos. Intenta de nuevo en 15 minutos.' : 'La contraseña no es correcta');
  }
  await limpiarIntentos(clave);

  const cuantas = await prisma.conexionMcp.count({ where: { usuarioId: usuarioActual.id } });
  if (cuantas >= MAX_CONEXIONES) {
    throw new HttpError(409, `Puedes tener hasta ${MAX_CONEXIONES} conexiones. Borra una que ya no uses.`);
  }
  const token = PREFIJO_TOKEN + crypto.randomBytes(32).toString('base64url');
  const conexion = await prisma.conexionMcp.create({
    data: {
      usuarioId: usuarioActual.id,
      nombre,
      puedeRegistrar,
      tokenHash: hashToken(token),
      prefijo: token.slice(0, PREFIJO_TOKEN.length + 4),
      sesionVersion: usuarioActual.sesionVersion,
    },
  });
  return { conexion: { ...aVista(conexion), vigente: true }, token };
}

export async function eliminarConexion(usuarioActual, id) {
  const { count } = await prisma.conexionMcp.deleteMany({ where: { id, usuarioId: usuarioActual.id } });
  if (count === 0) throw new HttpError(404, 'Conexión no encontrada');
}

/**
 * Valida el token de una petición al servidor MCP. Devuelve el usuario y la
 * conexión, o null si el token no existe o ya no está vigente.
 */
export async function autenticarToken(token) {
  if (typeof token !== 'string' || !token.startsWith(PREFIJO_TOKEN) || token.length > 200) return null;
  const conexion = await prisma.conexionMcp.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { usuario: true },
  });
  if (!conexion || conexion.usuario.sesionVersion !== conexion.sesionVersion) return null;

  // Último uso con resolución de una hora: no escribir en cada llamada.
  const haceUnaHora = Date.now() - 60 * 60 * 1000;
  if (!conexion.ultimoUso || conexion.ultimoUso.getTime() < haceUnaHora) {
    await prisma.conexionMcp.update({ where: { id: conexion.id }, data: { ultimoUso: new Date() } });
  }
  const { usuario, ...resto } = conexion;
  return { usuario, conexion: resto };
}
