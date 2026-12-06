import { fechaApp, MONTO_MAX } from '../../utils/validacion.js';
import { z } from 'zod';
import { centavosUsd, tasaCambio } from '../../utils/dolares.js';

export const crearCompraPersonalSchema = z.object({
  descripcion: z.string().trim().min(1).max(255),
  montoTotal: z.number().int().positive().max(MONTO_MAX),
  numeroCuotas: z.number().int().min(2).max(72),
  fechaCompra: fechaApp.optional(),
  fechaPrimeraCuota: fechaApp,
  modoCobro: z.enum(['automatico', 'manual']),
  tasaMensual: z.number().min(0).max(10).optional(),
  sistemaInteres: z.enum(['capital_fijo', 'cuota_fija']).optional(),
  metodoPagoId: z.string().uuid().nullable().optional(),
  categoriaId: z.string().uuid().nullable().optional(),
  esObligatorio: z.boolean().optional(),
  // Compra que ya venía en curso: cuántas cuotas se pagaron antes de registrarla.
  cuotasPagadasAntes: z.number().int().min(0).max(71).optional(),
  // Compra en dólares (tarjeta de crédito): total en centavos de US$ y la
  // tasa; montoTotal se calcula con ellos.
  montoUsd: centavosUsd.nullable().optional(),
  trm: tasaCambio.nullable().optional(),
}).refine((d) => (d.cuotasPagadasAntes ?? 0) < d.numeroCuotas, {
  message: 'Las cuotas ya pagadas deben ser menos que el total de cuotas',
  path: ['cuotasPagadasAntes'],
});

export const sugerirPrimeraCuotaSchema = z.object({
  fechaCompra: fechaApp.optional(),
  metodoPagoId: z.string().uuid().optional(),
});

export const actualizarCompraPersonalSchema = z.object({
  descripcion: z.string().trim().min(1).max(255).optional(),
  montoTotal: z.number().int().positive().max(MONTO_MAX).optional(),
  numeroCuotas: z.number().int().min(2).max(72).optional(),
  fechaCompra: fechaApp.optional(),
  fechaPrimeraCuota: fechaApp.optional(),
  modoCobro: z.enum(['automatico', 'manual']).optional(),
  tasaMensual: z.number().min(0).max(10).optional(),
  sistemaInteres: z.enum(['capital_fijo', 'cuota_fija']).optional(),
  metodoPagoId: z.string().uuid().nullable().optional(),
  categoriaId: z.string().uuid().nullable().optional(),
  esObligatorio: z.boolean().optional(),
  cuotasPagadasAntes: z.number().int().min(0).max(71).optional(),
  montoUsd: centavosUsd.nullable().optional(),
  trm: tasaCambio.nullable().optional(),
});
