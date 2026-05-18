import { AgentService } from './AgentService';
import { LeadService } from './LeadService';
import { ApiError } from '../utils/ApiError';
import { logger } from '../config/logger';

const ROUND_ROBIN_KEY = 'roundrobin:pointer';

/**
 * Round-robin dispatcher that assigns leads to the next available agent.
 * Uses Redis atomic INCR for the pointer to ensure correctness across
 * multiple worker instances.
 */
export class RoundRobinDispatcher {
  /**
   * Assign a lead to the next available agent using round-robin.
   * Returns the assigned agent ID, or null if no agents are available.
   */
  static async assignLead(leadId: number): Promise<number | null> {
    const activeAgents = await AgentService.getActiveAgents();

    if (activeAgents.length === 0) {
      logger.warn('No active agents available for assignment');
      return null;
    }

    // Use Redis INCR for atomic round-robin pointer
    const { getRedis } = await import('../config/redis');
    const redis = getRedis();
    const pointer = await redis.incr(ROUND_ROBIN_KEY);
    const index = (pointer - 1) % activeAgents.length;
    const selectedAgent = activeAgents[index];

    // Assign lead to agent
    await LeadService.assignAgent(leadId, selectedAgent.id);
    await AgentService.incrementAssignedCount(selectedAgent.id);

    logger.info(
      { leadId, agentId: selectedAgent.id, agentName: selectedAgent.name },
      'Lead assigned via round-robin'
    );

    return selectedAgent.id;
  }

  /**
   * Manually reassign a lead to a specific agent.
   */
  static async reassignLead(leadId: number, agentId: number): Promise<void> {
    const agent = await AgentService.getById(agentId);
    if (!agent) {
      throw ApiError.notFound(`Agent ${agentId} not found`);
    }

    // Release old agent's count if lead was previously assigned
    const lead = await LeadService.getById(leadId);
    if (!lead) {
      throw ApiError.notFound(`Lead ${leadId} not found`);
    }

    if (lead.assignedAgentId && lead.assignedAgentId !== agentId) {
      // Decrement old agent's count
      await prismaUpdateAgentCount(lead.assignedAgentId, -1);
    }

    await LeadService.assignAgent(leadId, agentId);
    await AgentService.incrementAssignedCount(agentId);

    logger.info({ leadId, agentId }, 'Lead reassigned manually');
  }

  /**
   * Reset the round-robin pointer (e.g., when agents are reconfigured).
   */
  static async resetPointer(): Promise<void> {
    const { getRedis } = await import('../config/redis');
    const redis = getRedis();
    await redis.del(ROUND_ROBIN_KEY);
    logger.info('Round-robin pointer reset');
  }
}

// Helper to avoid circular dependency with AgentService
async function prismaUpdateAgentCount(agentId: number, delta: number): Promise<void> {
  const { prisma } = await import('../config/database');
  await prisma.agent.update({
    where: { id: agentId },
    data: { assignedLeadsCount: { increment: delta } },
  });
}
