import { Router } from 'express';
import { asyncHandler } from '../utils/asyncHandler';
import { listLeads, getLead, updateLead, getLeadMessages, muteBot, unmuteBot } from '../controllers/leadController';

const router = Router();

router.get('/', asyncHandler(listLeads));
router.get('/:id', asyncHandler(getLead));
router.patch('/:id', asyncHandler(updateLead));
router.get('/:id/messages', asyncHandler(getLeadMessages));
router.post('/:id/mute', asyncHandler(muteBot));
router.patch('/:id/unmute', asyncHandler(unmuteBot));

export { router as leadRoutes };
