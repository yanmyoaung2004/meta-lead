import { logger } from '../../config/logger';
import type { AuthTokenDTO } from '../dto/AuthTokenDTO';
import type { PublishResultDTO } from '../dto/PublishResultDTO';

const GRAPH_API_BASE = 'https://graph.facebook.com/v22.0';

export class MetaMessengerClient {
  static async sendTextMessage(
    recipientPsid: string,
    text: string,
    token: AuthTokenDTO
  ): Promise<PublishResultDTO> {
    const url = `${GRAPH_API_BASE}/me/messages?access_token=${token.accessToken}`;

    const body = {
      recipient: { id: recipientPsid },
      message: { text },
      messaging_type: 'MESSAGE_TAG',
      tag: 'ACCOUNT_UPDATE',
    };

    logger.debug({ recipientPsid }, 'Sending Messenger text message');

    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    const data = await response.json() as Record<string, unknown>;

    if (!response.ok) {
      logger.error({ status: response.status, error: data }, 'Messenger API send failed');
      return {
        success: false,
        platformMessageId: null,
        conversationId: recipientPsid,
        platformTimestamp: null,
        httpStatus: response.status,
        errorMessage: String(data?.error ?? 'Unknown error'),
        platformErrorCode: String((data as any)?.error?.code ?? ''),
        rawResponse: data,
      };
    }

    logger.info({ recipientPsid, messageId: data.message_id }, 'Messenger message sent');

    return {
      success: true,
      platformMessageId: (data.message_id as string) ?? null,
      conversationId: recipientPsid,
      platformTimestamp: null,
      httpStatus: response.status,
      rawResponse: data,
    };
  }

  static async sendWelcomeMessage(
    recipientPsid: string,
    token: AuthTokenDTO
  ): Promise<PublishResultDTO> {
    const text =
      'Hi! Thanks for reaching out to us. An Admissions Officer has been assigned to help you with the diploma fees and will message you shortly.';
    return MetaMessengerClient.sendTextMessage(recipientPsid, text, token);
  }
}
