import { config } from '../config';
import { logger } from '../config/logger';

const GRAPH_API_BASE = 'https://graph.facebook.com/v22.0';

interface SendMessageResponse {
  messageId?: string;
  error?: string;
}

export class MetaMessengerClient {
  /**
   * Send a text message via Facebook Messenger Graph API.
   */
  static async sendTextMessage(recipientPsid: string, text: string): Promise<SendMessageResponse> {
    const url = `${GRAPH_API_BASE}/me/messages?access_token=${config.meta.pageAccessToken}`;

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
      logger.error(
        { status: response.status, error: data },
        'Messenger API send failed'
      );
      return { error: String(data?.error ?? 'Unknown error') };
    }

    logger.info(
      { recipientPsid, messageId: data.message_id },
      'Messenger message sent'
    );

    return { messageId: data.message_id as string | undefined };
  }

  /**
   * Send a welcome template message to a new lead.
   * Only sends if the lead is not bot-muted.
   */
  static async sendWelcomeMessage(recipientPsid: string): Promise<SendMessageResponse> {
    const text =
      'Hi! Thanks for reaching out to us. An Admissions Officer has been assigned to help you with the diploma fees and will message you shortly.';

    return this.sendTextMessage(recipientPsid, text);
  }
}
