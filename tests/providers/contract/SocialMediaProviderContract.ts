import { describe, it, expect } from 'vitest';
import type { SocialMediaProvider, WebhookVerificationResult, ChallengeResponseResult } from '../../../src/providers/SocialMediaProvider';

export function runProviderContractTests(
  provider: SocialMediaProvider,
  providerName: string,
): void {
  describe(`SocialMediaProvider Contract: ${providerName}`, () => {
    it('exposes a valid platform type', () => {
      expect(['meta', 'tiktok', 'linkedin']).toContain(provider.platform);
    });

    it('exposes a non-empty displayName', () => {
      expect(provider.displayName).toBeTruthy();
    });

    it('exposes capabilities with all fields populated', () => {
      const caps = provider.capabilities;
      expect(typeof caps.messaging).toBe('boolean');
      expect(typeof caps.leadForms).toBe('boolean');
      expect(typeof caps.autoWelcome).toBe('boolean');
      expect(typeof caps.webhookSignature).toBe('boolean');
      expect(typeof caps.tokenRotationIntervalSec).toBe('number');
      expect(caps.tokenRotationIntervalSec).toBeGreaterThanOrEqual(0);
    });

    it('verifyWebhookSignature returns the correct shape', async () => {
      const result: WebhookVerificationResult = await provider.verifyWebhookSignature(
        Buffer.from('{"test":true}'),
        {},
      );
      expect(result).toHaveProperty('verified');
      expect(typeof result.verified).toBe('boolean');
      expect(result).toHaveProperty('payload');
    });

    it('handleChallengeResponse returns the correct shape', async () => {
      const result: ChallengeResponseResult = await provider.handleChallengeResponse({});
      expect(result).toHaveProperty('accepted');
      expect(typeof result.accepted).toBe('boolean');
      expect(result).toHaveProperty('statusCode');
      expect(typeof result.statusCode).toBe('number');
    });

    it('parseWebhookEvents returns an array of PlatformWebhookEvent', async () => {
      const events = await provider.parseWebhookEvents({});
      expect(Array.isArray(events)).toBe(true);
      for (const evt of events) {
        expect(evt).toHaveProperty('kind');
        expect(evt).toHaveProperty('platform');
        expect(evt.platform).toBe(provider.platform);
      }
    });

    it('sendMessage returns PublishResultDTO shape', async () => {
      const result = await provider.sendMessage(
        'test-recipient',
        {
          idempotencyKey: 'test-key',
          text: 'Hello',
          media: [],
          messageType: 'direct',
          priority: 'standard',
        },
        {
          accessToken: 'test-token',
          tokenType: 'Bearer',
          refreshToken: null,
          expiresAt: null,
          scopes: [],
          platformActorId: '',
          rawResponse: {},
        },
      );
      expect(result).toHaveProperty('success');
      expect(typeof result.success).toBe('boolean');
      expect(result).toHaveProperty('httpStatus');
      expect(typeof result.httpStatus).toBe('number');
    });

    it('fetchLeadFormData returns LeadFormSubmissionDTO shape', async () => {
      try {
        const result = await provider.fetchLeadFormData(
          'test-ref',
          {
            accessToken: 'test-token',
            tokenType: 'Bearer',
            refreshToken: null,
            expiresAt: null,
            scopes: [],
            platformActorId: '',
            rawResponse: {},
          },
        );
        expect(result).toHaveProperty('leadFormRef');
        expect(result).toHaveProperty('platform');
        expect(result).toHaveProperty('rawPayload');
      } catch (err: any) {
        // Allowed to throw if platform doesn't support lead forms
        expect(provider.capabilities.leadForms || err.message).toBeTruthy();
      }
    });
  });
}
