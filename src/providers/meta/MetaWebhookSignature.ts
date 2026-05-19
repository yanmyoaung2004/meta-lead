import crypto from 'node:crypto';
import { logger } from '../../config/logger';

export function verifyMetaSignature(
  rawBody: Buffer,
  signatureHeader: string | undefined,
  appSecret: string
): { verified: boolean; reason?: string } {
  if (!signatureHeader) {
    return { verified: false, reason: 'Missing X-Hub-Signature-256 header' };
  }

  const expectedSignature = crypto
    .createHmac('sha256', appSecret)
    .update(rawBody)
    .digest('hex');

  const providedSignature = signatureHeader.replace('sha256=', '');

  if (
    expectedSignature.length !== providedSignature.length ||
    !crypto.timingSafeEqual(Buffer.from(expectedSignature), Buffer.from(providedSignature))
  ) {
    logger.warn({ expectedSignature, providedSignature }, 'Webhook signature mismatch');
    return { verified: false, reason: 'Signature mismatch' };
  }

  return { verified: true };
}
