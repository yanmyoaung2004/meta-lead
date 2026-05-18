import { Router } from 'express';
import { asyncHandler } from '../utils/asyncHandler';
import { getDashboardSummary } from '../controllers/dashboardController';

const router = Router();

router.get('/summary', asyncHandler(getDashboardSummary));

export { router as dashboardRoutes };
