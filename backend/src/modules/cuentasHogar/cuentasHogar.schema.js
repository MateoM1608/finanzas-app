import { fechaApp, MONTO_MAX } from '../../utils/validacion.js';
import { z } from 'zod';

export const pagarCuotaSchema = z.object({
  monto: z.number().int().positive().max(MONTO_MAX).optional(),
  pagoUsuarioId: z.string().uuid().optional(),
  fechaPago: fechaApp.optional(),
  metodoPagoId: z.string().uuid().nullable().optional(),
});

// Editar una cuota (ya pagada, o el valor esperado de una por pagar).
export const editarCuotaSchema = z.object({
  monto: z.number().int().positive().max(MONTO_MAX).optional(),
  pagoUsuarioId: z.string().uuid().optional(),
  fechaPago: fechaApp.optional(),
  metodoPagoId: z.string().uuid().nullable().optional(),
  repartos: z
    .array(z.object({ usuarioId: z.string().uuid(), monto: z.number().int().min(0).max(MONTO_MAX) }))
    .max(50)
    .optional(),
});
