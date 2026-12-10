import { fechaApp, MONTO_MAX } from '../../utils/validacion.js';
import { z } from 'zod';

export const crearGastoFijoSchema = z.object({
  nombre: z.string().trim().min(1).max(100),
  monto: z.number().int().positive().max(MONTO_MAX),
  frecuencia: z.enum(['semanal', 'quincenal', 'mensual']),
  fechaInicio: fechaApp,
  modoCobro: z.enum(['automatico', 'manual']),
  esObligatorio: z.boolean().optional(),
  metodoPagoIdDefault: z.string().uuid().nullable().optional(),
  categoriaId: z.string().uuid().nullable().optional(),
});

export const actualizarGastoFijoSchema = z.object({
  nombre: z.string().trim().min(1).max(100).optional(),
  monto: z.number().int().positive().max(MONTO_MAX).optional(),
  frecuencia: z.enum(['semanal', 'quincenal', 'mensual']).optional(),
  modoCobro: z.enum(['automatico', 'manual']).optional(),
  esObligatorio: z.boolean().optional(),
  metodoPagoIdDefault: z.string().uuid().nullable().optional(),
  categoriaId: z.string().uuid().nullable().optional(),
  activo: z.boolean().optional(),
  // Desde cuándo generar al reactivarlo o cambiarle la frecuencia (por defecto, hoy).
  generarDesde: fechaApp.optional(),
});

// Ocurrencia de un fijo que se crea antes de su fecha para pagarla por adelantado.
export const ocurrenciaFijoSchema = z.object({ fecha: fechaApp });
