import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.js';
import { getCuentasHogar, postPagarCuota, postDeshacerPago, patchCuota, getCuota } from './cuentasHogar.controller.js';

export const cuentasHogarRouter = Router();

cuentasHogarRouter.use(requireAuth);
cuentasHogarRouter.get('/', getCuentasHogar);
cuentasHogarRouter.get('/:id', getCuota);
cuentasHogarRouter.patch('/:id', patchCuota);
cuentasHogarRouter.post('/:id/pagar', postPagarCuota);
cuentasHogarRouter.post('/:id/deshacer-pago', postDeshacerPago);
