import { ZodError } from 'zod';
import { Prisma } from '@prisma/client';

export class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export function errorHandler(err, req, res, next) { // eslint-disable-line no-unused-vars
  if (err instanceof ZodError) {
    return res.status(400).json({
      error: 'Datos inválidos',
      details: err.issues.map((issue) => ({
        campo: issue.path.join('.'),
        mensaje: issue.message,
      })),
    });
  }

  // Errores conocidos de Prisma que no son fallas del servidor: un registro
  // que ya no existe (borrado entre la consulta y la escritura) o un dato que
  // choca con uno único (doble clic, dos pestañas).
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2025') return res.status(404).json({ error: 'El registro ya no existe. Actualiza la pantalla.' });
    if (err.code === 'P2002') return res.status(409).json({ error: 'Ese registro ya existe. Actualiza la pantalla.' });
  }

  const status = err.status || 500;
  if (status >= 500) {
    // El detalle (p. ej. un error de Prisma con tablas y columnas) solo va al log.
    console.error(err);
    return res.status(status).json({ error: 'Ocurrió un error interno. Intenta de nuevo.' });
  }
  res.status(status).json({
    error: err.message || 'Error',
    details: err.details,
  });
}

export function notFoundHandler(req, res) {
  res.status(404).json({ error: 'Ruta no encontrada' });
}
