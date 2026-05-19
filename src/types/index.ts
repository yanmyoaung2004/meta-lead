import type { $Enums } from '../generated/prisma/client';

export type LeadSource = $Enums.LeadSource;
export type LeadStage = $Enums.LeadStage;
export type SlaStatus = $Enums.SlaStatus;
export type SocialPlatform = $Enums.SocialPlatform;

export type { PlatformType } from '../providers/SocialMediaProvider';

/**
 * @deprecated Use PlatformWebhookEvent from providers/dto instead.
 */
export type WebhookEventType = 'messaging' | 'leadgen';

/**
 * @deprecated Use PlatformWebhookEvent from providers/dto instead.
 */
export interface WebhookEvent {
  type: WebhookEventType;
  rawPayload: Record<string, unknown>;
  receivedAt: Date;
}
