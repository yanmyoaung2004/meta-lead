# Development Plan: STI Admissions Lead Management System

## Architecture Overview

A TypeScript backend application that ingests leads from Facebook Messenger and Lead Ads, assigns them to admissions agents via round-robin, enforces SLA response times, sends automated welcome messages, and notifies agents in real-time via WebSocket.

**Tech Stack Assumptions:** Node.js + TypeScript, Express/Fastify, PostgreSQL, Redis (for idempotency & queue), Socket.IO, Facebook Graph API.

---

## Phase 0: Project Scaffolding & Infrastructure

### Task 0.1 — Initialize TypeScript Project

- Initialize `package.json` with `npm init`
- Install core dependencies: `typescript`, `express`, `ts-node`, `nodemon`
- Configure `tsconfig.json` with strict mode, ES2020 target, commonjs modules
- Set up folder structure:
  ```
  src/
    config/
    routes/
    controllers/
    services/
    middleware/
    types/
    utils/
    queue/
    websocket/
    database/
  tests/
  docs/
  prisma/
  ```
- Create `npm run dev`, `npm run build`, `npm run start` scripts

### Task 0.2 — Database Setup (PostgreSQL + Prisma)

- Install `@prisma/client`, `prisma`
- Define initial `prisma/schema.prisma` with all models:
  - `Agent` (id, name, email, phone, avatar_url, is_active, created_at)
  - `Lead` (id, source, external_lead_id, name, phone, email, current_stage, assigned_agent_id, is_bot_muted, created_at, updated_at)
  - `LeadSlaLog` (id, lead_id, assigned_at, sla_deadline, first_response_at, status)
  - `LeadMessage` (id, lead_id, message_id, direction, content, message_type, sent_at)
- Run `npx prisma migrate dev`

### Task 0.3 — Environment & Configuration

- Create `.env.example` with all required variables:
  - `PORT`, `DATABASE_URL`, `REDIS_URL`
  - `META_PAGE_ACCESS_TOKEN`, `META_APP_SECRET`, `META_VERIFY_TOKEN`
  - `SLA_RESPONSE_MINUTES` (default 15)
  - `CORS_ORIGIN`
- Create `src/config/index.ts` that loads and validates env vars
- Create `src/config/logger.ts` using `pino` or `winston`

### Task 0.4 — Redis Setup (Idempotency & Queue)

- Install `ioredis`
- Create `src/config/redis.ts` — Redis client singleton
- Implement connection health-check and reconnection logic

### Task 0.5 — Error Handling & Response Utilities

- Create `src/utils/ApiError.ts` — custom error class with status code, message, code
- Create `src/utils/asyncHandler.ts` — wrapper for async route handlers
- Create `src/utils/response.ts` — standardized JSON response helpers
- Create global error-handling middleware

---

## Phase 1: Facebook Webhook Integration

### Task 1.1 — Webhook Verification Endpoint

- Create `GET /api/v1/webhooks/meta`
- Implement Facebook's `hub.verify_token` challenge-response handshake
- Return `hub.challenge` if token matches `META_VERIFY_TOKEN`

### Task 1.2 — Message Ingestion Webhook

- Create `POST /api/v1/webhooks/meta` route
- Parse `messaging` webhook event payload
- Extract: `sender.id` (PSID), `message.mid`, `message.text`, timestamp
- Return `200 OK` within 500ms (no heavy processing here)
- Push raw event to Redis queue for background processing

### Task 1.3 — Lead Gen Webhook

- Handle `leadgen` webhook event in the same `POST /api/v1/webhooks/meta`
- Extract: `leadgen_id`, `page_id`, `ad_id`
- Acknowledge with `200 OK` immediately
- Push `leadgen` event to Redis queue for background processing

### Task 1.4 — Webhook Security & Validation

- Implement request signature verification using `META_APP_SECRET`
- Verify `X-Hub-Signature-256` header matches SHA256 HMAC of raw body
- Create `src/middleware/metaWebhookSignature.ts`
- Reject unverified requests with `401`

---

## Phase 2: Lead Processing Pipeline

### Task 2.1 — Background Queue Worker

- Create `src/queue/worker.ts` — subscribes to Redis queue
- Process one event at a time (configurable concurrency)
- Route events by type: `messaging` vs `leadgen`
- Implement retry with exponential backoff (max 3 attempts)
- Log failures to `lead_processing_errors` table

### Task 2.2 — Idempotency Filter

- Create `src/services/IdempotencyService.ts`
- Before processing: check Redis cache for `mid` or `leadgen_id`
- If key exists, skip processing (idempotent)
- If new, store key in Redis with TTL of 24 hours
- Use `SET NX` to prevent race conditions

### Task 2.3 — Lead Lookup & Deduplication

- Create `src/services/LeadService.ts`
- For Messenger messages: look up lead by `external_lead_id` (PSID)
- For Lead Ads: look up by phone or email
- If lead exists: append message to thread
- If lead does not exist: proceed to creation

### Task 2.4 — Lead Creation Service

- Create `LeadService.createLead()`:
  - Insert into `leads` table with `source: 'meta'`, `current_stage: 'lead'`, `external_lead_id`
  - For Lead Ads: include `name`, `phone`, `email`
- Return the created lead record

### Task 2.5 — Lead Ads Secure Data Fetch

- Create `src/services/MetaLeadAdsService.ts`
- After receiving `leadgen_id`, call `GET /{version}/{leadgen_id}?access_token={page_access_token}`
- Parse the encrypted form data response
- Extract fields: `full_name`, `phone_number`, `email`, `city`, etc.
- Return normalized field map

---

## Phase 3: Phone Number Standardization

### Task 3.1 — Phone Standardizer Service

- Create `src/services/PhoneStandardizer.ts`
- Remove all whitespace, dashes, parentheses
- Handle Myanmar (MM) numbers specifically:
  - Drop leading `0` (e.g., `09 799 123456` → `9799123456`)
  - Prepend `+959` country code
- Handle international prefixes (`+`, `00`)
- Validate final E.164 format (e.g., `+959799123456`)
- Return `{ original, normalized, country_code, valid }`

### Task 3.2 — Unit Tests for Phone Standardizer

- Write test suite covering:
  - `09 799 123456` → `+959799123456`
  - `09799123456` → `+959799123456`
  - `+959799123456` → stays unchanged
  - Empty/null input → returns null
  - Non-MM numbers → pass through with validation

---

## Phase 4: Round-Robin Agent Assignment

### Task 4.1 — Agent Model & Repository

- Create `AgentService` with CRUD for agents
- Agents have: `id`, `name`, `email`, `phone`, `is_active`, `assigned_leads_count`
- Support activating/deactivating agents

### Task 4.2 — RoundRobinDispatcher Service

- Create `src/services/RoundRobinDispatcher.ts`
- Maintain a pointer (can be Redis atomic counter or DB column)
- Get the next active agent with least current assignments
- Assign lead: update `leads.assigned_agent_id`
- Increment agent's `assigned_leads_count`
- Handle edge cases: all agents offline, agent capacity full

### Task 4.3 — Fallback & Override Logic

- If no agents available, assign to a `pending_pool` with null agent
- Super admin API endpoint to manually reassign leads
- RoundRobin can be reset/rebalanced via admin dashboard later

---

## Phase 5: SLA Monitoring & Tracking

### Task 5.1 — SLA Log Service

- Create `SlaService.logAssignment()`:
  - Insert `lead_sla_logs` record
  - Set `assigned_at = NOW()`
  - Set `sla_deadline = NOW() + {SLA_RESPONSE_MINUTES} minutes`
  - Initial `status = 'pending'`

### Task 5.2 — SLA Deadline Checker (Cron)

- Create `src/services/SlaMonitor.ts`
- Run every 30 seconds (or via `node-cron`)
- Query: `SELECT * FROM lead_sla_logs WHERE status = 'pending' AND sla_deadline < NOW()`
- For each expired SLA:
  - Update `status = 'breached'`
  - Emit WebSocket alert to admin dashboard
  - Log escalation event (can trigger escalation chain)

### Task 5.3 — First Response Tracking

- When a manual agent message is sent for a lead:
  - Check if `lead_sla_logs.first_response_at` is null
  - Set `first_response_at = NOW()`
  - Compute `response_time_seconds`
  - Update `status = 'responded'`

---

## Phase 6: Automated Welcome Messages

### Task 6.1 — Facebook Graph API Client

- Create `src/services/MetaMessengerClient.ts`
- Send messages via `POST /{version}/me/messages?access_token={token}`
- Support text messages and template messages
- Handle error codes: rate limiting, expired tokens, message duplicates

### Task 6.2 — Welcome Message Trigger

- After lead creation + agent assignment (Messenger flow only):
  - Check `source = 'meta'` AND lead came from chat (not lead form)
  - Compose welcome template message:
    - Text: "Hi! Thanks for reaching out to us. An Admissions Officer has been assigned to help you with the diploma fees and will message you shortly."
  - Call `MetaMessengerClient.sendMessage()`
  - Log sent message in `lead_messages` table
  - On failure: retry once, then log to error queue

### Task 6.3 — Welcome Message Templates

- Store message templates in database or config
- Support locale-based templates (future)
- Preview endpoint for admin review of active template

---

## Phase 7: Real-Time WebSocket Notification Gateway

### Task 7.1 — Socket.IO Server Setup

- Install `socket.io`
- Create `src/websocket/index.ts` — Socket.IO server attached to HTTP server
- Configure CORS for agent dashboard origin
- Authentication middleware: validate JWT token on connection

### Task 7.2 — Agent Notification Events

- On lead assignment: emit `lead:assigned` to the specific agent's room
- Payload: `{ leadId, name, phone, source, slaDeadline }`
- On SLA breach: emit `sla:breached` to admin room
- On new message from prospect: emit `lead:newMessage`

### Task 7.3 — WebSocket Rooms & Auth

- On connection, join agent to room `agent:{agentId}`
- Admin users join `admin:monitor` room
- Disconnect handling — mark agent as offline if needed

---

## Phase 8: Auto-Message Muter

### Task 8.1 — Muter Service

- Create `src/services/MuterService.ts`
- Detect when agent sends a manual message (via internal API or webhook)
- Set `leads.is_bot_muted = true` for that lead ID
- Prevent all automated messages from firing on muted leads

### Task 8.2 — Muter Middleware

- Create middleware that checks `is_bot_muted` before any automated message send
- Check performed by `WelcomeService` and any future bot services
- Log mute/unmute events in `lead_messages` table

### Task 8.3 — Manual Unmute (Admin)

- API endpoint to manually unmute a lead: `PATCH /api/v1/leads/:id/unmute`
- Audit log entry for unmute action
- Only accessible to supervisors/admins

---

## Phase 9: API Routes & Controllers

### Task 9.1 — Lead CRUD Routes

- `GET /api/v1/leads` — list leads (paginated, filterable by stage, agent, source)
- `GET /api/v1/leads/:id` — single lead with messages and SLA info
- `PATCH /api/v1/leads/:id` — update lead (stage, notes, agent reassignment)
- `GET /api/v1/leads/:id/messages` — message thread for a lead

### Task 9.2 — Agent Routes

- `GET /api/v1/agents` — list agents with stats
- `POST /api/v1/agents` — create new agent
- `PATCH /api/v1/agents/:id` — update agent (deactivate, change capacity)
- `GET /api/v1/agents/:id/leads` — active leads for an agent

### Task 9.3 — SLA & Dashboard Routes

- `GET /api/v1/sla/breaches` — list SLA breaches
- `GET /api/v1/sla/stats` — aggregate SLA stats (avg response time, breach rate)
- `GET /api/v1/dashboard/summary` — real-time dashboard data

### Task 9.4 — Webhook Management Routes

- `GET /api/v1/webhooks/meta` — verification (already done)
- `POST /api/v1/webhooks/meta` — event ingestion (already done)
- `GET /api/v1/webhooks/status` — health check for webhook processing

---

## Phase 10: Testing & Quality Assurance

### Task 10.1 — Unit Tests

- Test `PhoneStandardizer` with all edge cases
- Test `IdempotencyService` with Redis mock
- Test `RoundRobinDispatcher` with various agent states
- Test `SlaService` deadline calculations

### Task 10.2 — Integration Tests

- Test full Messenger message flow: webhook → queue → idempotency → lead creation → assignment → welcome message
- Test Lead Ads flow: webhook → queue → Graph API fetch → normalization → creation → assignment
- Test SLA monitoring and breach detection
- Test mute/unmute lifecycle

### Task 10.3 — API Contract Tests

- Use supertest for all HTTP endpoints
- Test validation, error responses, authorization
- Test pagination and filtering

---

## Phase 11: Deployment & DevOps

### Task 11.1 — Docker Setup

- Create `Dockerfile` (multi-stage: build → production)
- Create `docker-compose.yml` with:
  - `app` service
  - `postgres` service
  - `redis` service
- Create `.dockerignore`

### Task 11.2 — CI/CD Pipeline

- GitHub Actions workflow:
  - `lint` → `typecheck` → `test` → `build`
  - On push to `main` / PR

### Task 11.3 — Production Hardening

- Rate limiting on webhook endpoints
- PM2 or equivalent process manager config
- Health check endpoint: `GET /api/v1/health`
- Graceful shutdown handling (SIGTERM)

---

## Milestone Summary

| Milestone               | Tasks     | Description                                              |
| ----------------------- | --------- | -------------------------------------------------------- |
| M0: Foundation          | 0.1–0.5   | Project setup, DB, Redis, config, error handling         |
| M1: Webhook Ingestion   | 1.1–1.4   | Facebook webhook verification & event ingestion          |
| M2: Lead Pipeline       | 2.1–2.5   | Queue processing, idempotency, lead creation, data fetch |
| M3: Phone Normalization | 3.1–3.2   | E.164 phone standardizer                                 |
| M4: Agent Assignment    | 4.1–4.3   | Round-robin dispatcher                                   |
| M5: SLA Engine          | 5.1–5.3   | SLA logging, monitoring, first-response tracking         |
| M6: Welcome Messages    | 6.1–6.3   | Facebook Graph API auto-replies                          |
| M7: WebSocket Gateway   | 7.1–7.3   | Socket.IO real-time agent notifications                  |
| M8: Muter System        | 8.1–8.3   | Auto-mute on manual agent reply                          |
| M9: REST API            | 9.1–9.4   | Lead, agent, SLA, dashboard routes                       |
| M10: Testing            | 10.1–10.3 | Unit, integration, API contract tests                    |
| M11: Deployment         | 11.1–11.3 | Docker, CI/CD, production hardening                      |

---

## Data Flow Diagrams (Text)

**Scenario A — Messenger Message:**

```
Facebook ──► POST /api/v1/webhooks/meta ──► Redis Queue
                                                │
                                          IdempotencyService (check mid)
                                                │
                                          LeadService.lookup(psid)
                                                │
                                     [not found] LeadService.createLead()
                                                │
                                          RoundRobinDispatcher.assign()
                                                │
                                          SlaService.logAssignment()
                                                │
                                          MetaMessengerClient.sendWelcome()
                                                │
                                          Socket.IO emit → Agent Dashboard
```

**Scenario B — Lead Ads:**

```
Facebook ──► POST /api/v1/webhooks/meta ──► Redis Queue
                                                │
                                          IdempotencyService (check leadgen_id)
                                                │
                                          MetaLeadAdsService.fetchSecureData()
                                                │
                                          PhoneStandardizer.normalize()
                                                │
                                          LeadService.lookup(phone)
                                                │
                                     [not found] LeadService.createLead()
                                                │
                                          RoundRobinDispatcher.assign()
                                                │
                                          SlaService.logAssignment()
                                                │
                                          Socket.IO emit → Agent Dashboard
```
