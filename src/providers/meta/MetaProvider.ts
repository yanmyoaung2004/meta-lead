import type {
  SocialMediaProvider,
  PlatformType,
  PlatformCapabilities,
  WebhookVerificationResult,
  ChallengeResponseResult,
} from '../SocialMediaProvider';
import type {
  AuthTokenDTO,
  PostPayloadDTO,
  PublishResultDTO,
  LeadFormSubmissionDTO,
  PlatformWebhookEvent,
  InboundMessageDTO,
} from '../dto/PlatformWebhookEvent';
import { config } from '../../config';
import { logger } from '../../config/logger';
import { verifyMetaSignature } from './MetaWebhookSignature';
import { MetaMessengerClient } from './MetaMessengerClient';
import { MetaLeadAdsService } from './MetaLeadAdsService';

export class MetaProvider implements SocialMediaProvider {
  readonly platform: PlatformType = 'meta';
  readonly displayName = 'Meta (Facebook Messenger & Lead Ads)';

  readonly capabilities: PlatformCapabilities = {
    messaging: true,
    leadForms: true,
    autoWelcome: true,
    webhookSignature: true,
    tokenRotationIntervalSec: 0,
  };

  async exchangeAuthCode(_authCode: string, _redirectUri: string): Promise<AuthTokenDTO> {
    throw new Error('Meta provider does not support auth code exchange. Use a Page Access Token.');
  }

  async refreshToken(_existingToken: AuthTokenDTO): Promise<AuthTokenDTO> {
    throw new Error('Meta tokens cannot be refreshed programmatically. Generate a new Page Access Token.');
  }

  async validateToken(token: AuthTokenDTO): Promise<boolean> {
    try {
      const url = `https://graph.facebook.com/v22.0/me?access_token=${token.accessToken}`;
      const response = await fetch(url);
      return response.ok;
    } catch {
      return false;
    }
  }

  async verifyWebhookSignature(
    rawBody: Buffer,
    headers: Record<string, string | string[] | undefined>
  ): Promise<WebhookVerificationResult> {
    const signature = headers['x-hub-signature-256'] as string | undefined;
    const result = verifyMetaSignature(rawBody, signature, config.meta.appSecret);

    return {
      verified: result.verified,
      reason: result.reason,
      payload: result.verified ? JSON.parse(rawBody.toString()) : {},
    };
  }

  async handleChallengeResponse(
    query: Record<string, string | undefined>
  ): Promise<ChallengeResponseResult> {
    const mode = query['hub.mode'];
    const token = query['hub.verify_token'];
    const challenge = query['hub.challenge'];

    if (mode === 'subscribe' && token === config.meta.verifyToken && challenge) {
      logger.info('Meta webhook challenge verified');
      return { accepted: true, challengeResponse: challenge, statusCode: 200 };
    }

    logger.warn({ mode, token }, 'Meta webhook verification failed');
    return { accepted: false, statusCode: 403 };
  }

  async parseWebhookEvents(
    verifiedPayload: Record<string, unknown>
  ): Promise<PlatformWebhookEvent[]> {
    const events: PlatformWebhookEvent[] = [];
    const payload = verifiedPayload as any;
    const entry = payload?.entry?.[0];

    if (!entry) return events;

    // Parse messaging events (inbound messages)
    if (entry.messaging) {
      for (const msg of entry.messaging) {
        if (msg.message) {
          const isEcho = msg.message.is_echo === true;
          if (isEcho) {
            events.push({
              kind: 'echo',
              platform: 'meta',
              messageId: msg.message.mid ?? '',
              recipientId: msg.sender?.id ?? '',
              text: msg.message.text ?? '',
              sentAt: new Date(msg.timestamp).toISOString(),
            });
          } else {
            events.push({
              kind: 'inbound_message',
              platform: 'meta',
              message: this.buildInboundMessage(msg),
            });
          }
        }

        if (msg.delivery) {
          events.push({
            kind: 'delivery_receipt',
            platform: 'meta',
            messageId: msg.delivery.mids?.[0] ?? '',
            recipientId: msg.sender?.id ?? '',
            deliveredAt: new Date().toISOString(),
            watermark: msg.delivery.watermark ?? 0,
          });
        }

        if (msg.read) {
          events.push({
            kind: 'read_receipt',
            platform: 'meta',
            recipientId: msg.sender?.id ?? '',
            readAt: new Date().toISOString(),
            watermark: msg.read.watermark ?? 0,
          });
        }
      }
    }

    // Parse leadgen events (lead form submissions)
    if (entry.changes) {
      for (const change of entry.changes) {
        if (change.field === 'leadgen') {
          events.push({
            kind: 'lead_form',
            platform: 'meta',
            form: {
              leadFormRef: change.value?.leadgen_id ?? '',
              platform: 'meta',
              fullName: null,
              phoneNumber: null,
              email: null,
              city: null,
              country: null,
              customFields: [],
              adId: change.value?.ad_id ?? null,
              adName: change.value?.ad_name ?? null,
              adGroupId: change.value?.adgroup_id ?? null,
              campaignId: null,
              campaignName: null,
              formId: change.value?.form_id ?? null,
              formName: null,
              pageId: change.value?.page_id ?? null,
              pageName: null,
              createdAt: null,
              rawPayload: change.value ?? {},
            },
          });
        }
      }
    }

    return events;
  }

  async sendMessage(
    recipientId: string,
    payload: PostPayloadDTO,
    token: AuthTokenDTO
  ): Promise<PublishResultDTO> {
    return MetaMessengerClient.sendTextMessage(recipientId, payload.text, token);
  }

  async fetchLeadFormData(
    leadFormRef: string,
    token: AuthTokenDTO
  ): Promise<LeadFormSubmissionDTO> {
    return MetaLeadAdsService.fetchLeadData(leadFormRef, token);
  }

  private buildInboundMessage(msg: any): InboundMessageDTO {
    return {
      messageId: msg.message?.mid ?? '',
      conversationId: msg.sender?.id ?? '',
      senderId: msg.sender?.id ?? '',
      senderName: null,
      recipientId: msg.recipient?.id ?? '',
      text: msg.message?.text ?? '',
      media: [],
      isEcho: false,
      quickReplyPayload: msg.message?.quick_reply?.payload ?? null,
      timestamp: new Date(msg.timestamp).toISOString(),
      rawPayload: msg,
    };
  }
}
