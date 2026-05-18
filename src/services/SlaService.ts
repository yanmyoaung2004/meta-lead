import { prisma } from '../config/database';
import { config } from '../config';
import { logger } from '../config/logger';

export class SlaService {
  /**
   * Log a new SLA entry when a lead is assigned to an agent.
   * Sets sla_deadline = NOW() + SLA_RESPONSE_MINUTES.
   */
  static async logAssignment(leadId: number): Promise<void> {
    const now = new Date();
    const deadline = new Date(now.getTime() + config.sla.responseMinutes * 60_000);

    await prisma.leadSlaLog.create({
      data: {
        leadId,
        assignedAt: now,
        slaDeadline: deadline,
        status: 'pending',
      },
    });

    logger.info({ leadId, slaDeadline: deadline.toISOString() }, 'SLA deadline set');
  }

  /**
   * Mark the first response for a lead's SLA log.
   * Called when an agent sends their first manual message to the lead.
   */
  static async markFirstResponse(leadId: number): Promise<void> {
    const slaLog = await prisma.leadSlaLog.findFirst({
      where: { leadId, firstResponseAt: null },
      orderBy: { assignedAt: 'desc' },
    });

    if (!slaLog) {
      logger.warn({ leadId }, 'No pending SLA log found for first response');
      return;
    }

    const now = new Date();
    const responseTimeSeconds = Math.floor(
      (now.getTime() - slaLog.assignedAt.getTime()) / 1000
    );

    await prisma.leadSlaLog.update({
      where: { id: slaLog.id },
      data: {
        firstResponseAt: now,
        responseTimeSeconds,
        status: 'responded',
      },
    });

    logger.info(
      { leadId, responseTimeSeconds },
      'First response tracked'
    );
  }

  /**
   * Get SLA statistics for the dashboard.
   */
  static async getStats() {
    const [total, breached, responded, avgResponseTime] = await Promise.all([
      prisma.leadSlaLog.count(),
      prisma.leadSlaLog.count({ where: { status: 'breached' } }),
      prisma.leadSlaLog.count({ where: { status: 'responded' } }),
      prisma.leadSlaLog.aggregate({
        _avg: { responseTimeSeconds: true },
        where: { responseTimeSeconds: { not: null } },
      }),
    ]);

    return {
      total,
      breached,
      responded,
      pending: total - breached - responded,
      breachRate: total > 0 ? (breached / total) * 100 : 0,
      avgResponseTimeSeconds: avgResponseTime._avg.responseTimeSeconds ?? 0,
    };
  }
}
