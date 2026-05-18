import { createServer } from 'node:http';
import { createApp } from './app';
import { createWebSocketServer } from './websocket';
import { config } from './config';
import { connectDatabase } from './config/database';
import { connectRedis } from './config/redis';
import { logger } from './config/logger';
import { startWorker } from './queue/worker';
import { SlaMonitor } from './services/SlaMonitor';

async function main(): Promise<void> {
  logger.info('Starting STI Admissions Lead System...');

  // Connect infrastructure
  await connectDatabase();
  await connectRedis();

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
