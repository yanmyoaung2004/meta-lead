import { Server as HttpServer } from 'node:http';
import { Server, Socket } from 'socket.io';
import { config } from '../config';
import { logger } from '../config/logger';

let io: Server | null = null;

export function createWebSocketServer(httpServer: HttpServer): Server {
  io = new Server(httpServer, {
    cors: {
      origin: config.cors.origin,
      methods: ['GET', 'POST'],
    },
  });

  io.use((socket: Socket, next) => {
    const token = socket.handshake.auth?.token;
    if (!token) {
      return next(new Error('Authentication required'));
    }
    // JWT validation placeholder — integrate with auth service
    try {
      (socket as any).agentId = token;
      next();
    } catch {
      next(new Error('Invalid token'));
    }
  });

  io.on('connection', (socket: Socket) => {
    const agentId = (socket as any).agentId;
    logger.info({ agentId, socketId: socket.id }, 'WebSocket client connected');

    // Join agent-specific room
    socket.join(`agent:${agentId}`);
    socket.join('admin:monitor');

    socket.on('disconnect', () => {
      logger.info({ agentId, socketId: socket.id }, 'WebSocket client disconnected');
    });
  });

  logger.info('WebSocket server initialized');
  return io;
}

export function getIO(): Server {
  if (!io) {
    throw new Error('WebSocket server not initialized');
  }
  return io;
}

export function emitToAgent(agentId: number, event: string, data: unknown): void {
  if (io) {
    io.to(`agent:${agentId}`).emit(event, data);
  }
}

export function emitToAdmin(event: string, data: unknown): void {
  if (io) {
    io.to('admin:monitor').emit(event, data);
  }
}
