import { describe, it, expect, beforeAll } from 'vitest';
import { ProviderRegistry } from '../../src/providers/ProviderRegistry';
import type { SocialMediaProvider, PlatformType, PlatformCapabilities, WebhookVerificationResult, ChallengeResponseResult, AuthTokenDTO, PostPayloadDTO, PublishResultDTO, LeadFormSubmissionDTO, PlatformWebhookEvent } from '../../src/providers/SocialMediaProvider';

class MockProvider implements SocialMediaProvider {
  constructor(
    readonly platform: PlatformType,
    readonly displayName: string,
  ) {}
  readonly capabilities: PlatformCapabilities = {
    messaging: true, leadForms: false, autoWelcome: false, webhookSignature: true, tokenRotationIntervalSec: 0,
  };
  async exchangeAuthCode(_a: string, _b: string): Promise<AuthTokenDTO> {
    return { accessToken: 'mock', tokenType: 'Bearer', refreshToken: null, expiresAt: null, scopes: [], platformActorId: '', rawResponse: {} };
  }
  async refreshToken(_t: AuthTokenDTO): Promise<AuthTokenDTO> { throw new Error('N/A'); }
  async validateToken(_t: AuthTokenDTO): Promise<boolean> { return true; }
  async verifyWebhookSignature(_b: Buffer, _h: Record<string, string | string[] | undefined>): Promise<WebhookVerificationResult> {
    return { verified: true, payload: {} };
  }
  async handleChallengeResponse(_q: Record<string, string | undefined>): Promise<ChallengeResponseResult> {
    return { accepted: true, challengeResponse: 'ok', statusCode: 200 };
  }
  async parseWebhookEvents(_p: Record<string, unknown>): Promise<PlatformWebhookEvent[]> { return []; }
  async sendMessage(_r: string, _p: PostPayloadDTO, _t: AuthTokenDTO): Promise<PublishResultDTO> {
    return { success: true, platformMessageId: null, conversationId: null, platformTimestamp: null, httpStatus: 200, rawResponse: {} };
  }
  async fetchLeadFormData(_r: string, _t: AuthTokenDTO): Promise<LeadFormSubmissionDTO> { throw new Error('N/A'); }
}

beforeAll(() => {
  ProviderRegistry.register(new MockProvider('meta', 'Mock Meta'));
  ProviderRegistry.register(new MockProvider('tiktok', 'Mock TikTok'));
});

describe('ProviderRegistry', () => {
  it('registers and retrieves a provider', () => {
    expect(ProviderRegistry.getProvider('meta').displayName).toBe('Mock Meta');
    expect(ProviderRegistry.getProvider('tiktok').displayName).toBe('Mock TikTok');
  });

  it('throws descriptive error for unregistered platform', () => {
    expect(() => ProviderRegistry.getProvider('linkedin')).toThrow('No provider registered for platform "linkedin"');
  });

  it('silently ignores duplicate registration', () => {
    const dup = new MockProvider('meta', 'Duplicate');
    expect(() => ProviderRegistry.register(dup)).not.toThrow();
    expect(ProviderRegistry.getProvider('meta').displayName).toBe('Mock Meta');
  });

  it('getAllProviders returns all registered providers', () => {
    const providers = ProviderRegistry.getAllProviders();
    expect(providers.length).toBeGreaterThanOrEqual(2);
  });

  it('getSupportedPlatforms returns platform strings', () => {
    const platforms = ProviderRegistry.getSupportedPlatforms();
    expect(platforms.includes('meta')).toBe(true);
    expect(platforms.includes('tiktok')).toBe(true);
    expect(platforms.includes('linkedin')).toBe(false);
  });
});
