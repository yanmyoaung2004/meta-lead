import { getRedis } from '../config/redis';
import { logger } from '../config/logger';

const IDEMPOTENCY_TTL_SECONDS = 86400; // 24 hours

export class IdempotencyService {
  /**
   * Check if an event has already been processed.
   * Returns true if the event is new (not yet processed).
   * Returns false if the event was already processed (duplicate).
   */
  static async isNewEvent(eventId: string): Promise<boolean> {
    const redis = getRedis();
    const key = `idempotency:${eventId}`;

    try {
      const result = await redis.set(key, '1', 'EX', IDEMPOTENCY_TTL_SECONDS, 'NX');
      if (result === 'OK') {
        return true;
      }
      logger.debug({ eventId }, 'Duplicate event detected');
      return false;
    } catch (err) {
      logger.error({ err, eventId }, 'Idempotency check failed, allowing event through');
      return true;
    }
  }

  /**
   * Mark an event as processed.
   */
  static async markProcessed(eventId: string): Promise<void> {
    const redis = getRedis();
    const key = `idempotency:${eventId}`;
    await redis.set(key, '1', 'EX', IDEMPOTENCY_TTL_SECONDS);
  }
}
