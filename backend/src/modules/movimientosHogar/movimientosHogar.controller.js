import { z } from 'zod';
import { asyncHandler } from '../../middleware/asyncHandler.js';
import { listarMovimientosHogar } from './movimientosHogar.service.js';

const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional();

const consultaSchema = z.object({
  tipo: z.enum(['todos', 'gastos', 'compras', 'cuentas']).default('todos'),
  q: z.string().max(100).optional(),
  categoriaId: z.string().max(64).optional(),
  pagoUsuarioId: z.string().max(64).optional(),
  desde: fecha,
  hasta: fecha,
  cursor: z.string().max(200).optional(),
  limite: z.coerce.number().int().min(1).max(100).default(30),
  // "gasto:<id>", "compra:<id>" o "cuenta:<id>": la primera página llega hasta ese gasto.
  incluir: z.string().max(80).optional(),
});

export const getMovimientosHogar = asyncHandler(async (req, res) => {
  res.json(await listarMovimientosHogar(req.usuario, consultaSchema.parse(req.query)));
});
