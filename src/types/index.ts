import type { $Enums } from '../generated/prisma/client';

export type LeadSource = $Enums.LeadSource;
export type LeadStage = $Enums.LeadStage;
export type SlaStatus = $Enums.SlaStatus;

export type WebhookEventType = 'messaging' | 'leadgen';

export interface WebhookEvent {
  type: WebhookEventType;
  rawPayload: Record<string, unknown>;
  receivedAt: Date;
}
