import crypto from 'node:crypto';
import { logger } from '../../config/logger';

export function verifyLinkedInSignature(
  rawBody: Buffer,
  signatureHeader: string | undefined,
  clientSecret: string
): { verified: boolean; reason?: string } {
  if (!signatureHeader) {
    return { verified: false, reason: 'Missing X-Li-Signature header' };
  }

  const expectedSignature = crypto
    .createHmac('sha256', clientSecret)
    .update(rawBody)
    .digest('base64');

  if (
    !crypto.timingSafeEqual(Buffer.from(expectedSignature), Buffer.from(signatureHeader))
  ) {
    logger.warn({ expectedSignature, providedSignature: signatureHeader }, 'LinkedIn webhook signature mismatch');
    return { verified: false, reason: 'Signature mismatch' };
  }

  return { verified: true };
}
