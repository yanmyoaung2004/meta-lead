import { prisma } from '../config/database';

export interface CreateAgentParams {
  name: string;
  email: string;
  phone?: string;
  avatarUrl?: string;
}

export class AgentService {
  static async listAgents(includeInactive = false) {
    const where = includeInactive ? {} : { isActive: true };
    return prisma.agent.findMany({
      where,
      orderBy: { name: 'asc' },
    });
  }

  static async getById(agentId: number) {
    return prisma.agent.findUnique({ where: { id: agentId } });
  }

  static async createAgent(params: CreateAgentParams) {
    return prisma.agent.create({ data: params });
  }

  static async updateAgent(agentId: number, data: Partial<{ name: string; email: string; phone: string; avatarUrl: string; isActive: boolean }>) {
    return prisma.agent.update({ where: { id: agentId }, data });
  }

  static async deactivateAgent(agentId: number) {
    return prisma.agent.update({
      where: { id: agentId },
      data: { isActive: false },
    });
  }

  static async getActiveAgents() {
    return prisma.agent.findMany({
      where: { isActive: true },
      orderBy: { assignedLeadsCount: 'asc' },
    });
  }

  static async incrementAssignedCount(agentId: number) {
    return prisma.agent.update({
      where: { id: agentId },
      data: { assignedLeadsCount: { increment: 1 } },
    });
  }
}
