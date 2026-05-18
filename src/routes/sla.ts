import { Router } from 'express';
import { asyncHandler } from '../utils/asyncHandler';
import { getSlaStats, listSlaBreaches, listPendingSlas } from '../controllers/slaController';

const router = Router();

router.get('/stats', asyncHandler(getSlaStats));
router.get('/breaches', asyncHandler(listSlaBreaches));
router.get('/pending', asyncHandler(listPendingSlas));

export { router as slaRoutes };
