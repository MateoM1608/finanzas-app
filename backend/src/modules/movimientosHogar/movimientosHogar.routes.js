import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.js';
import { getMovimientosHogar } from './movimientosHogar.controller.js';

export const movimientosHogarRouter = Router();

movimientosHogarRouter.use(requireAuth);
movimientosHogarRouter.get('/', getMovimientosHogar);
