import { asyncHandler } from '../../middleware/asyncHandler.js';
import { obtenerResumenPersonal, obtenerInformeGastoPersonal } from './resumenPersonal.service.js';
import { leerCiclo } from '../../utils/cicloQuery.js';

export const getResumenPersonal = asyncHandler(async (req, res) => {
  const resumen = await obtenerResumenPersonal(req.usuario, leerCiclo(req.query));
  res.json(resumen);
});

export const getInformeGasto = asyncHandler(async (req, res) => {
  res.json(await obtenerInformeGastoPersonal(req.usuario, leerCiclo(req.query)));
});
