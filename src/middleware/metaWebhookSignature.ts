import { Request, Response, NextFunction } from 'express';
import crypto from 'node:crypto';
import { config } from '../config';
import { ApiError } from '../utils/ApiError';
import { logger } from '../config/logger';

export function verifyWebhookSignature(req: Request, _res: Response, next: NextFunction): void {
  const signature = req.headers['x-hub-signature-256'] as string | undefined;

  if (!signature) {
    throw ApiError.unauthorized('Missing X-Hub-Signature-256 header');
  }

  const rawBody = (req as any).rawBody;
  if (!rawBody) {
    throw ApiError.internal('Raw body not available for signature verification');
  }

  const expectedSignature = crypto
    .createHmac('sha256', config.meta.appSecret)
    .update(rawBody)
    .digest('hex');

  const providedSignature = signature.replace('sha256=', '');

  if (!crypto.timingSafeEqual(Buffer.from(expectedSignature), Buffer.from(providedSignature))) {
    logger.warn({ expectedSignature, providedSignature }, 'Webhook signature mismatch');
    throw ApiError.unauthorized('Invalid webhook signature');
  }

  next();
}
