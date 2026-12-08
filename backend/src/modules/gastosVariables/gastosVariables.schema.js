import { fechaApp, MONTO_MAX } from '../../utils/validacion.js';
import { z } from 'zod';

const repartoItemSchema = z.object({
  usuarioId: z.string().uuid(),
  monto: z.number().int().nonnegative(),
});

export const crearGastoVariableSchema = z.object({
  item: z.string().trim().min(1).max(150),
  valorTotal: z.number().int().positive().max(MONTO_MAX),
  pagoUsuarioId: z.string().uuid(),
  fecha: fechaApp,
  metodoPagoId: z.string().uuid().nullable().optional(),
  categoriaId: z.string().uuid().nullable().optional(),
  repartos: z.array(repartoItemSchema).max(50).optional(),
});

export const actualizarGastoVariableSchema = z.object({
  item: z.string().trim().min(1).max(150).optional(),
  valorTotal: z.number().int().positive().max(MONTO_MAX).optional(),
  pagoUsuarioId: z.string().uuid().optional(),
  fecha: fechaApp.optional(),
  metodoPagoId: z.string().uuid().nullable().optional(),
  categoriaId: z.string().uuid().nullable().optional(),
  repartos: z.array(repartoItemSchema).max(50).optional(),
});

export const pagarCuotaVariableSchema = z.object({
  pagoUsuarioId: z.string().uuid().optional(),
  fechaPago: fechaApp.optional(),
  // Cuenta con que se pagó (solo quien paga). En una compra con crédito de
  // almacén (Addi…) es la cuenta de donde salió la plata, nunca el crédito.
  metodoPagoId: z.string().uuid().nullable().optional(),
});
