import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.js';
import { getResumenPersonal, getInformeGasto } from './resumenPersonal.controller.js';

export const resumenPersonalRouter = Router();

resumenPersonalRouter.use(requireAuth);
resumenPersonalRouter.get('/', getResumenPersonal);
resumenPersonalRouter.get('/informe-gasto', getInformeGasto);
