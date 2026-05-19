import { describe, it, expect, vi, beforeAll } from 'vitest';
import request from 'supertest';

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
    tiktok: { appId: '', appSecret: '', accessToken: '' },
    linkedin: { clientId: '', clientSecret: '', accessToken: '' },
    sla: { responseMinutes: 15 },
    cors: { origin: '*' },
  },
}));

import { createApp } from '../src/app';
import { ProviderRegistry } from '../src/providers/ProviderRegistry';
import { MetaProvider } from '../src/providers/meta/MetaProvider';

let app: ReturnType<typeof createApp>;

beforeAll(() => {
  ProviderRegistry.register(new MetaProvider());
  app = createApp();
});

describe('GET /api/v1/health', () => {
  it('returns 200 with ok status', async () => {
    const res = await request(app).get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.timestamp).toBeDefined();
  });
});

describe('GET /api/v1/webhooks/:platform', () => {
  it('returns 403 with invalid verify token for meta', async () => {
    const res = await request(app)
      .get('/api/v1/webhooks/meta')
      .query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'wrong', 'hub.challenge': '123' });
    expect(res.status).toBe(403);
  });

  it('returns 400 for unsupported platform', async () => {
    const res = await request(app)
      .get('/api/v1/webhooks/unknown')
      .query({ challenge_code: 'abc' });
    expect(res.status).toBe(400);
    expect(res.body.error?.code).toBe('UNSUPPORTED_PLATFORM');
  });
});
