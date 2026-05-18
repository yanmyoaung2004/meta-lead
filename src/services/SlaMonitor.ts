import { prisma } from '../config/database';
import { logger } from '../config/logger';

export class SlaMonitor {
  private static intervalId: ReturnType<typeof setInterval> | null = null;

  /**
   * Start the SLA monitor. Runs every 30 seconds checking for breached SLAs.
   */
  static start(intervalMs = 30_000): void {
    if (this.intervalId) {
      logger.warn('SLA monitor is already running');
      return;
    }

    logger.info({ intervalMs }, 'SLA monitor started');
    this.intervalId = setInterval(() => this.checkBreaches(), intervalMs);
  }

  /**
   * Stop the SLA monitor.
   */
  static stop(): void {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
      logger.info('SLA monitor stopped');
    }
  }

  /**
   * Check for overdue SLAs and mark them as breached.
   */
  static async checkBreaches(): Promise<void> {
    try {
      const now = new Date();

      const breachedLogs = await prisma.leadSlaLog.findMany({
        where: {
          status: 'pending',
          slaDeadline: { lt: now },
        },
        include: {
          lead: {
            select: {
              id: true,
              name: true,
              assignedAgentId: true,
            },
          },
        },
      });

      if (breachedLogs.length === 0) return;

      const breachedIds = breachedLogs.map((log) => log.id);

      await prisma.leadSlaLog.updateMany({
        where: { id: { in: breachedIds } },
        data: { status: 'breached' },
      });

      for (const log of breachedLogs) {
        const leadName = log.lead?.name ?? `Lead #${log.lead?.id}`;
        logger.warn(
          {
            slaLogId: log.id,
            leadId: log.leadId,
            assignedAt: log.assignedAt.toISOString(),
            slaDeadline: log.slaDeadline.toISOString(),
            agentId: log.lead?.assignedAgentId,
          },
          `SLA breached for ${leadName}`
        );
      }
    } catch (err) {
      logger.error({ err }, 'SLA breach check failed');
    }
  }
}
