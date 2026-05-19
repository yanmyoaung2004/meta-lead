import { describe, it, expect, vi } from 'vitest';
import { TikTokProvider } from '../../../src/providers/tiktok/TikTokProvider';
import { runProviderContractTests } from '../contract/SocialMediaProviderContract';

vi.mock('../../../src/config/index', () => ({
  config: {
    meta: { pageAccessToken: '', appSecret: '', verifyToken: '' },
    tiktok: { appId: 'test-app', appSecret: 'test-secret', accessToken: 'test-token' },
    linkedin: { clientId: undefined, clientSecret: undefined, accessToken: undefined },
    sla: { responseMinutes: 15 },
    cors: { origin: '*' },
    port: 3000,
    nodeEnv: 'test',
    isProduction: false,
    databaseUrl: 'postgresql://test:test@localhost:5432/test',
    redisUrl: 'redis://localhost:6379',
  },
}));

vi.mock('../../../src/config/logger', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}));

const provider = new TikTokProvider();

runProviderContractTests(provider, 'TikTokProvider');

describe('TikTokProvider specific', () => {
  describe('verifyWebhookSignature', () => {
    it('fails when signature header is missing', async () => {
      const result = await provider.verifyWebhookSignature(Buffer.from('{}'), {});
      expect(result.verified).toBe(false);
      expect(result.reason).toContain('Missing');
    });

    it('fails with invalid signature', async () => {
      const result = await provider.verifyWebhookSignature(Buffer.from('{}'), {
        'x-tiktok-webhook-signature': 'invalid',
      });
      expect(result.verified).toBe(false);
    });
  });

  describe('handleChallengeResponse', () => {
    it('accepts challenge with challenge_code', async () => {
      const result = await provider.handleChallengeResponse({ challenge_code: 'abc123' });
      expect(result.accepted).toBe(true);
      expect(result.challengeResponse).toBe('abc123');
    });

    it('rejects without challenge_code', async () => {
      const result = await provider.handleChallengeResponse({});
      expect(result.accepted).toBe(false);
      expect(result.statusCode).toBe(403);
    });
  });

  describe('parseWebhookEvents', () => {
    it('parses message event into inbound_message', async () => {
      const payload = {
        event_list: [{
          type: 'message',
          message_id: 'msg_123',
          sender: { open_id: 'open_456', display_name: 'Test User' },
          recipient: { open_id: 'bot_789' },
          content: { text: 'Hello from TikTok' },
          timestamp: 1700000000000,
        }],
      };
      const events = await provider.parseWebhookEvents(payload);
      expect(events).toHaveLength(1);
      expect(events[0].kind).toBe('inbound_message');
      if (events[0].kind === 'inbound_message') {
        expect(events[0].message.senderId).toBe('open_456');
        expect(events[0].message.text).toBe('Hello from TikTok');
      }
    });

    it('returns empty array for unknown event types', async () => {
      const events = await provider.parseWebhookEvents({ event_list: [{ type: 'unknown' }] });
      expect(events).toEqual([]);
    });
  });

  describe('capabilities', () => {
    it('returns correct capabilities', () => {
      expect(provider.capabilities.messaging).toBe(true);
      expect(provider.capabilities.leadForms).toBe(false);
      expect(provider.capabilities.tokenRotationIntervalSec).toBe(7200);
    });
  });
});
