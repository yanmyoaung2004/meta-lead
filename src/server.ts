import { createServer } from 'node:http';
import { createApp } from './app';
import { createWebSocketServer } from './websocket';
import { config } from './config';
import { connectDatabase } from './config/database';
import { connectRedis } from './config/redis';
import { logger } from './config/logger';
import { startWorker } from './queue/worker';
import { SlaMonitor } from './services/SlaMonitor';
import { ProviderRegistry } from './providers/ProviderRegistry';
import { MetaProvider } from './providers/meta/MetaProvider';
import { TikTokProvider } from './providers/tiktok/TikTokProvider';
import { LinkedInProvider } from './providers/linkedin/LinkedInProvider';

async function main(): Promise<void> {
  logger.info('Starting STI Admissions Lead System...');

  // Connect infrastructure
  await connectDatabase();
  await connectRedis();

  // Register platform providers
  ProviderRegistry.register(new MetaProvider());

  if (config.tiktok.appId) {
    ProviderRegistry.register(new TikTokProvider());
    logger.info('TikTok provider registered');
  }

  if (config.linkedin.clientId) {
    ProviderRegistry.register(new LinkedInProvider());
    logger.info('LinkedIn provider registered');
  }

  // Create HTTP server with Express app
  const app = createApp();
  const httpServer = createServer(app);

  // Attach WebSocket
  createWebSocketServer(httpServer);

  // Start background worker
  await startWorker();

  // Start SLA monitor
  SlaMonitor.start();

  // Listen
  httpServer.listen(config.port, () => {
    logger.info({ port: config.port }, 'Server listening');
  });
}

main().catch((err) => {
  logger.error({ err }, 'Failed to start server');
  process.exit(1);
});
