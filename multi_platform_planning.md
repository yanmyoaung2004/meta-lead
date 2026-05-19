# Multi-Platform Integration Engine — Architectural Planning Document

**Status:** Draft for Review  
**Target Platforms:** Meta (Messenger + Lead Ads, existing), TikTok (Messages + Lead Gen), LinkedIn (Messaging + Lead Gen Forms)  
**Core Pattern:** Strategy / Adapter + Polymorphic Webhook Router  
**Runtime:** Node.js 24 + TypeScript (strict mode)  
**Database:** PostgreSQL 16 + Redis 7

---

## Table of Contents

1. [Architectural Strategy](#1-architectural-strategy)
   - 1.1 Current Coupling Map
   - 1.2 Strategy/Adapter Pattern Application
   - 1.3 Standardized Post Payload Lifecycle
   - 1.4 Directory Structure
2. [Interface Contracts & DTO Layouts](#2-interface-contracts--dto-layouts)
   - 2.1 SocialMediaProvider Interface
   - 2.2 AuthTokenDTO
   - 2.3 PostPayloadDTO
   - 2.4 PublishResultDTO
   - 2.5 InboundMessageDTO
   - 2.6 LeadFormSubmissionDTO
   - 2.7 PlatformWebhookEvent (Discriminated Union)
   - 2.8 Provider Registry
3. [Unified Polymorphic Database Schema](#3-unified-polymorphic-database-schema)
   - 3.1 social_accounts Model
   - 3.2 auth_payload JSON Examples (Meta, TikTok, LinkedIn)
   - 3.3 metadata JSON Examples
   - 3.4 Migration SQL
   - 3.5 Model Impacts
4. [Atomic Task Plan Breakdown](#4-atomic-task-plan-breakdown)
   - 4.1 Phase 1: Core Abstraction & Migrations
   - 4.2 Phase 2: Platform Providers
   - 4.3 Phase 3: Polymorphic Webhook Router & Background Queues
   - 4.4 Phase 4: Integration & Multi-Engine Testing

---

## 1. Architectural Strategy

### 1.1 Current Coupling Map

Every platform-specific concern is currently hard-wired into the codebase with no abstraction layer:

| Layer | File | Coupling |
|-------|------|----------|
| Route | `src/routes/webhook.ts` | Single `/meta` prefix, Meta-only signature middleware |
| Controller | `src/controllers/webhookController.ts` | Hard-coded `messaging` / `leadgen` discriminator, Meta envelope (`entry[0].messaging`) |
| Middleware | `src/middleware/metaWebhookSignature.ts` | `X-Hub-Signature-256`, `META_APP_SECRET` |
| Queue Event | `src/queue/worker.ts` `QueueEvent` type | Union `"messaging" | "leadgen"` — cannot represent TikTok or LinkedIn events |
| Worker Handlers | `src/queue/worker.ts` `handleMessagingEvent`, `handleLeadGenEvent` | Direct calls to `MetaMessengerClient`, `MetaLeadAdsService` |
| Outbound Client | `src/services/MetaMessengerClient.ts` | `graph.facebook.com` hard-coded, `META_PAGE_ACCESS_TOKEN` |
| Lead Ads Service | `src/services/MetaLeadAdsService.ts` | `graph.facebook.com` hard-coded, page-token-based |
| Config | `src/config/index.ts` | `meta.pageAccessToken`, `meta.appSecret`, `meta.verifyToken` — flat namespace |
| Database | `prisma/schema.prisma` | `LeadSource` enum limited to `meta \| manual \| website`; no `social_accounts` table |
| Types | `src/types/index.ts` | `WebhookEventType = "messaging" | "leadgen"` — Meta-specific |

### 1.2 Strategy/Adapter Pattern Application

The refactored architecture introduces a `SocialMediaProvider` interface. Every platform (Meta, TikTok, LinkedIn) implements this interface as a **provider**. The application code never imports a platform-specific module directly — it only depends on the interface.

```
┌──────────────────────────────────────────────────────────────────┐
│                      APPLICATION LAYER                            │
│                                                                   │
│  ┌────────────┐   ┌───────────────┐   ┌──────────────────────┐   │
│  │LeadService │   │SlaService     │   │NotificationService   │   │
│  └─────┬──────┘   └───────┬───────┘   └──────────┬───────────┘   │
│        │                  │                       │               │
│  ┌─────▼──────────────────▼───────────────────────▼───────────┐   │
│  │                  Orchestration Layer                         │   │
│  │  (Queue Worker, Webhook Router, Lead Pipeline)              │   │
│  │  Operates on: PostPayloadDTO, InboundMessageDTO,            │   │
│  │               LeadFormSubmissionDTO                          │   │
│  └──────────┬────────────────────────────────────────┬─────────┘   │
│             │                                        │             │
│             ▼                                        ▼             │
│  ┌──────────────────────┐              ┌──────────────────────┐   │
│  │ SocialMediaProvider   │◄─────implements ────►│ MetaProvider       │
│  │ (interface)          │              │ TikTokProvider      │   │
│  │                      │              │ LinkedInProvider    │   │
│  └──────────────────────┘              └──────────────────────┘   │
│         │                                                          │
│         │ injects via ProviderRegistry                             │
│         ▼                                                          │
│  ┌──────────────────────────────────────────────────────────────┐ │
│  │ ProviderRegistry                                              │ │
│  │ - getProvider(platform: PlatformType): SocialMediaProvider    │ │
│  │ - register(provider: SocialMediaProvider)                     │ │
│  │ - getWebhookHandler(header: string): WebhookHandlerFn         │ │
│  └──────────────────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────────┘
```

### 1.3 Standardized Post Payload Lifecycle

Every outbound message (whether a Messenger text, a TikTok DM, or a LinkedIn InMail) follows the same pipeline:

```
Compose
  │
  ▼
PostPayloadDTO  ────►  SocialMediaProvider.publish()
  │                          │
  │                    ┌─────┴──────┐
  │                    │  Platform  │
  │                    │  Adapter   │
  │                    │  (trans-   │
  │                    │  forms to  │
  │                    │  native    │
  │                    │  API call) │
  │                    └─────┬──────┘
  │                          │
  │                          ▼
  │                   Native API SDK
  │                   (graph.facebook.com,
  │                    open.tiktokapis.com,
  │                    api.linkedin.com)
  │                          │
  │                          ▼
  │                   PublishResultDTO
  │                          │
  │                          ▼
  │                   LeadService.addMessage()
  │                   (persisted as
  │                    standardized message)
```

**Key principle:** The orchestration layer (queue worker) composes a `PostPayloadDTO` with platform-agnostic fields. The provider adapter is responsible for mapping that DTO to the platform-specific request body. The response is mapped back to a `PublishResultDTO`.

### 1.4 Directory Structure

```
src/
├── providers/                  ← NEW: all platform provider code
│   ├── SocialMediaProvider.ts  ← Interface contract
│   ├── ProviderRegistry.ts     ← Registry + factory
│   ├── dto/
│   │   ├── AuthTokenDTO.ts
│   │   ├── PostPayloadDTO.ts
│   │   ├── PublishResultDTO.ts
│   │   ├── InboundMessageDTO.ts
│   │   ├── LeadFormSubmissionDTO.ts
│   │   └── PlatformWebhookEvent.ts
│   ├── meta/                   ← Refactored from services/
│   │   ├── MetaProvider.ts     ← Adapter implementing SocialMediaProvider
│   │   ├── MetaMessengerClient.ts  ← extracted HTTP logic
│   │   ├── MetaLeadAdsService.ts   ← extracted HTTP logic
│   │   └── MetaWebhookSignature.ts ← MOVED from middleware/
│   ├── tiktok/                 ← NEW
│   │   ├── TikTokProvider.ts
│   │   ├── TikTokMessengerClient.ts
│   │   └── TikTokWebhookVerifier.ts
│   └── linkedin/               ← NEW
│       ├── LinkedInProvider.ts
│       ├── LinkedInMessengerClient.ts
│       └── LinkedInWebhookVerifier.ts
├── routes/
│   ├── webhook.ts              ← REFACTOR: polymorphic router
│   └── ...
├── controllers/
│   └── webhookController.ts    ← REFACTOR: route to provider
├── middleware/
│   └── ...                     ← metaWebhookSignature.ts REMOVED (moved to providers/)
├── queue/
│   └── worker.ts               ← REFACTOR: uses ProviderRegistry
├── services/
│   ├── MetaMessengerClient.ts  ← REMOVED (moved to providers/meta/)
│   ├── MetaLeadAdsService.ts   ← REMOVED (moved to providers/meta/)
│   └── ...
├── types/
│   └── index.ts                ← EXPANDED: PlatformType, WebhookEventType enum
└── config/
    └── index.ts                ← EXPANDED: per-platform env blocks
```

---

## 2. Interface Contracts & DTO Layouts

### 2.1 SocialMediaProvider Interface

File: `src/providers/SocialMediaProvider.ts`

```typescript
import type {
  AuthTokenDTO,
  PostPayloadDTO,
  PublishResultDTO,
  InboundMessageDTO,
  LeadFormSubmissionDTO,
} from "./dto/PlatformWebhookEvent";

/**
 * Platform identifier used for routing and database discriminator.
 */
export type PlatformType = "meta" | "tiktok" | "linkedin";

/**
 * Describes the capabilities a platform provider exposes.
 */
export interface PlatformCapabilities {
  /** Provider can send direct messages (DMs / InMails) */
  messaging: boolean;
  /** Provider can ingest structured lead form submissions */
  leadForms: boolean;
  /** Provider supports automated welcome message on first contact */
  autoWelcome: boolean;
  /** Provider uses HMAC-style webhook signature verification */
  webhookSignature: boolean;
  /** Expected interval before token refresh (seconds). 0 = no refresh needed */
  tokenRotationIntervalSec: number;
}

/**
 * Result of webhook signature verification.
 */
export interface WebhookVerificationResult {
  verified: boolean;
  /** Human-readable failure reason if verified=false */
  reason?: string;
  /** Decoded payload after verification (may be enriched by provider) */
  payload: Record<string, unknown>;
}

/**
 * Result of webhook challenge-response handshake (e.g., Meta hub.challenge).
 */
export interface ChallengeResponseResult {
  /** Whether the challenge was valid */
  accepted: boolean;
  /** The raw string to echo back to the platform */
  challengeResponse?: string;
  /** HTTP status code to return */
  statusCode: number;
}

/**
 * SocialMediaProvider — the central abstraction every platform adapter implements.
 */
export interface SocialMediaProvider {
  /** Unique platform identifier */
  readonly platform: PlatformType;
  /** Human-readable display name */
  readonly displayName: string;
  /** Capability flags */
  readonly capabilities: PlatformCapabilities;

  // ── Authentication ──

  /**
   * Exchange a short-lived or initial authorization code for a
   * long-lived token. Returns the full auth token DTO.
   */
  exchangeAuthCode(authCode: string, redirectUri: string): Promise<AuthTokenDTO>;

  /**
   * Refresh an expiring token. Called by TokenRotationService.
   * Returns a new AuthTokenDTO (the old one is invalidated).
   */
  refreshToken(existingToken: AuthTokenDTO): Promise<AuthTokenDTO>;

  /**
   * Validate current token state. Returns true if the token is
   * still usable (not expired, not revoked).
   */
  validateToken(token: AuthTokenDTO): Promise<boolean>;

  // ── Webhook Verification ──

  /**
   * Verify the authenticity of an incoming webhook request.
   * The provider extracts the relevant signature header(s) from
   * the raw Node.js IncomingMessage headers, computes the expected
   * signature, and returns the verification result with the raw payload.
   */
  verifyWebhookSignature(
    rawBody: Buffer,
    headers: Record<string, string | string[] | undefined>
  ): Promise<WebhookVerificationResult>;

  /**
   * Handle the platform-specific challenge-response handshake
   * (e.g., Meta's hub.challenge, TikTok's challenge ping).
   * Returns the response data the controller should send back.
   */
  handleChallengeResponse(
    query: Record<string, string | undefined>
  ): Promise<ChallengeResponseResult>;

  // ── Inbound Webhook Parsing ──

  /**
   * Parse a verified webhook body into a discriminated union of
   * standardized event types. The queue worker uses this to avoid
   * any platform-specific parsing logic.
   */
  parseWebhookEvents(
    verifiedPayload: Record<string, unknown>
  ): Promise<PlatformWebhookEvent[]>;

  // ── Outbound Messaging ──

  /**
   * Send a standardized message payload through the platform's
   * messaging API. Returns a publish result DTO.
   */
  sendMessage(
    recipientId: string,
    payload: PostPayloadDTO,
    token: AuthTokenDTO
  ): Promise<PublishResultDTO>;

  // ── Lead Form Data Retrieval ──

  /**
   * For platforms that use encrypted/opaque lead form references
   * (e.g., Meta leadgen_id), fetch and decrypt the actual form data.
   * Returns a standardized LeadFormSubmissionDTO.
   */
  fetchLeadFormData(
    leadFormRef: string,
    token: AuthTokenDTO
  ): Promise<LeadFormSubmissionDTO>;
}
```

### 2.2 AuthTokenDTO

File: `src/providers/dto/AuthTokenDTO.ts`

```typescript
/**
 * Standardized authentication token for any social platform.
 * Each platform's adapter is responsible for mapping its native
 * token structures into this DTO.
 */
export interface AuthTokenDTO {
  /** Opaque token string (Bearer token, access_token, etc.) */
  accessToken: string;

  /** Token type as returned by the platform (e.g., "Bearer", "MAC") */
  tokenType: string;

  /** Refresh token if the platform supports token rotation */
  refreshToken: string | null;

  /** Expiration timestamp (UTC ISO 8601) or null if non-expiring */
  expiresAt: string | null;

  /**
   * Scopes granted with this token.
   * Meta: ["pages_messaging", "pages_manage_metadata", "leads_retrieval"]
   * TikTok: ["user.info.basic", "video.publish"]
   * LinkedIn: ["w_member_social", "r_organization_social"]
   */
  scopes: string[];

  /**
   * Platform-specific user or page identifier associated with the token:
   * Meta: Page ID (e.g., "123456789012345")
   * TikTok: Open ID (e.g., "abcd-efgh-ijkl-mnop")
   * LinkedIn: Author URN (e.g., "urn:li:person:abc123")
   */
  platformActorId: string;

  /**
   * Raw response from the platform's auth endpoint.
   * Persisted for debugging and migration purposes.
   */
  rawResponse: Record<string, unknown>;
}
```

### 2.3 PostPayloadDTO

File: `src/providers/dto/PostPayloadDTO.ts`

```typescript
/**
 * A fully standardized outgoing message payload.
 * The provider adapter transforms this into the native API body format.
 * No platform-specific fields should appear at this layer.
 */
export interface PostPayloadDTO {
  /** Unique idempotency key (UUID v4) */
  idempotencyKey: string;

  /** Primary text content. May contain markdown or plain text depending on platform. */
  text: string;

  /** Optional message subject line (LinkedIn InMail subject, email subject) */
  subject?: string;

  /**
   * Attached media. The provider adapter must filter or transform
   * based on what the target platform supports.
   */
  media: PostMediaDTO[];

  /**
   * Type of message being sent.
   * - "direct": 1:1 message to a single recipient
   * - "template": Pre-approved platform template (Meta only)
   * - "broadcast": Send to multiple recipients (future)
   */
  messageType: "direct" | "template" | "broadcast";

  /**
   * Platform-specific tags or labels (e.g., Meta's MESSAGE_TAG,
   * TikTok's conversation type). The provider maps these.
   */
  platformTags?: Record<string, string>;

  /** If this is a reply, the parent message ID */
  replyToMessageId?: string;

  /** Requested delivery priority */
  priority: "standard" | "urgent";
}

/**
 * A single media item attached to a post or message.
 */
export interface PostMediaDTO {
  /** Publicly accessible URL of the media file */
  url: string;

  /** Media type */
  type: "image" | "video" | "document" | "audio";

  /** MIME type (e.g., "image/jpeg", "video/mp4") */
  mimeType: string;

  /** File name for display */
  fileName: string;

  /** File size in bytes */
  fileSizeBytes: number;

  /** Optional caption/alt text */
  caption?: string;

  /** Dimensions for image/video */
  width?: number;
  height?: number;
}
```

### 2.4 PublishResultDTO

File: `src/providers/dto/PublishResultDTO.ts`

```typescript
/**
 * Outcome of publishing a message through a platform provider.
 */
export interface PublishResultDTO {
  /** Whether the publish was accepted by the platform */
  success: boolean;

  /**
   * Platform-specific message ID.
   * Meta: "m_abc123def456"
   * TikTok: "msg_abcd1234"
   * LinkedIn: URN like "urn:li:message:abc123"
   */
  platformMessageId: string | null;

  /**
   * Conversation or thread ID the message belongs to.
   * Meta: sender PSID
   * TikTok: conversation_id
   * LinkedIn: conversation URN
   */
  conversationId: string | null;

  /** Timestamp reported by the platform (ISO 8601) */
  platformTimestamp: string | null;

  /** HTTP status code from the platform API call */
  httpStatus: number;

  /** Human-readable error message if not successful */
  errorMessage?: string;

  /** Platform-specific error code */
  platformErrorCode?: string;

  /** Rate limit status after this call */
  rateLimitRemaining?: number;
  rateLimitResetAt?: string;

  /** Raw platform response (persisted for debugging) */
  rawResponse: Record<string, unknown>;
}
```

### 2.5 InboundMessageDTO

File: `src/providers/dto/InboundMessageDTO.ts`

```typescript
/**
 * Standardized inbound message from any platform.
 * The provider adapter extracts conversation contents from the
 * native webhook payload and maps into this DTO.
 */
export interface InboundMessageDTO {
  /** Platform message ID */
  messageId: string;

  /** Conversation / thread identifier */
  conversationId: string;

  /** Sender's platform-specific user ID */
  senderId: string;

  /** Sender's display name (if available) */
  senderName: string | null;

  /** Recipient (the page/business account). For 1:1, this is the page ID */
  recipientId: string;

  /** Message text */
  text: string;

  /** Media attachments in this message */
  media: InboundMediaDTO[];

  /** Whether this is an echo of an outbound message */
  isEcho: boolean;

  /** Quick reply payload if the user tapped a button */
  quickReplyPayload: string | null;

  /** Platform timestamp (ISO 8601) */
  timestamp: string;

  /** Raw provider-specific event object (for debugging) */
  rawPayload: Record<string, unknown>;
}

export interface InboundMediaDTO {
  type: "image" | "video" | "audio" | "file" | "sticker" | "fallback";
  url: string | null;
  mimeType: string | null;
  fileSizeBytes: number | null;
}
```

### 2.6 LeadFormSubmissionDTO

File: `src/providers/dto/LeadFormSubmissionDTO.ts`

```typescript
/**
 * Standardized structured lead data from platform lead gen forms.
 * Each provider adapter maps native field_data arrays into this structure.
 */
export interface LeadFormSubmissionDTO {
  /** Platform lead reference ID */
  leadFormRef: string;

  /** Platform that originated this lead */
  platform: "meta" | "tiktok" | "linkedin";

  /** Resolved contact fields */
  fullName: string | null;
  phoneNumber: string | null;      // Raw, pre-normalization
  email: string | null;
  city: string | null;
  country: string | null;

  /** Structured answers to custom form questions */
  customFields: LeadFormCustomFieldDTO[];

  /** Ad / campaign context */
  adId: string | null;
  adName: string | null;
  adGroupId: string | null;
  campaignId: string | null;
  campaignName: string | null;
  formId: string | null;
  formName: string | null;

  /** Page or business account that owns the form */
  pageId: string | null;
  pageName: string | null;

  /** Platform timestamp (ISO 8601) */
  createdAt: string | null;

  /** Raw decrypted form data (for debugging) */
  rawPayload: Record<string, unknown>;
}

export interface LeadFormCustomFieldDTO {
  fieldName: string;
  fieldLabel: string | null;
  value: string | string[];
  fieldType: "text" | "number" | "email" | "phone" | "date" | "dropdown" | "checkbox" | "textarea";
}
```

### 2.7 PlatformWebhookEvent (Discriminated Union)

File: `src/providers/dto/PlatformWebhookEvent.ts`

```typescript
import type { PlatformType } from "../SocialMediaProvider";
import type { InboundMessageDTO } from "./InboundMessageDTO";
import type { LeadFormSubmissionDTO } from "./LeadFormSubmissionDTO";

/**
 * The discriminated union returned by every provider's
 * parseWebhookEvents() method. The queue worker pattern-matches
 * on the `kind` field to decide the processing pipeline.
 */
export type PlatformWebhookEvent =
  | PlatformInboundMessageEvent
  | PlatformLeadFormEvent
  | PlatformDeliveryReceiptEvent
  | PlatformReadReceiptEvent
  | PlatformEchoEvent;

/** An inbound 1:1 message from a user. */
export interface PlatformInboundMessageEvent {
  kind: "inbound_message";
  platform: PlatformType;
  message: InboundMessageDTO;
}

/** A structured lead form submission. */
export interface PlatformLeadFormEvent {
  kind: "lead_form";
  platform: PlatformType;
  form: LeadFormSubmissionDTO;
}

/** Delivery receipt (message was delivered to user). */
export interface PlatformDeliveryReceiptEvent {
  kind: "delivery_receipt";
  platform: PlatformType;
  messageId: string;
  recipientId: string;
  deliveredAt: string;
  watermark: number;
}

/** Read receipt (user read the message). */
export interface PlatformReadReceiptEvent {
  kind: "read_receipt";
  platform: PlatformType;
  recipientId: string;
  readAt: string;
  watermark: number;
}

/** Echo of an outbound message sent by the system. */
export interface PlatformEchoEvent {
  kind: "echo";
  platform: PlatformType;
  messageId: string;
  recipientId: string;
  text: string;
  sentAt: string;
}
```

### 2.8 Provider Registry

File: `src/providers/ProviderRegistry.ts`

```typescript
import type { SocialMediaProvider, PlatformType } from "./SocialMediaProvider";

export class ProviderRegistry {
  private static providers = new Map<PlatformType, SocialMediaProvider>();

  static register(provider: SocialMediaProvider): void {
    if (this.providers.has(provider.platform)) {
      throw new Error(`Provider "${provider.platform}" is already registered`);
    }
    this.providers.set(provider.platform, provider);
  }

  static getProvider(platform: PlatformType): SocialMediaProvider {
    const provider = this.providers.get(platform);
    if (!provider) {
      throw new Error(`No provider registered for platform "${platform}"`);
    }
    return provider;
  }

  static getAllProviders(): SocialMediaProvider[] {
    return Array.from(this.providers.values());
  }

  static getSupportedPlatforms(): PlatformType[] {
    return Array.from(this.providers.keys());
  }
}
```

---

## 3. Unified Polymorphic Database Schema

### 3.1 social_accounts Model

New Prisma model to be added to `prisma/schema.prisma`:

```prisma
enum SocialPlatform {
  meta
  tiktok
  linkedin
}

/// Encrypted-at-rest store for platform OAuth tokens and account metadata.
/// One row per platform account (page, business account, org page).
model SocialAccount {
  id             Int            @id @default(autoincrement())
  platform       SocialPlatform
  platformAccountId String     /// Platform's identifier for this account
  label          String         /// Human-friendly name (e.g., "STI Main Page")
  isActive       Boolean        @default(true)

  /// Encrypted auth payload. Application-layer AES-256-GCM encryption.
  /// Stores the full AuthTokenDTO JSON + platform-specific fields.
  authPayload    String         /// Encrypted text, not plain JSON

  /// Platform-specific metadata (page ID, OpenID, URN, etc.).
  /// Stored as plain JSON for queryable metadata fields.
  metadata       Json           /// Plain JSON (non-sensitive)

  /// Last time the token was successfully rotated
  lastTokenRotationAt DateTime?

  /// Number of consecutive token rotation failures
  tokenRotationFailures Int    @default(0)

  /// Next scheduled token rotation (computed by TokenRotationService)
  nextRotationAt DateTime?

  createdAt      DateTime       @default(now())
  updatedAt      DateTime       @updatedAt

  leads          Lead[]         /// Leads sourced from this account

  @@unique([platform, platformAccountId])
  @@index([platform, isActive])
  @@index([nextRotationAt])
  @@map("social_accounts")
}
```

### 3.2 auth_payload JSON Examples

The `authPayload` column stores encrypted JSON. The examples below show the **plaintext structure before encryption**.

#### Meta (Facebook Page)

```json
{
  "accessToken": "EAATestPageToken123...",
  "tokenType": "Bearer",
  "refreshToken": null,
  "expiresAt": "2026-06-17T14:00:00.000Z",
  "scopes": [
    "pages_messaging",
    "pages_manage_metadata",
    "pages_read_engagement",
    "leads_retrieval"
  ],
  "platformActorId": "123456789012345",
  "rawResponse": {
    "access_token": "EAATestPageToken123...",
    "token_type": "Bearer",
    "expires_in": 2678400
  },
  "meta": {
    "appId": "987654321098765",
    "pageId": "123456789012345",
    "pageName": "STI Education",
    "pageCategories": ["Education", "College & University"],
    "subscribedFields": ["messages", "messaging_postbacks", "leadgen"],
    "webhookVerifyToken": "mySelfChosenVerifyToken"
  }
}
```

#### TikTok (Business Account)

TikTok uses short-lived access tokens (2 hours) and refresh tokens (longer expiry). The provider must implement `refreshToken()` to handle rotation.

```json
{
  "accessToken": "tiktok_access_token_abc123...",
  "tokenType": "Bearer",
  "refreshToken": "tiktok_refresh_token_def456...",
  "expiresAt": "2026-05-17T16:00:00.000Z",
  "scopes": [
    "user.info.basic",
    "user.info.profile",
    "video.publish",
    "message.send"
  ],
  "platformActorId": "abcd-efgh-ijkl-mnop",
  "rawResponse": {
    "access_token": "tiktok_access_token_abc123...",
    "expires_in": 7200,
    "refresh_token": "tiktok_refresh_token_def456...",
    "refresh_expires_in": 15552000,
    "open_id": "abcd-efgh-ijkl-mnop",
    "token_type": "Bearer"
  },
  "tiktok": {
    "openId": "abcd-efgh-ijkl-mnop",
    "unionId": "union_xyz789",
    "displayName": "STI Admissions",
    "avatarUrl": "https://p16-va.tiktokcdn.com/...",
    "refreshTokenExpiresAt": "2026-08-15T14:00:00.000Z",
    "sellerId": null
  }
}
```

#### LinkedIn (Company Page)

LinkedIn uses URNs to identify entities. Tokens are long-lived (1 year) but scoped to either a person or an organization.

```json
{
  "accessToken": "AQVLinkedInToken789...",
  "tokenType": "Bearer",
  "refreshToken": null,
  "expiresAt": "2027-05-17T14:00:00.000Z",
  "scopes": [
    "w_member_social",
    "r_organization_social",
    "r_liteprofile",
    "w_organization_social",
    "rw_organization_admin"
  ],
  "platformActorId": "urn:li:organization:1234567",
  "rawResponse": {
    "access_token": "AQVLinkedInToken789...",
    "expires_in": 31536000,
    "token_type": "Bearer",
    "scope": "w_member_social,r_organization_social"
  },
  "linkedin": {
    "authorUrn": "urn:li:organization:1234567",
    "organizationId": 1234567,
    "organizationName": "STI Education",
    "vanityName": "sti-education",
    "personUrn": "urn:li:person:abcdef",
    "personName": "Admin User",
    "authMethod": "3-legged" 
  }
}
```

### 3.3 metadata JSON Examples

The `metadata` column stores non-sensitive, queryable JSON.

#### Meta

```json
{
  "pageId": "123456789012345",
  "pageUsername": "STIEducation",
  "pageName": "STI Education",
  "pageUrl": "https://www.facebook.com/STIEducation",
  "pageProfileImageUrl": "https://scontent.f...",
  "pageCategory": "Education",
  "isPublished": true,
  "instagramBusinessAccountId": "987654321",
  "connectedInstagramUsername": "sti_education",
  "messenger": {
    "welcomeMessageEnabled": true,
    "whitelistedDomains": ["https://sti.edu"],
    "iceBreakers": [
      {"question": "What programs do you offer?", "payload": "PROGRAMS"},
      {"question": "What are the fees?", "payload": "FEES"}
    ]
  }
}
```

#### TikTok

```json
{
  "openId": "abcd-efgh-ijkl-mnop",
  "unionId": "union_xyz789",
  "displayName": "STI Admissions",
  "avatarUrl": "https://p16-va.tiktokcdn.com/...",
  "bioDescription": "Admissions & enrollment inquiries",
  "isVerified": false,
  "followersCount": 1250,
  "followingCount": 42,
  "videosCount": 15,
  "messaging": {
    "welcomeMessageEnabled": true,
    "autoReplyEnabled": false,
    "inboxFilterLevel": "standard"
  }
}
```

#### LinkedIn

```json
{
  "authorUrn": "urn:li:organization:1234567",
  "organizationId": 1234567,
  "organizationName": "STI Education",
  "vanityName": "sti-education",
  "logoUrl": "https://media.licdn.com/...",
  "industry": "Education Management",
  "companySize": "51-200",
  "linkedInPageUrl": "https://www.linkedin.com/company/sti-education",
  "isOpenForMessaging": true,
  "messaging": {
    "welcomeMessageEnabled": true,
    "inMailEnabled": true,
    "monthlyInMailCapacity": 300,
    "inMailUsedThisMonth": 42
  },
  "admins": [
    {"personUrn": "urn:li:person:abcdef", "name": "Admin User", "role": "SUPER_ADMIN"},
    {"personUrn": "urn:li:person:ghijkl", "name": "Content Manager", "role": "CONTENT_ADMIN"}
  ]
}
```

### 3.4 Migration SQL

```sql
-- Create enum type if using raw SQL (Prisma handles this via migration)
CREATE TYPE "SocialPlatform" AS ENUM ('meta', 'tiktok', 'linkedin');

-- Extend LeadSource enum to include new platforms
ALTER TYPE "LeadSource" ADD VALUE IF NOT EXISTS 'tiktok';
ALTER TYPE "LeadSource" ADD VALUE IF NOT EXISTS 'linkedin';

CREATE TABLE "social_accounts" (
    "id"                  SERIAL PRIMARY KEY,
    "platform"            "SocialPlatform" NOT NULL,
    "platform_account_id" TEXT NOT NULL,
    "label"               TEXT NOT NULL,
    "is_active"           BOOLEAN NOT NULL DEFAULT true,
    "auth_payload"        TEXT NOT NULL,                -- AES-256-GCM encrypted JSON
    "metadata"            JSONB NOT NULL DEFAULT '{}',
    "last_token_rotation_at" TIMESTAMPTZ,
    "token_rotation_failures" INTEGER NOT NULL DEFAULT 0,
    "next_rotation_at"    TIMESTAMPTZ,
    "created_at"          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    "updated_at"          TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT "uq_social_accounts_platform_account"
        UNIQUE ("platform", "platform_account_id")
);

CREATE INDEX "idx_social_accounts_platform_active"
    ON "social_accounts" ("platform", "is_active");

CREATE INDEX "idx_social_accounts_next_rotation"
    ON "social_accounts" ("next_rotation_at")
    WHERE "next_rotation_at" IS NOT NULL;

-- Add foreign key on leads to social_accounts (optional: link lead to source account)
ALTER TABLE "leads"
    ADD COLUMN "social_account_id" INTEGER REFERENCES "social_accounts"("id"),
    ADD COLUMN "platform" "SocialPlatform" NOT NULL DEFAULT 'meta';

-- Update existing leads to have default social_account reference
-- (requires a data migration to populate social_account_id for existing Meta leads)

-- Index for cross-platform lead lookup
CREATE INDEX "idx_leads_platform_external_id"
    ON "leads" ("platform", "external_lead_id");
```

### 3.5 Model Impacts

The following existing models need column additions:

**leads** table additions:

| Column | Type | Default | Notes |
|--------|------|---------|-------|
| `platform` | `SocialPlatform` | `meta` | Replaces implicit source-to-platform mapping |
| `social_account_id` | `int?` (FK) | `null` | Links lead to the specific social account that sourced it |
| `platform_conversation_id` | `text?` | `null` | Platform-native conversation/thread ID |

**LeadSource** enum must be updated to include `tiktok` and `linkedin`. This allows existing lead pipeline code to remain unchanged for stage tracking while the new `platform` column provides the multi-platform discriminator for provider routing.

---

## 4. Atomic Task Plan Breakdown

### 4.1 Phase 1: Core Abstraction & Migrations

**Goal:** Establish the interface contract, DTOs, database schema, and provider registry. No platform-specific logic yet.

---

#### Task 1.1 — Create Provider Directory Structure

- **Technical Objective:** Scaffold the `src/providers/` directory tree with subdirectories for each platform.
- **Files Affected:**
  - `src/providers/` (new directory)
  - `src/providers/dto/` (new directory)
  - `src/providers/meta/` (new directory)
  - `src/providers/tiktok/` (new directory)
  - `src/providers/linkedin/` (new directory)
- **Definition of Done:**
  - Directory tree exists with placeholder `.gitkeep` files.
  - `npm run typecheck` passes (no breaking changes to existing code).

---

#### Task 1.2 — Write SocialMediaProvider Interface

- **Technical Objective:** Implement the full `SocialMediaProvider` interface in `src/providers/SocialMediaProvider.ts` with all method signatures, `PlatformType` union, `PlatformCapabilities` interface, `WebhookVerificationResult` interface, and `ChallengeResponseResult` interface exactly as specified in §2.1.
- **Files Affected:**
  - `src/providers/SocialMediaProvider.ts` (new)
- **Definition of Done:**
  - All interfaces and types from §2.1 are present.
  - `npx tsc --noEmit` passes with no errors.
  - No method has placeholder `any` types — all parameters and return types are concretely typed.

---

#### Task 1.3 — Write All DTOs

- **Technical Objective:** Implement all six DTO files under `src/providers/dto/` exactly as specified in §2.2 through §2.7.
- **Files Affected:**
  - `src/providers/dto/AuthTokenDTO.ts`
  - `src/providers/dto/PostPayloadDTO.ts`
  - `src/providers/dto/PublishResultDTO.ts`
  - `src/providers/dto/InboundMessageDTO.ts`
  - `src/providers/dto/LeadFormSubmissionDTO.ts`
  - `src/providers/dto/PlatformWebhookEvent.ts`
- **Definition of Done:**
  - Every property from the specification exists with correct TypeScript types.
  - `PlatformWebhookEvent` is a discriminated union with all five variants.
  - All files pass `npx tsc --noEmit`.

---

#### Task 1.4 — Write ProviderRegistry

- **Technical Objective:** Implement `ProviderRegistry` as specified in §2.8 — a static registry that maps `PlatformType` → `SocialMediaProvider`, with `register()`, `getProvider()`, `getAllProviders()`, and `getSupportedPlatforms()` methods.
- **Files Affected:**
  - `src/providers/ProviderRegistry.ts` (new)
- **Definition of Done:**
  - `register()` throws if a duplicate platform is registered.
  - `getProvider()` throws descriptive error if provider not found.
  - Static analysis passes.
  - Unit test: register two mock providers, retrieve by platform, verify correct instance returned.

---

#### Task 1.5 — Update TypeScript Types

- **Technical Objective:** Expand `src/types/index.ts` to include `PlatformType` and updated `WebhookEventType` that accommodates all platforms. Add `SocialPlatform` enum alias.
- **Files Affected:**
  - `src/types/index.ts`
- **Definition of Done:**
  - `PlatformType` added as `"meta" | "tiktok" | "linkedin"`.
  - Legacy `WebhookEventType` updated to remove Meta-specific hard-coding (or deprecated with JSDoc `@deprecated`).
  - No breaking changes to existing consumer code.

---

#### Task 1.6 — Add Prisma Migration (social_accounts + lead column additions)

- **Technical Objective:** Define the `SocialPlatform` enum, `SocialAccount` model, and modify the `Lead` model to add `platform`, `socialAccountId`, and `platformConversationId` columns. Generate and apply migration.
- **Files Affected:**
  - `prisma/schema.prisma`
  - `prisma/migrations/` (auto-generated)
- **Definition of Done:**
  - Prisma schema validates with `npx prisma validate`.
  - Migration generates without errors: `npx prisma migrate dev --name add_social_accounts`.
  - `LeadSource` enum extended with `tiktok` and `linkedin`.
  - New `social_accounts` table has all columns from §3.1, including indices.
  - Existing `Lead` model has new optional foreign key `socialAccountId`.
  - Old code still compiles (new columns are optional/nullable).

---

#### Task 1.7 — Expand Environment Configuration

- **Technical Objective:** Add optional environment variables for TikTok and LinkedIn credentials to `src/config/index.ts`. Make Meta variables remain required for backward compatibility, add new platform config blocks as optional.
- **Files Affected:**
  - `src/config/index.ts`
  - `.env.example`
- **Definition of Done:**
  - Zod schema accepts optional TikTok and LinkedIn env vars:
    - `TIKTOK_APP_ID`, `TIKTOK_APP_SECRET`, `TIKTOK_ACCESS_TOKEN` (all optional)
    - `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET`, `LINKEDIN_ACCESS_TOKEN` (all optional)
  - Config object exposes `config.tiktok` and `config.linkedin` namespaces (or `undefined` if not configured).
  - `.env.example` updated with commented-out TikTok and LinkedIn sections.
  - `npx tsc --noEmit` passes.

---

### 4.2 Phase 2: Platform Providers

**Goal:** Implement one full provider (Meta refactor) and two skeletal providers (TikTok, LinkedIn) that satisfy the interface.

---

#### Task 2.1 — Refactor MetaMessengerClient into MetaProvider (Adapter Wrapper)

- **Technical Objective:** Create `MetaProvider` that implements `SocialMediaProvider`. The provider delegates actual HTTP calls to the existing `MetaMessengerClient` and `MetaLeadAdsService` (which remain as internal HTTP utilities). Move `metaWebhookSignature.ts` middleware logic into the provider.
- **Files Affected:**
  - `src/providers/meta/MetaProvider.ts` (new)
  - `src/providers/meta/MetaMessengerClient.ts` (moved from `src/services/`)
  - `src/providers/meta/MetaLeadAdsService.ts` (moved from `src/services/`)
  - `src/providers/meta/MetaWebhookSignature.ts` (moved from `src/middleware/`)
  - `src/middleware/metaWebhookSignature.ts` (deleted)
  - `src/services/MetaMessengerClient.ts` (deleted)
  - `src/services/MetaLeadAdsService.ts` (deleted)
- **Definition of Done:**
  - `MetaProvider` implements every method of `SocialMediaProvider`.
  - `MetaProvider.verifyWebhookSignature()` contains the HMAC-SHA256 logic from the old middleware.
  - `MetaProvider.handleChallengeResponse()` handles `hub.mode`, `hub.verify_token`, `hub.challenge`.
  - `MetaProvider.parseWebhookEvents()` extracts `messaging[]` and `leadgen` changes from `entry[0]` and returns an array of `PlatformWebhookEvent` discriminated unions.
  - `MetaProvider.sendMessage()` calls `MetaMessengerClient.sendTextMessage()` internally, maps result to `PublishResultDTO`.
  - `MetaProvider.fetchLeadFormData()` calls `MetaLeadAdsService.fetchLeadData()`, maps to `LeadFormSubmissionDTO`.
  - `MetaProvider.capabilities` returns `{ messaging: true, leadForms: true, autoWelcome: true, webhookSignature: true, tokenRotationIntervalSec: 0 }`.
  - Old imports from `src/services/MetaMessengerClient` and `src/services/MetaLeadAdsService` are updated across the codebase.
  - All existing unit tests still pass.

---

#### Task 2.2 — Register MetaProvider on Startup

- **Technical Objective:** In the server entry point, instantiate `MetaProvider` and register it with `ProviderRegistry.register()`.
- **Files Affected:**
  - `src/server.ts`
- **Definition of Done:**
  - `MetaProvider` is imported and registered before the server starts listening.
  - `ProviderRegistry.getProvider("meta")` returns the registered instance at runtime.
  - Server starts without error.

---

#### Task 2.3 — Create TikTokProvider Skeleton

- **Technical Objective:** Implement a minimal `TikTokProvider` that satisfies the `SocialMediaProvider` interface. All methods throw `PlatformNotConfiguredError` or return sensible defaults initially. This establishes the structure for future implementation without requiring live TikTok credentials.
- **Files Affected:**
  - `src/providers/tiktok/TikTokProvider.ts` (new)
  - `src/providers/tiktok/TikTokMessengerClient.ts` (new, stub)
  - `src/providers/tiktok/TikTokWebhookVerifier.ts` (new, stub)
- **Definition of DoD:**
  - `TikTokProvider` compiles without errors.
  - `TikTokProvider.capabilities` returns `{ messaging: true, leadForms: false, autoWelcome: false, webhookSignature: true, tokenRotationIntervalSec: 7200 }`.
  - `TikTokProvider.refreshToken()` is implemented as a stub that calls the TikTok OAuth token refresh endpoint (logic is structurally correct but not tested live).
  - `TikTokProvider.verifyWebhookSignature()` validates `X-TikTok-Webhook-Signature` using HMAC-SHA256 with the app secret (structural implementation, based on TikTok's published webhook security docs).
  - `TikTokProvider.parseWebhookEvents()` accepts a TikTok-standard webhook payload structure with `event_list[]` and maps `message` events to `InboundMessageDTO`.
  - All methods have proper input validation and error handling.

---

#### Task 2.4 — Create LinkedInProvider Skeleton

- **Technical Objective:** Implement a minimal `LinkedInProvider` satisfying the interface. All methods throw `PlatformNotConfiguredError` or return sensible defaults.
- **Files Affected:**
  - `src/providers/linkedin/LinkedInProvider.ts` (new)
  - `src/providers/linkedin/LinkedInMessengerClient.ts` (new, stub)
  - `src/providers/linkedin/LinkedInWebhookVerifier.ts` (new, stub)
- **Definition of Done:**
  - `LinkedInProvider` compiles without errors.
  - `LinkedInProvider.capabilities` returns `{ messaging: true, leadForms: true, autoWelcome: true, webhookSignature: true, tokenRotationIntervalSec: 0 }` (LinkedIn tokens last 1 year).
  - `LinkedInProvider.verifyWebhookSignature()` validates the LinkedIn `X-Li-Signature` header using HMAC-SHA256.
  - `LinkedInProvider.parseWebhookEvents()` accepts a LinkedIn-standard payload with `eventType` discriminator (`MESSAGE`, `LEAD_FORM`) and maps to appropriate `PlatformWebhookEvent` variants.
  - `LinkedInProvider.sendMessage()` constructs the correct LinkedIn InMail or message API body with `recipientUrn` and `text` fields.
  - `LinkedInProvider.fetchLeadFormData()` handles LinkedIn's `leadGenFormId` and `associatedOrganizationUrn` fields.

---

#### Task 2.5 — Register TikTokProvider and LinkedInProvider on Startup

- **Technical Objective:** Add conditional registration of TikTok and LinkedIn providers in the server entry point, gated on whether their respective environment variables are configured.
- **Files Affected:**
  - `src/server.ts`
- **Definition of Done:**
  - If `TIKTOK_APP_ID` is present in env, `TikTokProvider` is registered.
  - If `LINKEDIN_CLIENT_ID` is present in env, `LinkedInProvider` is registered.
  - If neither is present, only `MetaProvider` is registered (backward compatible).
  - Server starts without error in all three configurations.

---

### 4.3 Phase 3: Polymorphic Webhook Router & Background Queues

**Goal:** Refactor the webhook route, controller, and queue worker to route through the provider registry instead of hard-coding Meta-specific logic.

---

#### Task 3.1 — Refactor Webhook Route to Be Polymorphic

- **Technical Objective:** The single `/meta` endpoint becomes a catch-all `/webhooks/:platform` endpoint that resolves the provider from the registry and delegates to its verification methods. Each platform gets its own sub-path while sharing the same controller.
- **Files Affected:**
  - `src/routes/webhook.ts`
  - `src/controllers/webhookController.ts`
- **Definition of Done:**
  - Route structure:
    - `GET /api/v1/webhooks/:platform` — challenge-response (delegates to `provider.handleChallengeResponse()`)
    - `POST /api/v1/webhooks/:platform` — event ingestion (delegates to `provider.verifyWebhookSignature()` then `provider.parseWebhookEvents()`)
  - Controller imports `ProviderRegistry.getProvider(platform)` to resolve the correct provider.
  - If platform is unsupported, returns `400 Bad Request` with `UNSUPPORTED_PLATFORM` error code.
  - Old `/meta` path continues to work via redirect or by registering both (backward compatible).
  - `npx tsc --noEmit` passes.

---

#### Task 3.2 — Refactor QueueEvent to Be Platform-Agnostic

- **Technical Objective:** The `QueueEvent` interface is updated to carry a `platform` field and a `PlatformWebhookEvent` DTO instead of the old `"messaging" | "leadgen"` union.
- **Files Affected:**
  - `src/queue/worker.ts`
  - `src/types/index.ts` (if `WebhookEventType` is still referenced)
- **Definition of Done:**
  - New `QueueEvent` interface:

```typescript
interface QueueEvent {
  id: string;
  platform: PlatformType;
  event: PlatformWebhookEvent;
  receivedAt: string;
}
```

- Old `QueueEvent` type is removed or deprecated.
- `enqueueEvent()` in the controller now accepts a `PlatformWebhookEvent` and wraps it in the new envelope.
- Idempotency key is derived from `event.message.messageId` (for inbound_message) or `event.form.leadFormRef` (for lead_form), prefixed with the platform name to avoid cross-platform collisions.

---

#### Task 3.3 — Refactor Queue Worker to Use ProviderRegistry

- **Technical Objective:** Replace the hard-coded `if (event.type === "messaging")` / `if (event.type === "leadgen")` branching in the queue worker with a pattern match on the `PlatformWebhookEvent.kind` discriminated union.
- **Files Affected:**
  - `src/queue/worker.ts`
- **Definition of Done:**
  - Worker uses a `switch (event.kind)` that handles all five variants:
    - `inbound_message` → look up or create lead, add message, trigger assignment if new
    - `lead_form` → normalize data, deduplicate, create lead, trigger assignment
    - `delivery_receipt` → log receipt (no lead mutation)
    - `read_receipt` → log read (no lead mutation)
    - `echo` → ignore (outbound messages reflected back)
  - Worker calls `ProviderRegistry.getProvider(event.platform).sendMessage()` for automated welcome messages instead of directly calling `MetaMessengerClient`.
  - Worker calls `ProviderRegistry.getProvider(event.platform).fetchLeadFormData()` for lead form resolution instead of directly calling `MetaLeadAdsService`.
  - All existing lead pipeline logic (round-robin, SLA, notification, muter) remains unchanged — it operates on standardized `LeadRecord` data.

---

#### Task 3.4 — Create Idempotency Key Factory

- **Technical Objective:** Create `src/providers/IdempotencyKeyFactory.ts` that deterministically generates idempotency keys for any `PlatformWebhookEvent` variant, ensuring no cross-platform collision.
- **Files Affected:**
  - `src/providers/IdempotencyKeyFactory.ts` (new)
  - `src/queue/worker.ts` (update call site)
- **Definition of Done:**
  - Function `generateIdempotencyKey(event: PlatformWebhookEvent): string` returns:
    - For `inbound_message`: `"meta:msg:m_abc123"`, `"tiktok:msg:msg_abc"`, `"linkedin:msg:urn:li:msg:abc"`
    - For `lead_form`: `"meta:leadgen:abc123"`, `"tiktok:leadgen:..."`, `"linkedin:leadgen:..."`
    - For other kinds: `"{platform}:{kind}:{someUniqueId}"`
  - Keys are namespaced by platform to prevent collisions.
  - Function is pure (no I/O, deterministic).

---

#### Task 3.5 — Update LeadService for Multi-Platform

- **Technical Objective:** The `LeadService` needs to support looking up leads by `platform + externalLeadId` (instead of just `externalLeadId`), since TikTok and LinkedIn will have their own user ID formats that could collide without the platform qualifier.
- **Files Affected:**
  - `src/services/LeadService.ts`
- **Definition of Done:**
  - New method `findByPlatformExternalId(platform: PlatformType, externalId: string)` added.
  - New method `findByPlatformPhone(platform: PlatformType, phone: string)` added.
  - `createLead()` accepts `platform` and `socialAccountId` parameters.
  - Old `findByExternalId()` is deprecated via JSDoc `@deprecated` and internally delegates to the new method with `platform: "meta"`.
  - `npx tsc --noEmit` passes.
  - Existing callers in the worker continue to work unchanged.

---

### 4.4 Phase 4: Integration & Multi-Engine Testing

**Goal:** Verify the refactored architecture compiles, all existing tests pass, and new platform-specific tests validate the provider contract.

---

#### Task 4.1 — Create SocialMediaProvider Contract Test Suite

- **Technical Objective:** Write a shared contract test suite that every provider implementation must pass. This ensures structural compliance with the interface.
- **Files Affected:**
  - `tests/providers/contract/SocialMediaProviderContract.ts` (new)
- **Definition of Done:**
  - Test suite validates:
    - Provider returns correct `platform` value.
    - Provider returns `PlatformCapabilities` with all fields populated.
    - Provider's `verifyWebhookSignature()` returns a `WebhookVerificationResult` with the correct shape.
    - Provider's `handleChallengeResponse()` returns a `ChallengeResponseResult` with status code and `accepted` boolean.
    - Provider's `parseWebhookEvents()` returns an array of `PlatformWebhookEvent` discriminated unions.
    - Provider's `sendMessage()` returns a `PublishResultDTO`.
    - Provider's `fetchLeadFormData()` returns a `LeadFormSubmissionDTO`.
  - All contract tests are type-level assertions (no network calls).
  - `npx vitest run tests/providers/contract/` passes with zero failures.

---

#### Task 4.2 — Write MetaProvider Unit Tests

- **Technical Objective:** Test the refactored MetaProvider with mocked HTTP responses.
- **Files Affected:**
  - `tests/providers/meta/MetaProvider.test.ts` (new, replaces old Meta-specific service tests)
- **Definition of Done:**
  - Tests cover:
    - `verifyWebhookSignature()` — valid signature passes, invalid signature fails with reason.
    - `handleChallengeResponse()` — valid token returns `accepted: true` with challenge, invalid token returns `accepted: false` with 403.
    - `parseWebhookEvents()` — Messenger payload produces `PlatformInboundMessageEvent`, leadgen payload produces `PlatformLeadFormEvent`.
    - `sendMessage()` — success returns `PublishResultDTO` with `messageId`, failure returns `success: false` with error.
    - `fetchLeadFormData()` — valid leadgen_id returns parsed `LeadFormSubmissionDTO`.
  - All provider-level HTTP calls are mocked.
  - 100% of the MetaProvider's public methods have at least one test.

---

#### Task 4.3 — Write TikTokProvider Unit Tests

- **Technical Objective:** Test the TikTokProvider's structural integrity and webhook parsing with mocked payloads.
- **Files Affected:**
  - `tests/providers/tiktok/TikTokProvider.test.ts` (new)
- **Definition of Done:**
  - Tests cover:
    - `parseWebhookEvents()` — TikTok webhook with `event_list[].type === "message"` produces an `InboundMessageDTO`.
    - `verifyWebhookSignature()` — validates format of `X-TikTok-Webhook-Signature`.
    - `sendMessage()` — returns correctly shaped `PublishResultDTO`.
    - `refreshToken()` — validates that stub calls the expected OAuth endpoint.
  - No live TikTok API calls — all responses mocked.

---

#### Task 4.4 — Write LinkedInProvider Unit Tests

- **Technical Objective:** Test the LinkedInProvider's structural integrity and webhook parsing with mocked payloads.
- **Files Affected:**
  - `tests/providers/linkedin/LinkedInProvider.test.ts` (new)
- **Definition of Done:**
  - Tests cover:
    - `parseWebhookEvents()` — LinkedIn `eventType === "MESSAGE"` produces `PlatformInboundMessageEvent`; `eventType === "LEAD_FORM"` produces `PlatformLeadFormEvent`.
    - `sendMessage()` — validates InMail body construction with recipient URN.
    - `verifyWebhookSignature()` — validates `X-Li-Signature` header format.
  - No live LinkedIn API calls.

---

#### Task 4.5 — Write ProviderRegistry Unit Tests

- **Technical Objective:** Test the registry's registration, retrieval, duplicate detection, and error handling.
- **Files Affected:**
  - `tests/providers/ProviderRegistry.test.ts` (new)
- **Definition of Done:**
  - Tests:
    - Register a provider and retrieve it with `getProvider()`.
    - `getProvider()` throws descriptive error for unregistered platform.
    - `register()` throws for duplicate platform registration.
    - `getAllProviders()` returns all registered providers.
    - `getSupportedPlatforms()` returns array of platform strings.
  - All tests pass.

---

#### Task 4.6 — Write Polymorphic Webhook Route Integration Tests

- **Technical Objective:** Test the refactored webhook routes with supertest, using mock providers to simulate each platform.
- **Files Affected:**
  - `tests/routes.test.ts` (updated)
- **Definition of Done:**
  - Tests:
    - `GET /api/v1/webhooks/meta?hub.mode=subscribe&hub.verify_token=...&hub.challenge=123` returns `123` (existing test passes unchanged).
    - `GET /api/v1/webhooks/tiktok?challenge_code=abc` returns TikTok's expected challenge response.
    - `GET /api/v1/webhooks/linkedin` returns LinkedIn's expected challenge response.
    - `GET /api/v1/webhooks/unknown` returns 400 with `UNSUPPORTED_PLATFORM`.
    - `POST /api/v1/webhooks/meta` with valid signature processes event and returns 200.
    - `POST /api/v1/webhooks/meta` with invalid signature returns 401.
  - Tests use mocked providers registered before each test.

---

#### Task 4.7 — Full Regression Test Suite

- **Technical Objective:** Run the entire test suite to ensure the refactored architecture does not break any existing functionality.
- **Files Affected:**
  - All test files (passive verification)
- **Definition of Done:**
  - `npx vitest run` passes with zero failures.
  - `npx tsc --noEmit` passes with zero errors.
  - Coverage report shows >= 80% line coverage on `src/providers/`.
  - All existing 22 tests from the pre-refactor suite still pass (backward compatibility verified).

---

#### Task 4.8 — Architecture Decision Record

- **Technical Objective:** Document all architectural decisions made during the refactor into `ARCHITECTURE_NOTES.md` for new developer onboarding.
- **Files Affected:**
  - `ARCHITECTURE_NOTES.md` (updated)
- **Definition of Done:**
  - Document includes:
    - Why Strategy/Adapter pattern was chosen over conditional branching.
    - How the `PlatformWebhookEvent` discriminated union enables type-safe pattern matching.
    - The encryption strategy for `auth_payload` (AES-256-GCM, application-layer encryption).
    - Why `metadata` is stored as plain JSONB (non-sensitive, queryable).
    - Token rotation lifecycle for each platform.
    - The idempotency key namespacing convention (`platform:eventType:platformId`).
    - How to add a new platform provider in 5 steps.

---

## Summary: File Change Inventory

### New Files (20)

| File | Phase |
|------|-------|
| `src/providers/SocialMediaProvider.ts` | 1 |
| `src/providers/ProviderRegistry.ts` | 1 |
| `src/providers/IdempotencyKeyFactory.ts` | 3 |
| `src/providers/dto/AuthTokenDTO.ts` | 1 |
| `src/providers/dto/PostPayloadDTO.ts` | 1 |
| `src/providers/dto/PublishResultDTO.ts` | 1 |
| `src/providers/dto/InboundMessageDTO.ts` | 1 |
| `src/providers/dto/LeadFormSubmissionDTO.ts` | 1 |
| `src/providers/dto/PlatformWebhookEvent.ts` | 1 |
| `src/providers/meta/MetaProvider.ts` | 2 |
| `src/providers/meta/MetaMessengerClient.ts` | 2 (moved) |
| `src/providers/meta/MetaLeadAdsService.ts` | 2 (moved) |
| `src/providers/meta/MetaWebhookSignature.ts` | 2 (moved) |
| `src/providers/tiktok/TikTokProvider.ts` | 2 |
| `src/providers/tiktok/TikTokMessengerClient.ts` | 2 |
| `src/providers/tiktok/TikTokWebhookVerifier.ts` | 2 |
| `src/providers/linkedin/LinkedInProvider.ts` | 2 |
| `src/providers/linkedin/LinkedInMessengerClient.ts` | 2 |
| `src/providers/linkedin/LinkedInWebhookVerifier.ts` | 2 |
| `tests/providers/contract/SocialMediaProviderContract.ts` | 4 |
| `tests/providers/meta/MetaProvider.test.ts` | 4 |
| `tests/providers/tiktok/TikTokProvider.test.ts` | 4 |
| `tests/providers/linkedin/LinkedInProvider.test.ts` | 4 |
| `tests/providers/ProviderRegistry.test.ts` | 4 |

### Modified Files (9)

| File | Phase | Change |
|------|-------|--------|
| `src/types/index.ts` | 1 | Add `PlatformType`, expand `WebhookEventType` |
| `prisma/schema.prisma` | 1 | Add `SocialAccount` model, extend `Lead` model |
| `src/config/index.ts` | 1 | Add TikTok/LinkedIn env vars |
| `.env.example` | 1 | Add TikTok/LinkedIn sections |
| `src/routes/webhook.ts` | 3 | Polymorphic platform routing |
| `src/controllers/webhookController.ts` | 3 | Delegate to provider from registry |
| `src/queue/worker.ts` | 3 | Pattern-match on `PlatformWebhookEvent.kind` |
| `src/services/LeadService.ts` | 3 | Multi-platform lookup methods |
| `src/server.ts` | 2 | Register providers |
| `tests/routes.test.ts` | 4 | Add multi-platform route tests |
| `ARCHITECTURE_NOTES.md` | 4 | ADR documentation |

### Deleted Files (4)

| File | Phase | Replacement |
|------|-------|-------------|
| `src/middleware/metaWebhookSignature.ts` | 2 | `src/providers/meta/MetaWebhookSignature.ts` |
| `src/services/MetaMessengerClient.ts` | 2 | `src/providers/meta/MetaMessengerClient.ts` |
| `src/services/MetaLeadAdsService.ts` | 2 | `src/providers/meta/MetaLeadAdsService.ts` |

---

*End of Architectural Planning Document — Multi-Platform Integration Engine v1.0*
