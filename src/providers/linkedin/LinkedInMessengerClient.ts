import { logger } from '../../config/logger';
import type { AuthTokenDTO, PublishResultDTO } from '../dto/PlatformWebhookEvent';

const LINKEDIN_API_BASE = 'https://api.linkedin.com/v2';

export class LinkedInMessengerClient {
  static async sendTextMessage(
    recipientUrn: string,
    text: string,
    token: AuthTokenDTO
  ): Promise<PublishResultDTO> {
    const url = `${LINKEDIN_API_BASE}/messages`;

    const body = {
      recipient: {
        recipientUrn: recipientUrn.startsWith('urn:li:') ? recipientUrn : `urn:li:person:${recipientUrn}`,
      },
      body: {
        text,
      },
      messageType: 'MEMBER_TO_MEMBER',
    };

    logger.debug({ recipientUrn }, 'Sending LinkedIn message');

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token.accessToken}`,
        'X-Restli-Protocol-Version': '2.0.0',
      },
      body: JSON.stringify(body),
    });

    const data = await response.json() as Record<string, unknown>;

    if (!response.ok) {
      logger.error({ status: response.status, error: data }, 'LinkedIn API send failed');
      return {
        success: false,
        platformMessageId: null,
        conversationId: recipientUrn,
        platformTimestamp: null,
        httpStatus: response.status,
        errorMessage: String(data?.message ?? 'Unknown error'),
        platformErrorCode: String(data?.code ?? ''),
        rawResponse: data,
      };
    }

    logger.info({ recipientUrn, messageId: data.id }, 'LinkedIn message sent');

    return {
      success: true,
      platformMessageId: (data.id as string) ?? null,
      conversationId: recipientUrn,
      platformTimestamp: null,
      httpStatus: response.status,
      rawResponse: data,
    };
  }
}
