import { prisma } from '../config/database';
import { logger } from '../config/logger';
import { SlaService } from './SlaService';

export class MuterService {
  /**
   * Called when an agent sends their first manual message to a lead.
   * This mutes the bot and tracks the first response time.
   */
  static async onAgentMessageSent(leadId: number): Promise<void> {
    const lead = await prisma.lead.findUnique({ where: { id: leadId } });
    if (!lead) {
      logger.warn({ leadId }, 'Cannot mute bot: lead not found');
      return;
    }

    if (!lead.isBotMuted) {
      await prisma.lead.update({
        where: { id: leadId },
        data: { isBotMuted: true },
      });
      logger.info({ leadId }, 'Bot auto-muted after agent message');
    }

    // Track first response for SLA
    await SlaService.markFirstResponse(leadId);
  }

  /**
   * Check if a lead's bot is muted before sending automated messages.
   * Returns true if the automated message should be suppressed.
   */
  static async shouldSuppressAutomation(leadId: number): Promise<boolean> {
    const lead = await prisma.lead.findUnique({
      where: { id: leadId },
      select: { isBotMuted: true },
    });

    return lead?.isBotMuted ?? false;
  }

  /**
   * Manually unmute a lead's bot automation.
   */
  static async unmute(leadId: number): Promise<void> {
    await prisma.lead.update({
      where: { id: leadId },
      data: { isBotMuted: false },
    });
    logger.info({ leadId }, 'Bot manually unmuted');
  }
}
