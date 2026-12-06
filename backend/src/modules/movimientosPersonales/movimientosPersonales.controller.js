import { z } from 'zod';
import { asyncHandler } from '../../middleware/asyncHandler.js';
import { listarMovimientosPersonales } from './movimientosPersonales.service.js';

const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional();
const idOSin = z.string().max(64).optional();

const consultaSchema = z.object({
  tipo: z.enum(['todos', 'gastos', 'ingresos', 'compras']).default('todos'),
  q: z.string().max(100).optional(),
  categoriaId: idOSin,
  metodoPagoId: idOSin,
  desde: fecha,
  hasta: fecha,
  cursor: z.string().max(200).optional(),
  limite: z.coerce.number().int().min(1).max(100).default(30),
  // "gasto:<id>" o "ingreso:<id>": la primera página llega hasta ese movimiento.
  incluir: z.string().max(80).optional(),
});

export const getMovimientos = asyncHandler(async (req, res) => {
  const opciones = consultaSchema.parse(req.query);
  res.json(await listarMovimientosPersonales(req.usuario, opciones));
});
