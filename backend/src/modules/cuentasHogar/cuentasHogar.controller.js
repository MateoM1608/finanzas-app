import { asyncHandler } from '../../middleware/asyncHandler.js';
import { pagarCuotaSchema, editarCuotaSchema } from './cuentasHogar.schema.js';
import { obtenerCuentasHogar, pagarCuota, deshacerPagoCuota, editarCuota, obtenerCuota } from './cuentasHogar.service.js';

export const getCuentasHogar = asyncHandler(async (req, res) => {
  res.json(await obtenerCuentasHogar(req.usuario));
});

export const postPagarCuota = asyncHandler(async (req, res) => {
  const data = pagarCuotaSchema.parse(req.body ?? {});
  const cuota = await pagarCuota(req.usuario, req.params.id, data);
  res.json({ cuota });
});

export const postDeshacerPago = asyncHandler(async (req, res) => {
  const cuota = await deshacerPagoCuota(req.usuario, req.params.id);
  res.json({ cuota });
});

export const patchCuota = asyncHandler(async (req, res) => {
  const data = editarCuotaSchema.parse(req.body ?? {});
  const cuota = await editarCuota(req.usuario, req.params.id, data);
  res.json({ cuota });
});

export const getCuota = asyncHandler(async (req, res) => {
  const cuota = await obtenerCuota(req.usuario, req.params.id);
  res.json({ cuota });
});
