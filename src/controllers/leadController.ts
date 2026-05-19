import { Request, Response } from 'express';
import { LeadService } from '../services/LeadService';
import { MuterService } from '../services/MuterService';
import { ApiError } from '../utils/ApiError';
import { sendSuccess, sendNoContent } from '../utils/response';
import { z } from 'zod';

const listQuerySchema = z.object({
  page: z.coerce.number().positive().default(1),
  limit: z.coerce.number().positive().max(100).default(20),
  stage: z.enum(['lead', 'contacted', 'qualified', 'converted', 'lost']).optional(),
  source: z.enum(['meta', 'manual', 'website']).optional(),
  agentId: z.coerce.number().optional(),
});

export async function listLeads(req: Request, res: Response): Promise<void> {
  const query = listQuerySchema.parse(req.query);
  const { prisma } = await import('../config/database');
  const skip = (query.page - 1) * query.limit;

  const where: Record<string, unknown> = {};
  if (query.stage) where.currentStage = query.stage;
  if (query.source) where.source = query.source;
  if (query.agentId) where.assignedAgentId = query.agentId;

  const [leads, total] = await Promise.all([
    prisma.lead.findMany({
      where,
      skip,
      take: query.limit,
      orderBy: { createdAt: 'desc' } as any,
      include: { assignedAgent: { select: { id: true, name: true } } },
    }),
    prisma.lead.count({ where }),
  ]);

  sendSuccess(res, leads, 200, {
    page: query.page,
    limit: query.limit,
    total,
    totalPages: Math.ceil(total / query.limit),
  });
}

export async function getLead(req: Request, res: Response): Promise<void> {
  const id = Number(req.params.id);
  const lead = await LeadService.getById(id);
  if (!lead) throw ApiError.notFound(`Lead ${id} not found`);
  sendSuccess(res, lead);
}

export async function updateLead(req: Request, res: Response): Promise<void> {
  const id = Number(req.params.id);
  const { currentStage, assignedAgentId, name, phone, email } = req.body;

  const { prisma } = await import('../config/database');
  const lead = await prisma.lead.update({
    where: { id },
    data: { currentStage, assignedAgentId, name, phone, email },
  });

  sendSuccess(res, lead);
}

export async function getLeadMessages(req: Request, res: Response): Promise<void> {
  const id = Number(req.params.id);
  const { prisma } = await import('../config/database');

  const messages = await prisma.leadMessage.findMany({
    where: { leadId: id },
    orderBy: { sentAt: 'asc' },
  });

  sendSuccess(res, messages);
}

export async function muteBot(req: Request, res: Response): Promise<void> {
  const id = Number(req.params.id);
  await LeadService.muteBot(id);
  sendNoContent(res);
}

export async function unmuteBot(req: Request, res: Response): Promise<void> {
  const id = Number(req.params.id);
  await MuterService.unmute(id);
  sendNoContent(res);
}
