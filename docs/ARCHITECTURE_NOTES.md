# Architecture Notes

## Tech Stack Decisions

| Concern | Choice | Rationale |
|---------|--------|-----------|
| Runtime | Node.js 24 + TypeScript | Matches plan; strict mode enforced |
| HTTP Framework | Express | Industry standard, wide middleware ecosystem |
| ORM | Prisma | Type-safe, auto-generated client, migrations built-in |
| Queue / Idempotency | Redis + ioredis | Fast, atomic SET NX for dedup, pub/sub capable |
| Logging | pino | Low overhead, structured JSON output, good for production |
| Validation | Zod | Runtime type safety, composable schemas, excellent DX |
| Real-time | Socket.IO | Reliable WebSocket transport with auto-reconnect and rooms |
| Scheduling | node-cron | Lightweight in-process cron for SLA checks |
| Testing | Vitest | Fast, Jest-compatible API, ESM/TypeScript native |

## Folder Structure

```
src/
  config/       — App configuration (env, logger, db clients)
  routes/       — Express route definitions (thin, delegating to controllers)
  controllers/  — Request handling, validation, response formatting
  services/     — Business logic (lead, agent, SLA, round-robin, etc.)
  middleware/   — Express middleware (auth, webhook sig, rate-limit, error)
  models/       — Domain types / TypeScript interfaces (not ORM models)
  types/        — Shared type definitions, enums, branded types
  utils/        — Pure utility functions (response helpers, async handler)
  queue/        — Background worker (Redis consumer)
  websocket/    — Socket.IO setup, event definitions, room management
tests/          — Vitest test files (mirrors src/ structure)
```

## Architectural Principles

1. **Layer isolation**: Routes → Controllers → Services. Routes never contain business logic. Controllers handle HTTP concerns (parsing, validation, status codes). Services contain pure business logic.
2. **Error handling**: All async routes wrapped in `asyncHandler`. A single global error middleware normalizes all errors into `{ success, error: { code, message, details? } }` shape.
3. **Idempotency first**: Every inbound webhook event is deduplicated via Redis SET NX before any processing. This is the first gate.
4. **Background processing**: Webhooks return 200 immediately and enqueue work to Redis. A worker drains the queue asynchronously, preventing backpressure on Facebook webhook calls.
5. **Type safety**: Zod schemas at the controller boundary validate all external input. Prisma-generated types provide DB-level type safety. Business logic operates on typed domain models.

## Assumptions

- Facebook Page Access Token is long-lived and provisioned out-of-band
- Agent records are pre-seeded (admin UI is out of scope for initial build)
- SLA deadline is a global config constant (per-agent SLA is a future enhancement)
- Phone numbers are assumed Myanmar (MM) prefix unless detected otherwise
- WebSocket auth uses JWT (token issued by an auth service — scope for future)

## Data Flow

```
[Facebook Webhook] ─► [Express Route] ─► [Redis Queue]
                                               │
                                    [Queue Worker]
                                               │
                                    [Idempotency Check]
                                               │
                                    [Lead Service]
                                               │
                                    [RoundRobin Dispatcher]
                                               │
                                    [SLA Service] ──► [DB]
                                               │
                                    [Messenger Client / Socket.IO]
```
