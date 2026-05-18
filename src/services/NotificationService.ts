import { emitToAgent, emitToAdmin } from '../websocket';
import { logger } from '../config/logger';

export class NotificationService {
  static notifyLeadAssigned(agentId: number, leadId: number, name: string | null, phone: string | null, source: string | null, slaDeadline: string): void {
    emitToAgent(agentId, 'lead:assigned', {
      leadId,
      name: name ?? 'Unknown',
      phone: phone ?? '',
      source,
      slaDeadline,
    });
    logger.debug({ agentId, leadId }, 'WebSocket notification sent: lead:assigned');
  }

  static notifySlaBreached(leadId: number, agentId: number | null, slaLogId: number): void {
    emitToAdmin('sla:breached', {
      leadId,
      agentId,
      slaLogId,
      timestamp: new Date().toISOString(),
    });
    logger.warn({ leadId, agentId }, 'WebSocket notification sent: sla:breached');
  }

  static notifyNewMessage(agentId: number, leadId: number, content: string): void {
    emitToAgent(agentId, 'lead:newMessage', {
      leadId,
      content,
      timestamp: new Date().toISOString(),
    });
  }
}
