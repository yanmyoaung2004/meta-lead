import { prisma } from '../config/database';
import { logger } from '../config/logger';
import type { PlatformType } from '../providers/SocialMediaProvider';

export interface CreateLeadParams {
  source: 'meta' | 'manual' | 'website' | 'tiktok' | 'linkedin';
  platform?: 'meta' | 'tiktok' | 'linkedin';
  externalLeadId?: string;
  platformConversationId?: string;
  socialAccountId?: number;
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
  static async findByPlatformExternalId(platform: PlatformType, externalId: string) {
    return prisma.lead.findFirst({
      where: { platform, externalLeadId: externalId },
      include: { messages: { orderBy: { sentAt: 'desc' as any }, take: 10 } },
    });
  }

  static async findByPlatformPhone(platform: PlatformType, phone: string) {
    return prisma.lead.findFirst({
      where: { platform, phone },
      include: { messages: { orderBy: { sentAt: 'desc' as any }, take: 10 } },
    });
  }

  /**
   * @deprecated Use findByPlatformExternalId instead.
   */
  static async findByExternalId(externalLeadId: string) {
    return prisma.lead.findFirst({
      where: { externalLeadId },
      include: { messages: { orderBy: { sentAt: 'desc' as any }, take: 10 } },
    });
  }

  /**
   * @deprecated Use findByPlatformPhone instead.
   */
  static async findByPhone(phone: string) {
    return prisma.lead.findFirst({
      where: { phone },
      include: { messages: { orderBy: { sentAt: 'desc' as any }, take: 10 } },
    });
  }

  static async createLead(params: CreateLeadParams) {
    const lead = await prisma.lead.create({
      data: {
        source: params.source,
        platform: params.platform ?? 'meta',
        currentStage: 'lead',
        externalLeadId: params.externalLeadId,
        platformConversationId: params.platformConversationId,
        socialAccountId: params.socialAccountId,
        name: params.name,
        phone: params.phone,
        email: params.email,
      },
    });
    logger.info({ leadId: lead.id, source: lead.source, platform: lead.platform }, 'Lead created');
    return lead;
  }

  static async getById(leadId: number) {
    return prisma.lead.findUnique({
      where: { id: leadId },
      include: {
        assignedAgent: true,
        slaLogs: { orderBy: { assignedAt: 'desc' as any }, take: 1 },
        messages: { orderBy: { sentAt: 'desc' as any }, take: 50 },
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
