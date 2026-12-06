import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.js';
import { getMovimientos } from './movimientosPersonales.controller.js';

export const movimientosPersonalesRouter = Router();

movimientosPersonalesRouter.use(requireAuth);
movimientosPersonalesRouter.get('/', getMovimientos);
