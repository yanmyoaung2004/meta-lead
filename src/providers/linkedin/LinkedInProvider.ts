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
import { verifyLinkedInSignature } from './LinkedInWebhookVerifier';
import { LinkedInMessengerClient } from './LinkedInMessengerClient';

export class LinkedInProvider implements SocialMediaProvider {
  readonly platform: PlatformType = 'linkedin';
  readonly displayName = 'LinkedIn (Company Page Messaging & Lead Gen)';

  readonly capabilities: PlatformCapabilities = {
    messaging: true,
    leadForms: true,
    autoWelcome: true,
    webhookSignature: true,
    tokenRotationIntervalSec: 0,
  };

  async exchangeAuthCode(authCode: string, redirectUri: string): Promise<AuthTokenDTO> {
    const resp = await fetch('https://www.linkedin.com/oauth/v2/accessToken', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: config.linkedin.clientId ?? '',
        client_secret: config.linkedin.clientSecret ?? '',
        code: authCode,
        grant_type: 'authorization_code',
        redirect_uri: redirectUri,
      }),
    });

    const data = await resp.json() as Record<string, unknown>;

    if (!resp.ok) {
      throw new Error(`LinkedIn token exchange failed: ${JSON.stringify(data)}`);
    }

    return {
      accessToken: data.access_token as string,
      tokenType: (data.token_type as string) ?? 'Bearer',
      refreshToken: null,
      expiresAt: data.expires_in
        ? new Date(Date.now() + (data.expires_in as number) * 1000).toISOString()
        : null,
      scopes: ((data.scope as string) ?? '').split(',').filter(Boolean),
      platformActorId: '',
      rawResponse: data,
    };
  }

  async refreshToken(_existingToken: AuthTokenDTO): Promise<AuthTokenDTO> {
    throw new Error('LinkedIn tokens cannot be refreshed programmatically. Re-authenticate via OAuth.');
  }

  async validateToken(token: AuthTokenDTO): Promise<boolean> {
    try {
      const url = `${'https://api.linkedin.com/v2/me'}?oauth2_access_token=${token.accessToken}`;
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
    const signature = headers['x-li-signature'] as string | undefined;
    const result = verifyLinkedInSignature(rawBody, signature, config.linkedin.clientSecret ?? '');

    return {
      verified: result.verified,
      reason: result.reason,
      payload: result.verified ? JSON.parse(rawBody.toString()) : {},
    };
  }

  async handleChallengeResponse(
    query: Record<string, string | undefined>
  ): Promise<ChallengeResponseResult> {
    const challengeCode = query['challenge_code'] ?? query['li.challenge'];

    if (challengeCode) {
      logger.info('LinkedIn webhook challenge received');
      return { accepted: true, challengeResponse: challengeCode, statusCode: 200 };
    }

    logger.warn('LinkedIn webhook challenge missing');
    return { accepted: false, statusCode: 403 };
  }

  async parseWebhookEvents(
    verifiedPayload: Record<string, unknown>
  ): Promise<PlatformWebhookEvent[]> {
    const events: PlatformWebhookEvent[] = [];
    const payload = verifiedPayload as any;

    if (payload.eventType === 'MESSAGE') {
      events.push({
        kind: 'inbound_message',
        platform: 'linkedin',
        message: this.buildInboundMessage(payload),
      });
    }

    if (payload.eventType === 'LEAD_FORM') {
      events.push({
        kind: 'lead_form',
        platform: 'linkedin',
        form: this.buildLeadForm(payload),
      });
    }

    if (payload.eventType === 'DELIVERY') {
      events.push({
        kind: 'delivery_receipt',
        platform: 'linkedin',
        messageId: payload.messageId ?? '',
        recipientId: payload.recipient?.urn ?? '',
        deliveredAt: new Date(payload.timestamp).toISOString(),
        watermark: payload.timestamp ?? 0,
      });
    }

    if (payload.eventType === 'READ') {
      events.push({
        kind: 'read_receipt',
        platform: 'linkedin',
        recipientId: payload.recipient?.urn ?? '',
        readAt: new Date(payload.timestamp).toISOString(),
        watermark: payload.timestamp ?? 0,
      });
    }

    return events;
  }

  async sendMessage(
    recipientId: string,
    payload: PostPayloadDTO,
    token: AuthTokenDTO
  ): Promise<PublishResultDTO> {
    return LinkedInMessengerClient.sendTextMessage(recipientId, payload.text, token);
  }

  async fetchLeadFormData(leadFormRef: string, token: AuthTokenDTO): Promise<LeadFormSubmissionDTO> {
    const url = `${'https://api.linkedin.com/v2/leadGenForms'}?q=leadForm&ids=List(${leadFormRef})`;

    const response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token.accessToken}`,
        'X-Restli-Protocol-Version': '2.0.0',
      },
    });

    const data = await response.json() as Record<string, unknown>;

    if (!response.ok) {
      throw new Error(`LinkedIn lead form fetch failed: ${JSON.stringify(data)}`);
    }

    return this.parseLinkedInLeadForm(data);
  }

  private buildInboundMessage(evt: any): InboundMessageDTO {
    return {
      messageId: evt.messageId ?? '',
      conversationId: evt.conversationUrn ?? evt.sender?.urn ?? '',
      senderId: evt.sender?.urn ?? '',
      senderName: evt.sender?.name ?? null,
      recipientId: evt.recipient?.urn ?? '',
      text: evt.body?.text ?? evt.content ?? '',
      media: [],
      isEcho: false,
      quickReplyPayload: null,
      timestamp: new Date(evt.timestamp).toISOString(),
      rawPayload: evt,
    };
  }

  private buildLeadForm(evt: any): LeadFormSubmissionDTO {
    const formData = evt.leadForm ?? {};
    return {
      leadFormRef: formData.leadGenFormId ?? '',
      platform: 'linkedin',
      fullName: formData.fullName ?? null,
      phoneNumber: formData.phoneNumber ?? null,
      email: formData.emailAddress ?? formData.email ?? null,
      city: null,
      country: null,
      customFields: [],
      adId: formData.adId ?? null,
      adName: null,
      adGroupId: null,
      campaignId: null,
      campaignName: null,
      formId: formData.leadGenFormId ?? null,
      formName: formData.formName ?? null,
      pageId: formData.associatedOrganizationUrn ?? null,
      pageName: null,
      createdAt: formData.createdAt ?? null,
      rawPayload: evt,
    };
  }

  private parseLinkedInLeadForm(data: Record<string, unknown>): LeadFormSubmissionDTO {
    const elements = (data as any)?.elements ?? [];
    const form = elements[0] ?? {};

    return {
      leadFormRef: form.id ?? '',
      platform: 'linkedin',
      fullName: null,
      phoneNumber: null,
      email: null,
      city: null,
      country: null,
      customFields: [],
      adId: null,
      adName: null,
      adGroupId: null,
      campaignId: null,
      campaignName: null,
      formId: form.id ?? null,
      formName: form.name ?? null,
      pageId: form.associatedOrganizationUrn ?? null,
      pageName: null,
      createdAt: form.createdAt ?? null,
      rawPayload: form,
    };
  }
}
