import { Request, Response } from 'express';
import { SlaService } from '../services/SlaService';
import { sendSuccess } from '../utils/response';

export async function getDashboardSummary(_req: Request, res: Response): Promise<void> {
  const { prisma } = await import('../config/database');

  const [totalLeads, leadsByStage, slaStats, activeAgents] = await Promise.all([
    prisma.lead.count(),
    prisma.lead.groupBy({ by: ['currentStage'], _count: true }),
    SlaService.getStats(),
    prisma.agent.count({ where: { isActive: true } }),
  ]);

  const stageBreakdown = Object.fromEntries(
    leadsByStage.map((s) => [s.currentStage, s._count])
  );

  sendSuccess(res, {
    totalLeads,
    stageBreakdown,
    slaStats,
    activeAgents,
  });
}
