import { logger } from '../../config/logger';
import type { AuthTokenDTO, PublishResultDTO } from '../dto/PlatformWebhookEvent';

const TIKTOK_API_BASE = 'https://open.tiktokapis.com/v2';

export class TikTokMessengerClient {
  static async sendTextMessage(
    recipientOpenId: string,
    text: string,
    token: AuthTokenDTO
  ): Promise<PublishResultDTO> {
    const url = `${TIKTOK_API_BASE}/message/send/`;

    const body = {
      to_user: { open_id: recipientOpenId },
      message_type: 'TEXT',
      content: { text },
    };

    logger.debug({ recipientOpenId }, 'Sending TikTok message');

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Access-Token': token.accessToken,
      },
      body: JSON.stringify(body),
    });

    const data = await response.json() as Record<string, unknown>;

    if (!response.ok) {
      logger.error({ status: response.status, error: data }, 'TikTok API send failed');
      return {
        success: false,
        platformMessageId: null,
        conversationId: recipientOpenId,
        platformTimestamp: null,
        httpStatus: response.status,
        errorMessage: String(data?.message ?? data?.error ?? 'Unknown error'),
        platformErrorCode: String(data?.code ?? ''),
        rawResponse: data,
      };
    }

    logger.info({ recipientOpenId, messageId: data.message_id }, 'TikTok message sent');

    return {
      success: true,
      platformMessageId: (data.message_id as string) ?? null,
      conversationId: recipientOpenId,
      platformTimestamp: null,
      httpStatus: response.status,
      rawResponse: data,
    };
  }
}
