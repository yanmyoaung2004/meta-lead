import { describe, it, expect, vi } from 'vitest';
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
    sla: { responseMinutes: 15 },
    cors: { origin: '*' },
  },
}));

import { createApp } from '../src/app';

const app = createApp();

describe('GET /api/v1/health', () => {
  it('returns 200 with ok status', async () => {
    const res = await request(app).get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.timestamp).toBeDefined();
  });
});

describe('GET /api/v1/webhooks/meta', () => {
  it('returns 403 with invalid verify token', async () => {
    const res = await request(app)
      .get('/api/v1/webhooks/meta')
      .query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'wrong', 'hub.challenge': '123' });
    expect(res.status).toBe(403);
  });
});
