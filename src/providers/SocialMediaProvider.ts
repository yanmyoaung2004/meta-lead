import type {
  AuthTokenDTO,
  PostPayloadDTO,
  PublishResultDTO,
  LeadFormSubmissionDTO,
  PlatformWebhookEvent,
} from "./dto/PlatformWebhookEvent";

export type PlatformType = "meta" | "tiktok" | "linkedin";

export interface PlatformCapabilities {
  messaging: boolean;
  leadForms: boolean;
  autoWelcome: boolean;
  webhookSignature: boolean;
  tokenRotationIntervalSec: number;
}

export interface WebhookVerificationResult {
  verified: boolean;
  reason?: string;
  payload: Record<string, unknown>;
}

export interface ChallengeResponseResult {
  accepted: boolean;
  challengeResponse?: string;
  statusCode: number;
}

export interface SocialMediaProvider {
  readonly platform: PlatformType;
  readonly displayName: string;
  readonly capabilities: PlatformCapabilities;

  exchangeAuthCode(authCode: string, redirectUri: string): Promise<AuthTokenDTO>;

  refreshToken(existingToken: AuthTokenDTO): Promise<AuthTokenDTO>;

  validateToken(token: AuthTokenDTO): Promise<boolean>;

  verifyWebhookSignature(
    rawBody: Buffer,
    headers: Record<string, string | string[] | undefined>
  ): Promise<WebhookVerificationResult>;

  handleChallengeResponse(
    query: Record<string, string | undefined>
  ): Promise<ChallengeResponseResult>;

  parseWebhookEvents(
    verifiedPayload: Record<string, unknown>
  ): Promise<PlatformWebhookEvent[]>;

  sendMessage(
    recipientId: string,
    payload: PostPayloadDTO,
    token: AuthTokenDTO
  ): Promise<PublishResultDTO>;

  fetchLeadFormData(
    leadFormRef: string,
    token: AuthTokenDTO
  ): Promise<LeadFormSubmissionDTO>;
}
