import { describe, it, expect, vi } from 'vitest';
import { LinkedInProvider } from '../../../src/providers/linkedin/LinkedInProvider';

vi.mock('../../../src/config/index', () => ({
  config: {
    meta: { pageAccessToken: '', appSecret: '', verifyToken: '' },
    tiktok: { appId: undefined, appSecret: undefined, accessToken: undefined },
    linkedin: { clientId: 'test-client', clientSecret: 'test-secret', accessToken: 'test-token' },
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

vi.mock('../../../src/providers/linkedin/LinkedInWebhookVerifier', async () => ({
  verifyLinkedInSignature: await vi.importActual('../../../src/providers/linkedin/LinkedInWebhookVerifier').then((m: any) => m.verifyLinkedInSignature),
}));

vi.mock('../../../src/providers/linkedin/LinkedInMessengerClient', () => ({
  LinkedInMessengerClient: {
    sendTextMessage: vi.fn(() => ({ success: true, platformMessageId: 'msg_123', conversationId: 'urn:li:person:abc', httpStatus: 200, rawResponse: {} })),
  },
}));

import { runProviderContractTests } from '../contract/SocialMediaProviderContract';

const provider = new LinkedInProvider();

runProviderContractTests(provider, 'LinkedInProvider');

describe('LinkedInProvider specific', () => {
  describe('verifyWebhookSignature', () => {
    it('fails when signature header is missing', async () => {
      const result = await provider.verifyWebhookSignature(Buffer.from('{}'), {});
      expect(result.verified).toBe(false);
      expect(result.reason).toContain('Missing');
    });
  });

  describe('handleChallengeResponse', () => {
    it('accepts challenge with challenge_code', async () => {
      const result = await provider.handleChallengeResponse({ challenge_code: 'xyz' });
      expect(result.accepted).toBe(true);
      expect(result.challengeResponse).toBe('xyz');
    });

    it('rejects without challenge param', async () => {
      const result = await provider.handleChallengeResponse({});
      expect(result.accepted).toBe(false);
      expect(result.statusCode).toBe(403);
    });
  });

  describe('parseWebhookEvents', () => {
    it('parses MESSAGE event into inbound_message', async () => {
      const payload = {
        eventType: 'MESSAGE',
        messageId: 'li_msg_1',
        sender: { urn: 'urn:li:person:abc', name: 'John' },
        recipient: { urn: 'urn:li:organization:org' },
        body: { text: 'Hello from LinkedIn' },
        timestamp: 1700000000000,
      };
      const events = await provider.parseWebhookEvents(payload);
      expect(events).toHaveLength(1);
      expect(events[0].kind).toBe('inbound_message');
      if (events[0].kind === 'inbound_message') {
        expect(events[0].message.text).toBe('Hello from LinkedIn');
      }
    });

    it('parses LEAD_FORM event into lead_form', async () => {
      const payload = {
        eventType: 'LEAD_FORM',
        leadForm: {
          leadGenFormId: 'li_form_1',
          fullName: 'Jane Doe',
          emailAddress: 'jane@test.com',
        },
      };
      const events = await provider.parseWebhookEvents(payload);
      expect(events).toHaveLength(1);
      expect(events[0].kind).toBe('lead_form');
      if (events[0].kind === 'lead_form') {
        expect(events[0].form.leadFormRef).toBe('li_form_1');
      }
    });

    it('returns empty array for unknown eventType', async () => {
      const events = await provider.parseWebhookEvents({ eventType: 'UNKNOWN' });
      expect(events).toEqual([]);
    });
  });

  describe('sendMessage', () => {
    it('returns PublishResultDTO from mocked client', async () => {
      const result = await provider.sendMessage(
        'urn:li:person:abc',
        { idempotencyKey: 'key', text: 'Hello', media: [], messageType: 'direct', priority: 'standard' },
        { accessToken: 'token', tokenType: 'Bearer', refreshToken: null, expiresAt: null, scopes: [], platformActorId: '', rawResponse: {} },
      );
      expect(result.success).toBe(true);
      expect(result.platformMessageId).toBe('msg_123');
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
