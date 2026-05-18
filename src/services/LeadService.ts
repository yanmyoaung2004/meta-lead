import { prisma } from '../config/database';
import { logger } from '../config/logger';

export interface CreateLeadParams {
  source: 'meta' | 'manual' | 'website';
  externalLeadId?: string;
  name?: string;
  phone?: string;
  email?: string;
}

export interface MessagePayload {
  messageId: string;
  content: string;
  contentType: 'text' | 'template';
  direction: 'inbound' | 'outbound';
}

export class LeadService {
  static async findByExternalId(externalLeadId: string) {
    return prisma.lead.findFirst({
      where: { externalLeadId },
      include: { messages: { orderBy: { sentAt: 'desc' }, take: 10 } },
    });
  }

  static async findByPhone(phone: string) {
    return prisma.lead.findFirst({
      where: { phone },
      include: { messages: { orderBy: { sentAt: 'desc' }, take: 10 } },
    });
  }

  static async createLead(params: CreateLeadParams) {
    const lead = await prisma.lead.create({
      data: {
        source: params.source,
        currentStage: 'lead',
        externalLeadId: params.externalLeadId,
        name: params.name,
        phone: params.phone,
        email: params.email,
      },
    });
    logger.info({ leadId: lead.id, source: lead.source }, 'Lead created');
    return lead;
  }

  static async getById(leadId: number) {
    return prisma.lead.findUnique({
      where: { id: leadId },
      include: {
        assignedAgent: true,
        slaLogs: { orderBy: { assignedAt: 'desc' }, take: 1 },
        messages: { orderBy: { sentAt: 'desc' }, take: 50 },
      },
    });
  }

  static async assignAgent(leadId: number, agentId: number) {
    return prisma.lead.update({
      where: { id: leadId },
      data: { assignedAgentId: agentId },
    });
  }

  static async addMessage(leadId: number, payload: MessagePayload) {
    return prisma.leadMessage.create({
      data: {
        leadId,
        messageId: payload.messageId,
        direction: payload.direction,
        contentType: payload.contentType,
        content: payload.content,
      },
    });
  }

  static async updateStage(leadId: number, stage: 'lead' | 'contacted' | 'qualified' | 'converted' | 'lost') {
    return prisma.lead.update({
      where: { id: leadId },
      data: { currentStage: stage },
    });
  }

  static async muteBot(leadId: number) {
    return prisma.lead.update({
      where: { id: leadId },
      data: { isBotMuted: true },
    });
  }

  static async unmuteBot(leadId: number) {
    return prisma.lead.update({
      where: { id: leadId },
      data: { isBotMuted: false },
    });
  }
}
