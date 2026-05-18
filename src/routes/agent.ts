import { Router } from 'express';
import { asyncHandler } from '../utils/asyncHandler';
import { listAgents, getAgent, createAgent, updateAgent, getAgentLeads } from '../controllers/agentController';

const router = Router();

router.get('/', asyncHandler(listAgents));
router.post('/', asyncHandler(createAgent));
router.get('/:id', asyncHandler(getAgent));
router.patch('/:id', asyncHandler(updateAgent));
router.get('/:id/leads', asyncHandler(getAgentLeads));

export { router as agentRoutes };
