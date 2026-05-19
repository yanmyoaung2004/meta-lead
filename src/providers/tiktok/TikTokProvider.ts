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
import { verifyTikTokSignature } from './TikTokWebhookVerifier';
import { TikTokMessengerClient } from './TikTokMessengerClient';

export class TikTokProvider implements SocialMediaProvider {
  readonly platform: PlatformType = 'tiktok';
  readonly displayName = 'TikTok (Business Account Messaging)';

  readonly capabilities: PlatformCapabilities = {
    messaging: true,
    leadForms: false,
    autoWelcome: false,
    webhookSignature: true,
    tokenRotationIntervalSec: 7200,
  };

  async exchangeAuthCode(authCode: string, redirectUri: string): Promise<AuthTokenDTO> {
    const resp = await fetch('https://open.tiktokapis.com/v2/oauth/token/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_key: config.tiktok.appId ?? '',
        client_secret: config.tiktok.appSecret ?? '',
        code: authCode,
        grant_type: 'authorization_code',
        redirect_uri: redirectUri,
      }),
    });

    const data = await resp.json() as Record<string, unknown>;

    if (!resp.ok) {
      throw new Error(`TikTok token exchange failed: ${JSON.stringify(data)}`);
    }

    return {
      accessToken: data.access_token as string,
      tokenType: (data.token_type as string) ?? 'Bearer',
      refreshToken: (data.refresh_token as string) ?? null,
      expiresAt: data.expires_in
        ? new Date(Date.now() + (data.expires_in as number) * 1000).toISOString()
        : null,
      scopes: ((data.scope as string) ?? '').split(',').filter(Boolean),
      platformActorId: (data.open_id as string) ?? '',
      rawResponse: data,
    };
  }

  async refreshToken(existingToken: AuthTokenDTO): Promise<AuthTokenDTO> {
    const resp = await fetch('https://open.tiktokapis.com/v2/oauth/token/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_key: config.tiktok.appId ?? '',
        client_secret: config.tiktok.appSecret ?? '',
        grant_type: 'refresh_token',
        refresh_token: existingToken.refreshToken ?? '',
      }),
    });

    const data = await resp.json() as Record<string, unknown>;

    if (!resp.ok) {
      throw new Error(`TikTok token refresh failed: ${JSON.stringify(data)}`);
    }

    return {
      accessToken: data.access_token as string,
      tokenType: (data.token_type as string) ?? 'Bearer',
      refreshToken: (data.refresh_token as string) ?? null,
      expiresAt: data.expires_in
        ? new Date(Date.now() + (data.expires_in as number) * 1000).toISOString()
        : null,
      scopes: ((data.scope as string) ?? '').split(',').filter(Boolean),
      platformActorId: (data.open_id as string) ?? existingToken.platformActorId,
      rawResponse: data,
    };
  }

  async validateToken(token: AuthTokenDTO): Promise<boolean> {
    try {
      const url = `https://open.tiktokapis.com/v2/user/info/?fields=open_id&access_token=${token.accessToken}`;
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
    const signature = headers['x-tiktok-webhook-signature'] as string | undefined;
    const result = verifyTikTokSignature(rawBody, signature, config.tiktok.appSecret ?? '');

    return {
      verified: result.verified,
      reason: result.reason,
      payload: result.verified ? JSON.parse(rawBody.toString()) : {},
    };
  }

  async handleChallengeResponse(
    query: Record<string, string | undefined>
  ): Promise<ChallengeResponseResult> {
    const challengeCode = query['challenge_code'];

    if (challengeCode) {
      logger.info('TikTok webhook challenge received');
      return { accepted: true, challengeResponse: challengeCode, statusCode: 200 };
    }

    logger.warn('TikTok webhook challenge missing challenge_code');
    return { accepted: false, statusCode: 403 };
  }

  async parseWebhookEvents(
    verifiedPayload: Record<string, unknown>
  ): Promise<PlatformWebhookEvent[]> {
    const events: PlatformWebhookEvent[] = [];
    const payload = verifiedPayload as any;
    const eventList = payload?.event_list ?? [];

    for (const evt of eventList) {
      switch (evt.type) {
        case 'message': {
          events.push({
            kind: 'inbound_message',
            platform: 'tiktok',
            message: this.buildInboundMessage(evt),
          });
          break;
        }
        case 'message_delivery': {
          events.push({
            kind: 'delivery_receipt',
            platform: 'tiktok',
            messageId: evt.message_id ?? '',
            recipientId: evt.sender?.open_id ?? '',
            deliveredAt: new Date(evt.timestamp).toISOString(),
            watermark: evt.timestamp ?? 0,
          });
          break;
        }
        case 'message_read': {
          events.push({
            kind: 'read_receipt',
            platform: 'tiktok',
            recipientId: evt.sender?.open_id ?? '',
            readAt: new Date(evt.timestamp).toISOString(),
            watermark: evt.timestamp ?? 0,
          });
          break;
        }
        default:
          logger.debug({ eventType: evt.type }, 'Unhandled TikTok webhook event type');
      }
    }

    return events;
  }

  async sendMessage(
    recipientId: string,
    payload: PostPayloadDTO,
    token: AuthTokenDTO
  ): Promise<PublishResultDTO> {
    return TikTokMessengerClient.sendTextMessage(recipientId, payload.text, token);
  }

  async fetchLeadFormData(_leadFormRef: string, _token: AuthTokenDTO): Promise<LeadFormSubmissionDTO> {
    throw new Error('TikTok provider does not support lead form data retrieval');
  }

  private buildInboundMessage(evt: any): InboundMessageDTO {
    return {
      messageId: evt.message_id ?? '',
      conversationId: evt.sender?.open_id ?? '',
      senderId: evt.sender?.open_id ?? '',
      senderName: evt.sender?.display_name ?? null,
      recipientId: evt.recipient?.open_id ?? '',
      text: evt.content?.text ?? '',
      media: [],
      isEcho: false,
      quickReplyPayload: null,
      timestamp: new Date(evt.timestamp).toISOString(),
      rawPayload: evt,
    };
  }
}
