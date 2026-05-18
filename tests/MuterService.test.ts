import { describe, it, expect, vi } from 'vitest';

vi.mock('../src/config/index', () => ({
  config: {
    port: 3000,
    nodeEnv: 'test',
    isProduction: false,
    databaseUrl: 'postgresql://test:test@localhost:5432/test',
    redisUrl: 'redis://localhost:6379',
    meta: {
      pageAccessToken: 'test',
      appSecret: 'test',
      verifyToken: 'test_verify_token',
    },
    sla: { responseMinutes: 15 },
    cors: { origin: '*' },
  },
}));

const mockPrisma = vi.hoisted(() => ({
  lead: {
    findUnique: vi.fn(),
    update: vi.fn(),
  },
}));

vi.mock('../src/config/database', () => ({
  prisma: mockPrisma,
}));

import { MuterService } from '../src/services/MuterService';

describe('MuterService', () => {
  it('shouldSuppressAutomation returns true when lead is muted', async () => {
    mockPrisma.lead.findUnique.mockResolvedValue({ isBotMuted: true });
    const result = await MuterService.shouldSuppressAutomation(1);
    expect(result).toBe(true);
  });

  it('shouldSuppressAutomation returns false when lead is not muted', async () => {
    mockPrisma.lead.findUnique.mockResolvedValue({ isBotMuted: false });
    const result = await MuterService.shouldSuppressAutomation(1);
    expect(result).toBe(false);
  });

  it('shouldSuppressAutomation returns false when lead not found', async () => {
    mockPrisma.lead.findUnique.mockResolvedValue(null);
    const result = await MuterService.shouldSuppressAutomation(999);
    expect(result).toBe(false);
  });
});
