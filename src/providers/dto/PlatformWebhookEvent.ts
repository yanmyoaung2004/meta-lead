import type { PlatformType } from "../SocialMediaProvider";
import type { InboundMessageDTO } from "./InboundMessageDTO";
import type { LeadFormSubmissionDTO, LeadFormCustomFieldDTO } from "./LeadFormSubmissionDTO";
import type { AuthTokenDTO } from "./AuthTokenDTO";
import type { PostPayloadDTO } from "./PostPayloadDTO";
import type { PublishResultDTO } from "./PublishResultDTO";

export type PlatformWebhookEvent =
  | PlatformInboundMessageEvent
  | PlatformLeadFormEvent
  | PlatformDeliveryReceiptEvent
  | PlatformReadReceiptEvent
  | PlatformEchoEvent;

export interface PlatformInboundMessageEvent {
  kind: "inbound_message";
  platform: PlatformType;
  message: InboundMessageDTO;
}

export interface PlatformLeadFormEvent {
  kind: "lead_form";
  platform: PlatformType;
  form: LeadFormSubmissionDTO;
}

export interface PlatformDeliveryReceiptEvent {
  kind: "delivery_receipt";
  platform: PlatformType;
  messageId: string;
  recipientId: string;
  deliveredAt: string;
  watermark: number;
}

export interface PlatformReadReceiptEvent {
  kind: "read_receipt";
  platform: PlatformType;
  recipientId: string;
  readAt: string;
  watermark: number;
}

export interface PlatformEchoEvent {
  kind: "echo";
  platform: PlatformType;
  messageId: string;
  recipientId: string;
  text: string;
  sentAt: string;
}

export type { AuthTokenDTO, PostPayloadDTO, PublishResultDTO, InboundMessageDTO, LeadFormSubmissionDTO, LeadFormCustomFieldDTO };
