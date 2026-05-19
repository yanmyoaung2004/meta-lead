import crypto from 'node:crypto';
import { logger } from '../../config/logger';

export function verifyTikTokSignature(
  rawBody: Buffer,
  signatureHeader: string | undefined,
  appSecret: string
): { verified: boolean; reason?: string } {
  if (!signatureHeader) {
    return { verified: false, reason: 'Missing X-TikTok-Webhook-Signature header' };
  }

  const expectedSignature = crypto
    .createHmac('sha256', appSecret)
    .update(rawBody)
    .digest('hex');

  if (
    expectedSignature.length !== signatureHeader.length ||
    !crypto.timingSafeEqual(Buffer.from(expectedSignature), Buffer.from(signatureHeader))
  ) {
    logger.warn({ expectedSignature, providedSignature: signatureHeader }, 'TikTok webhook signature mismatch');
    return { verified: false, reason: 'Signature mismatch' };
  }

  return { verified: true };
}
