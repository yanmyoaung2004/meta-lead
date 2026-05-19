import { Request, Response } from 'express';
import { AgentService } from '../services/AgentService';
import { ApiError } from '../utils/ApiError';
import { sendSuccess, sendCreated } from '../utils/response';

export async function listAgents(req: Request, res: Response): Promise<void> {
  const includeInactive = req.query.includeInactive === 'true';
  const agents = await AgentService.listAgents(includeInactive);
  sendSuccess(res, agents);
}

export async function getAgent(req: Request, res: Response): Promise<void> {
  const id = Number(req.params.id);
  const agent = await AgentService.getById(id);
  if (!agent) throw ApiError.notFound(`Agent ${id} not found`);
  sendSuccess(res, agent);
}

export async function createAgent(req: Request, res: Response): Promise<void> {
  const { name, email, phone, avatarUrl } = req.body;
  if (!name || !email) throw ApiError.badRequest('Name and email are required');

  const agent = await AgentService.createAgent({ name, email, phone, avatarUrl });
  sendCreated(res, agent);
}

export async function updateAgent(req: Request, res: Response): Promise<void> {
  const id = Number(req.params.id);
  const agent = await AgentService.updateAgent(id, req.body);
  sendSuccess(res, agent);
}

export async function getAgentLeads(req: Request, res: Response): Promise<void> {
  const id = Number(req.params.id);
  const { prisma } = await import('../config/database');

  const leads = await prisma.lead.findMany({
    where: { assignedAgentId: id },
    orderBy: { createdAt: 'desc' } as any,
    include: { slaLogs: { orderBy: { assignedAt: 'desc' } as any, take: 1 } },
  });

  sendSuccess(res, leads);
}
