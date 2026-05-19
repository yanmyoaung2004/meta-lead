import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MetaProvider } from '../../../src/providers/meta/MetaProvider';
import { runProviderContractTests } from '../contract/SocialMediaProviderContract';

vi.mock('../../../src/config/index', () => ({
  config: {
    meta: {
      pageAccessToken: 'test-page-token',
      appSecret: 'test-app-secret',
      verifyToken: 'test-verify-token',
    },
    tiktok: { appId: undefined, appSecret: undefined, accessToken: undefined },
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

const provider = new MetaProvider();

runProviderContractTests(provider, 'MetaProvider');

describe('MetaProvider specific', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('verifyWebhookSignature', () => {
    it('fails when signature header is missing', async () => {
      const body = Buffer.from('{"test":true}');
      const result = await provider.verifyWebhookSignature(body, {});
      expect(result.verified).toBe(false);
      expect(result.reason).toContain('Missing');
    });

    it('fails when signature is invalid', async () => {
      const body = Buffer.from('{"test":true}');
      const result = await provider.verifyWebhookSignature(body, {
        'x-hub-signature-256': 'sha256=invalid',
      });
      expect(result.verified).toBe(false);
      expect(result.reason).toBe('Signature mismatch');
    });
  });

  describe('handleChallengeResponse', () => {
    it('accepts valid challenge', async () => {
      const result = await provider.handleChallengeResponse({
        'hub.mode': 'subscribe',
        'hub.verify_token': 'test-verify-token',
        'hub.challenge': '123456',
      });
      expect(result.accepted).toBe(true);
      expect(result.challengeResponse).toBe('123456');
      expect(result.statusCode).toBe(200);
    });

    it('rejects invalid token', async () => {
      const result = await provider.handleChallengeResponse({
        'hub.mode': 'subscribe',
        'hub.verify_token': 'wrong-token',
        'hub.challenge': '123456',
      });
      expect(result.accepted).toBe(false);
      expect(result.statusCode).toBe(403);
    });
  });

  describe('parseWebhookEvents', () => {
    it('parses messaging event into inbound_message', async () => {
      const payload = {
        entry: [{
          messaging: [{
            sender: { id: 'psid_123' },
            recipient: { id: 'page_456' },
            timestamp: 1700000000000,
            message: { mid: 'mid_789', text: 'Hello' },
          }],
        }],
      };
      const events = await provider.parseWebhookEvents(payload);
      expect(events).toHaveLength(1);
      expect(events[0].kind).toBe('inbound_message');
      if (events[0].kind === 'inbound_message') {
        expect(events[0].message.senderId).toBe('psid_123');
        expect(events[0].message.text).toBe('Hello');
      }
    });

    it('parses leadgen event into lead_form', async () => {
      const payload = {
        entry: [{
          changes: [{
            field: 'leadgen',
            value: { leadgen_id: 'lg_123', ad_id: 'ad_456' },
          }],
        }],
      };
      const events = await provider.parseWebhookEvents(payload);
      expect(events).toHaveLength(1);
      expect(events[0].kind).toBe('lead_form');
      if (events[0].kind === 'lead_form') {
        expect(events[0].form.leadFormRef).toBe('lg_123');
      }
    });

    it('returns empty array for unknown payload', async () => {
      const events = await provider.parseWebhookEvents({ random: 'data' });
      expect(events).toEqual([]);
    });
  });

  describe('sendMessage', () => {
    it('returns PublishResultDTO with success false on API error', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 400,
        json: async () => ({ error: { message: 'Bad request' } }),
      } as Response);

      const result = await provider.sendMessage(
        'psid_123',
        { idempotencyKey: 'key', text: 'Hi', media: [], messageType: 'direct', priority: 'standard' },
        { accessToken: 'token', tokenType: 'Bearer', refreshToken: null, expiresAt: null, scopes: [], platformActorId: '', rawResponse: {} },
      );
      expect(result.success).toBe(false);
      expect(result.httpStatus).toBe(400);
    });
  });

  describe('capabilities', () => {
    it('returns correct capabilities', () => {
      expect(provider.capabilities.messaging).toBe(true);
      expect(provider.capabilities.leadForms).toBe(true);
      expect(provider.capabilities.autoWelcome).toBe(true);
      expect(provider.capabilities.webhookSignature).toBe(true);
      expect(provider.capabilities.tokenRotationIntervalSec).toBe(0);
    });
  });
});
