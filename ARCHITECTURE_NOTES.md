# Multi-Platform Integration Architecture — Decision Record

## Why Strategy/Adapter Pattern Over Conditional Branching

Conditional branching (`if platform === "meta"` / `else if platform === "tiktok"`) was rejected because:
- Every new platform requires modifying existing files, increasing regression risk
- Type narrowing becomes cumbersome as the number of platforms grows
- Cannot unit-test platform logic in isolation — all code paths interleaved
- The webhook route, controller, queue worker, and config all accumulate platform-specific conditionals

The Strategy/Adapter pattern encapsulates each platform behind a `SocialMediaProvider` interface. The orchestration layer (webhook router, queue worker) never imports platform-specific code — it only depends on the interface. Adding a new platform is a single-provider addition with zero changes to orchestration.

## PlatformWebhookEvent Discriminated Union for Type-Safe Pattern Matching

`PlatformWebhookEvent` is a discriminated union with a `kind` field (`inbound_message`, `lead_form`, `delivery_receipt`, `read_receipt`, `echo`). This enables:
- Exhaustive `switch` statements — TypeScript ensures all variants are handled
- Dead-code elimination — the compiler knows exactly which variants exist
- No `as any` casts in the queue worker

Each `kind` carries only the relevant data (e.g., `inbound_message` has `message: InboundMessageDTO`; `lead_form` has `form: LeadFormSubmissionDTO`). The worker pattern-matches on `kind` to dispatch to the correct handler.

## Auth Payload Encryption Strategy

`auth_payload` in the `social_accounts` table stores encrypted JSON (AES-256-GCM, application-layer encryption). The raw AuthTokenDTO is serialized to JSON, then encrypted before storage. This ensures:
- Token material is never visible at the database level
- Application key rotation invalidates all stored tokens
- The same encryption mechanism works for Meta, TikTok, and LinkedIn tokens

The `metadata` column stores non-sensitive JSONB that IS queryable (page name, display name, follower counts). It is never encrypted.

## Token Rotation Lifecycle Per Platform

| Platform | Token Type | Lifetime | Refreshable | Interval (sec) |
|----------|-----------|----------|-------------|----------------|
| Meta | Page Access Token | ~60 days | No (must regenerate) | 0 |
| TikTok | Access + Refresh | 2h + ~180 days | Yes, via refresh_token | 7200 |
| LinkedIn | OAuth 2.0 Bearer | 365 days | No (must re-auth) | 0 |

The `tokenRotationIntervalSec` capability tells the `TokenRotationService` (future) how often to call `refreshToken()`. A value of 0 means no automated rotation is supported.

## Idempotency Key Namespacing Convention

Keys are namespaced as `{platform}:{eventKind}:{platformId}`:

- `meta:msg:m_abc123` — Meta inbound message
- `tiktok:leadgen:form_ref_xyz` — TikTok lead form
- `linkedin:delivery:urn:li:msg:abc` — LinkedIn delivery receipt
- `meta:read:psid_123:1700000000000` — Meta read receipt

This guarantees no collisions between platforms while maintaining a deterministic, pure-function key derivation.

## How to Add a New Platform Provider in 5 Steps

1. **Create provider directory** — `src/providers/{platform}/` with `{Platform}Provider.ts`, `{Platform}MessengerClient.ts`, `{Platform}WebhookVerifier.ts`
2. **Implement SocialMediaProvider** — All 9 methods including webhook verification, challenge response, event parsing, messaging, and lead form retrieval
3. **Register in server.ts** — Add `ProviderRegistry.register(new {Platform}Provider())` (optionally gated on env vars)
4. **Add env vars** — Extend `src/config/index.ts` Zod schema with new platform credentials; update `.env.example`
5. **Write tests** — Create `tests/providers/{platform}/{Platform}Provider.test.ts` implementing the shared contract suite

The polymorphic webhook route (`/webhooks/:platform`) and queue worker automatically support the new platform — zero changes needed in the orchestration layer.
