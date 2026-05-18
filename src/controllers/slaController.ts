import { Request, Response } from 'express';
import { SlaService } from '../services/SlaService';
import { sendSuccess } from '../utils/response';

export async function getSlaStats(_req: Request, res: Response): Promise<void> {
  const stats = await SlaService.getStats();
  sendSuccess(res, stats);
}

export async function listSlaBreaches(req: Request, res: Response): Promise<void> {
  const { prisma } = await import('../config/database');
  const page = Number(req.query.page) || 1;
  const limit = Number(req.query.limit) || 20;
  const skip = (page - 1) * limit;

  const [breaches, total] = await Promise.all([
    prisma.leadSlaLog.findMany({
      where: { status: 'breached' },
      skip,
      take: limit,
      orderBy: { slaDeadline: 'desc' },
      include: {
        lead: {
          select: { id: true, name: true, assignedAgentId: true },
        },
      },
    }),
    prisma.leadSlaLog.count({ where: { status: 'breached' } }),
  ]);

  sendSuccess(res, breaches, 200, { page, limit, total });
}

export async function listPendingSlas(_req: Request, res: Response): Promise<void> {
  const { prisma } = await import('../config/database');
  const pending = await prisma.leadSlaLog.findMany({
    where: { status: 'pending' },
    orderBy: { slaDeadline: 'asc' },
    include: {
      lead: { select: { id: true, name: true, assignedAgentId: true } },
    },
  });
  sendSuccess(res, pending);
}
