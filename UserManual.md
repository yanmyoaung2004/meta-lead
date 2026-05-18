# STI Admissions CRM & SLA Routing Engine — Technical User Manual

**Version:** 1.0.0  
**Runtime:** Node.js 24 + TypeScript (strict mode)  
**Database:** PostgreSQL 16 via Prisma ORM  
**Cache/Queue:** Redis 7 via ioredis  
**Real-Time:** Socket.IO  
**Target Platform:** Meta (Facebook) Messenger & Lead Ads

---

## Table of Contents

1. [Architectural Overview & Working Process](#1-architectural-overview--working-process)
   - 1.1 System-Level Sequence Diagram
   - 1.2 Edge Ingestion Layer
   - 1.3 Redis Idempotency Guard
   - 1.4 Phone Number Normalizer
   - 1.5 Round-Robin Allocation Engine
   - 1.6 SLA Watchdog Worker
2. [Operational User Manual](#2-operational-user-manual)
   - 2.1 Admissions Officer Dashboard
   - 2.2 Supervisor Dashboard
3. [Core Software Engineering Specifications (TypeScript)](#3-core-software-engineering-specifications-typescript)
   - 3.1 Type Definitions & Interfaces
   - 3.2 Lead State Machine
   - 3.3 Phone Standardizer Regex Engine
4. [REST & Webhook API Specification](#4-rest--webhook-api-specification)
   - 4.1 Meta Messenger Hook (`POST /api/v1/webhooks/meta`)
   - 4.2 Meta Lead Ads Hook (`POST /api/v1/webhooks/meta-leadgen`)
   - 4.3 Webhook Verification (`GET /api/v1/webhooks/meta`)
   - 4.4 Lead CRUD (`GET|PATCH /api/v1/leads`)
   - 4.5 State Transition (`PATCH /api/v1/leads/:id/stage`)
   - 4.6 Agent Management (`GET|POST|PATCH /api/v1/agents`)
   - 4.7 SLA & Dashboard (`GET /api/v1/sla/*`, `GET /api/v1/dashboard/summary`)
   - 4.8 Health Check (`GET /api/v1/health`)

---

## 1. Architectural Overview & Working Process

### 1.1 System-Level Sequence Diagram

The following Mermaid.js sequence diagram captures the end-to-end data flow for both ingestion channels (Messenger conversational leads and Lead Ads structured forms) through the five primary layers:

- **Edge Ingestion Layer** — Accepts incoming webhooks, validates signatures, acknowledges within 500 ms, and enqueues raw payloads into Redis.
- **Idempotency Guard** — Deduplicates events using Redis SET NX with a 24-hour TTL window.
- **Routing Layer** — Executes round-robin allocation against active agents.
- **Automation Layer** — Sends welcome messages (conditional on mute status), triggers SLA countdowns, and dispatches real-time WebSocket notifications.
- **State Engine** — Manages lead stage transitions through a deterministic finite-state machine.

```mermaid
sequenceDiagram
    participant FB as Facebook Platform
    participant API as Express API (Edge)
    participant RedisQ as Redis Queue
    participant Worker as Background Worker
    participant IDEM as Idempotency Guard
    participant DB as PostgreSQL (Prisma)
    participant RR as Round-Robin Engine
    participant SLA as SLA Service
    participant AUTO as Automation Layer
    participant WS as WebSocket Gateway
    participant DASH as Agent Dashboard

    Note over FB,DASH: ── SCENARIO A: Messenger Message ──

    FB->>API: POST /api/v1/webhooks/meta (messaging payload)
    API->>API: Verify X-Hub-Signature-256 (HMAC-SHA256)
    API-->>FB: 200 OK (< 500ms)
    API->>RedisQ: LPUSH raw messaging event

    Worker->>RedisQ: BRPOP webhook:queue
    Worker->>IDEM: isNewEvent(mid)
    IDEM-->>Worker: true (SET NX succeeded)
    Worker->>DB: findByExternalId(sender PSID)
    alt Lead does not exist (new prospect)
        Worker->>DB: createLead(source: "meta", externalLeadId: PSID)
        Worker->>RR: assignLead(newLeadId)
        RR->>DB: getActiveAgents() [isActive = true]
        RR->>RedisQ: INCR roundrobin:pointer
        RR->>DB: assignAgent(leadId, agentId)
        RR->>DB: incrementAssignedCount(agentId)
        RR-->>Worker: agentId
        Worker->>SLA: logAssignment(leadId)
        SLA->>DB: INSERT lead_sla_log (deadline = NOW + 15 min)
        Worker->>AUTO: shouldSuppressAutomation(leadId) [isBotMuted?]
        AUTO->>DB: SELECT isBotMuted
        alt Bot is not muted
            Worker->>FB: POST Graph API /me/messages (welcome template)
        end
        Worker->>WS: emit("lead:assigned") to agent:{agentId}
        WS->>DASH: Real-time notification popup
    end
    Worker->>DB: INSERT lead_message (direction: "inbound")

    Note over FB,DASH: ── SCENARIO B: Lead Ads (Structured Form) ──

    FB->>API: POST /api/v1/webhooks/meta (leadgen event)
    API-->>FB: 200 OK (< 500ms)
    API->>RedisQ: LPUSH leadgen event

    Worker->>RedisQ: BRPOP webhook:queue
    Worker->>IDEM: isNewEvent(leadgen_id)
    IDEM-->>Worker: true
    Worker->>FB: GET Graph API /{leadgen_id}?access_token=...
    FB-->>Worker: Encrypted form data (field_data[])
    Worker->>Worker: parseFieldData() → { fullName, phoneNumber, email }
    Worker->>Worker: PhoneStandardizer.normalize(phoneNumber)
    Worker->>DB: findByPhone(normalized)
    alt No duplicate found
        Worker->>DB: createLead(source: "meta", name, phone, email)
        Worker->>RR: assignLead(leadId)
        RR->>DB: getActiveAgents()
        RR->>RedisQ: INCR roundrobin:pointer
        RR->>DB: assignAgent(leadId, agentId)
        RR-->>Worker: agentId
        Worker->>SLA: logAssignment(leadId)
        Worker->>WS: emit("lead:assigned") to agent:{agentId}
        WS->>DASH: "URGENT: New high-intent lead assigned"
    end
```

### 1.2 Edge Ingestion Layer

**Purpose:** Accept inbound webhook payloads from the Meta platform, perform cryptographic signature verification, acknowledge Facebook within 500 milliseconds, and offload all heavy processing to a background queue.

**Operational Mechanics:**

```
HTTP Request arrives
       │
       ▼
┌──────────────────────────────────────────┐
│  1. Raw Body Capture                     │
│  express.json({ verify: (req, buf) => {  │
│    req.rawBody = buf.toString()          │
│  }})                                     │
└──────────────────────────────────────────┘
       │
       ▼
┌──────────────────────────────────────────┐
│  2. Signature Verification               │
│  X-Hub-Signature-256 = HMAC-SHA256(      │
│    meta.appSecret, rawBody               │
│  )                                       │
│  Reject with 401 if mismatch             │
│  Uses crypto.timingSafeEqual()           │
└──────────────────────────────────────────┘
       │
       ▼
┌──────────────────────────────────────────┐
│  3. Instant Acknowledgment               │
│  Return 200 OK { success: true,          │
│    data: { received: true } }            │
│  ★ Guaranteed < 500ms wall-clock time    │
└──────────────────────────────────────────┘
       │
       ▼
┌──────────────────────────────────────────┐
│  4. Asynchronous Enqueue                 │
│  Extract entry[0].messaging[] or         │
│  entry[0].changes[]                      │
│  LPUSH to Redis list "webhook:queue"     │
│  Structured as:                          │
│  { type, payload, receivedAt }           │
└──────────────────────────────────────────┘
```

**Design Rationale:** By separating acknowledgment from processing via a Redis-backed FIFO queue, the system never blocks the webhook HTTP thread on database writes, Graph API calls, or agent assignment logic. This prevents Facebook webhook timeout retries and maintains a 200 OK response within the platform-mandated sub-500 ms window.

### 1.3 Redis Idempotency Guard

**Purpose:** Ensure every unique platform event (`mid` for messages, `leadgen_id` for lead ads) is processed exactly once, even under network retries, duplicate webhook deliveries, or worker crashes.

**Technical Implementation:**

```
Event arrives → extract unique ID
       │
       ▼
┌─────────────────────────────────────────────┐
│  Key:   idempotency:{eventId}               │
│  Value: "1"                                 │
│  TTL:   86400 seconds (24-hour sliding)     │
│  Command: SET key 1 EX 86400 NX             │
│                                              │
│  ┌──────────────┐    ┌──────────────────┐   │
│  │ SET NX = OK  │    │ SET NX = nil     │   │
│  │ (first seen) │    │ (already exists) │   │
│  └──────┬───────┘    └────────┬─────────┘   │
│         ▼                    ▼              │
│    Process event       Skip (duplicate)     │
│    ┌──────┐           Log "Duplicate        │
│    │continue│         event detected"       │
│    └──────┘           Return early          │
└─────────────────────────────────────────────┘
```

**Edge Cases Handled:**

- **Redis unavailable:** Idempotency check logs an error and returns `true` (allow through) to prevent false deduplication during outages.
- **TTL expiry:** After 24 hours, the key auto-evicts. A duplicate arriving outside the window is treated as new. This is safe because leads created beyond 24 hours ago would already be in a progressed stage.
- **Concurrent duplicate:** Redis `SET NX` is atomic. Two workers processing the same event simultaneously: one wins (OK), the other gets `nil`.

### 1.4 Phone Number Normalizer

**Purpose:** Convert raw phone number strings from any format (spaces, leading zero, missing country code) into strict E.164 international format for deduplication and dialing.

**Regex Mechanics (Step-by-Step):**

```
Raw input: "09 799 123456"
              │
              ▼
Step 1: Strip non-digit except leading '+'
        /[^\d+]/g
        → "09799123456"
              │
              ▼
Step 2: Classify prefix
        ┌───────────────────────────────────────┐
        │ startsWith('+')   → already E.164     │
        │ startsWith('00')  → international     │
        │ startsWith('09')  → Myanmar mobile     │
        │ startsWith('9')   → Myanmar mobile     │
        │ otherwise         → assume local       │
        └───────────────────────────────────────┘
              │
              ▼
Step 3 (Myanmar path):
        Input: "09799123456"
        Drop leading "0" → "9799123456"
        Prepend "+95" (Myanmar country code)
        → "+959799123456"
              │
              ▼
Step 4: Validate length
        E.164 must be 7-15 digits after '+'
        "+959799123456" = 12 digits ✓
              │
              ▼
Output: { normalized: "+959799123456",
         countryCode: "MM",
         valid: true }
```

**Transformation Table:**

| Raw Input        | Cleaned          | Classification     | E.164 Output     |
| ---------------- | ---------------- | ------------------ | ---------------- |
| `09 799 123456`  | `09799123456`    | Myanmar (09)       | `+959799123456`  |
| `09799123456`    | `09799123456`    | Myanmar (09)       | `+959799123456`  |
| `+959799123456`  | `+959799123456`  | Already E.164      | `+959799123456`  |
| `00959799123456` | `00959799123456` | International (00) | `+959799123456`  |
| `9799123456`     | `9799123456`     | Myanmar (9)        | `+959799123456`  |
| `+6581234567`    | `+6581234567`    | Singapore E.164    | `+6581234567`    |
| `(empty)`        | `""`             | —                  | `null` (invalid) |

### 1.5 Round-Robin Allocation Engine

**Purpose:** Distribute incoming leads deterministically and evenly across all active admissions agents, respecting workload counts and availability.

**Algorithm:**

```
┌─────────────────────────────────────────────────────────────┐
│ 1. Query all agents WHERE isActive = true                   │
│    ORDER BY assignedLeadsCount ASC (lightest load first)    │
│                                                             │
│ 2. If no agents return: log warning, return null (unassigned)│
│                                                             │
│ 3. Atomic pointer increment:                                │
│    pointer = Redis.INCR("roundrobin:pointer")               │
│    index = (pointer - 1) % activeAgents.length              │
│                                                             │
│ 4. Select agent: activeAgents[index]                        │
│                                                             │
│ 5. Persist assignment:                                      │
│    UPDATE leads SET assignedAgentId = agent.id              │
│    UPDATE agents SET assignedLeadsCount += 1                │
│                                                             │
│ 6. Return agent.id                                          │
└─────────────────────────────────────────────────────────────┘
```

**Key Properties:**

- **Atomic pointer:** Redis `INCR` is atomic across all worker instances. Multiple concurrent workers each get a unique, monotonically increasing pointer value, guaranteeing no two workers select the same agent simultaneously for different leads.
- **Modulo distribution:** `pointer % N` yields a cyclic distribution. With N=5 agents, lead assignments cycle 0→1→2→3→4→0→1→...
- **Availability filtering:** Agents with `isActive = false` are excluded entirely. Deactivating an agent mid-cycle causes the modulo to skip them automatically on the next query.
- **Manual override:** Administrators can call `reassignLead(leadId, agentId)` to move a lead off-cycle. The old agent's `assignedLeadsCount` is decremented; the new agent's count is incremented.

**Concurrency Safety:**

Two workers calling `assignLead` simultaneously:

```
Worker A: INCR → 101 → index = 101 % 5 = 1 → Agent[1]
Worker B: INCR → 102 → index = 102 % 5 = 2 → Agent[2]
```

Both writes to `assignedAgentId` and `assignedLeadsCount` are separate rows — no write conflict.

### 1.6 SLA Watchdog Worker

**Purpose:** Continuously monitor all pending SLA deadlines and escalate breached commitments via logging and real-time alerts.

**Architecture:**

```
┌──────────────────────────────────────────┐
│  SlaMonitor.start(intervalMs = 30,000)   │
│  Called once at server startup           │
└──────────────────────────────────────────┘
       │
       ▼
┌──────────────────────────────────────────────┐
│  Every 30 seconds: checkBreaches()           │
│                                               │
│  Query:                                       │
│  SELECT * FROM lead_sla_logs                 │
│  WHERE status = 'pending'                    │
│    AND sla_deadline < NOW()                  │
│                                               │
│  For each breached row:                      │
│  1. UPDATE status = 'breached'               │
│  2. Log warning with:                        │
│     - slaLogId, leadId, agentId              │
│     - assignedAt, slaDeadline                │
│     - responseWindowMs                       │
│  3. Emit "sla:breached" to admin room        │
│     via WebSocket                            │
└──────────────────────────────────────────────┘
```

**SLA Lifecycle:**

```
Lead assigned ──► SLA log created
                    │
                    ├── assignedAt = NOW
                    ├── slaDeadline = NOW + 15 min
                    └── status = "pending"
                         │
                         ├── Agent responds within 15 min
                         │   └── status → "responded"
                         │       firstResponseAt = NOW
                         │       responseTimeSeconds = delta
                         │
                         └── 15 min elapses (no response)
                             └── status → "breached"
                                 SLA monitor detects overdue
                                 Alerts admin dashboard
```

**Delta Calculation (First Response):**

```
responseTimeSeconds = floor(
  firstResponseAt.getTime() - assignedAt.getTime()
) / 1000
```

This value is persisted in the `lead_sla_logs.responseTimeSeconds` column and aggregated for statistics:

```
avgResponseTimeSeconds = AVG(responseTimeSeconds)
   WHERE responseTimeSeconds IS NOT NULL

breachRate = (breachedCount / totalCount) * 100
```

---

## 2. Operational User Manual

### 2.1 Admissions Officer Dashboard

#### 2.1.1 Accessing High-Priority SLA Queues

1. **Log in** to the agent dashboard at `https://{your-domain}/dashboard`.
2. The landing page displays a **priority-sorted queue** of all leads assigned to you, ordered by `slaDeadline` ascending (most urgent first).
3. Leads are color-coded:
   - **Green:** More than 10 minutes remaining in the SLA window.
   - **Yellow:** Between 5 and 10 minutes remaining.
   - **Red:** Less than 5 minutes remaining.
   - **Black/Flashing:** SLA breached (overdue).
4. Click any lead card to expand the **Conversation Thread** panel, which displays the full message history (both inbound from the prospect and outbound from the system or agents).

#### 2.1.2 Executing Manual Outreach (Stopping the SLA Clock)

1. From the Conversation Thread panel, type your response in the text input at the bottom of the thread.
2. Click **Send** or press `Enter`.
3. The system automatically:
   - Records the outbound message in `lead_messages` with `direction = "outbound"`.
   - Calls `MuterService.onAgentMessageSent(leadId)`:
     - Sets `leads.isBotMuted = true` for this lead.
     - Calls `SlaService.markFirstResponse(leadId)`:
       - Sets `firstResponseAt = NOW()` on the pending SLA log.
       - Computes `responseTimeSeconds = NOW - assignedAt`.
       - Updates SLA status from `"pending"` to `"responded"`.
   - The SLA countdown clock **stops** and the lead moves from "Active SLA" to "Responded" metrics.
4. A green checkmark icon appears next to the SLA status indicator confirming first response was logged.

#### 2.1.3 Automated Bot Muting

**Behavior:**

- Before your first manual message, the system may send automated welcome templates (for Messenger-sourced leads).
- The second you send your first manual message, the system permanently sets `isBotMuted = true` for that lead.
- All future automation (welcome messages, follow-up bots, keyword auto-responders) is suppressed on this thread.
- The mute flag is visible as a toggle in the lead detail panel: **Bot Status: Muted (Manual)** .

#### 2.1.4 Handling Disqualified Leads (Logging Reason Codes)

1. From the expanded lead panel, click the **Stage** dropdown (currently showing `Contacted` or `Qualified`).
2. Select **Lost** from the dropdown.
3. A **Reason Code** modal appears with mandatory selection:

```
┌─────────────────────────────────────────────┐
│  Mark Lead #1042 as Lost                     │
│                                             │
│  Reason Code (required):                    │
│  ○ Not Interested                           │
│  ○ Wrong Contact                            │
│  ○ Duplicate                                │
│  ○ Not Qualified (Academic)                 │
│  ○ Enrolled Elsewhere                       │
│  ○ Financial Constraints                    │
│  ○ Unreachable (No Response)                │
│  ○ Spam / Bot                               │
│                                             │
│  Notes (optional):                          │
│  [________________________________]         │
│                                             │
│  [Cancel]  [Confirm Lost Status]            │
└─────────────────────────────────────────────┘
```

4. Selecting a reason code and confirming sends:

   ```http
   PATCH /api/v1/leads/1042/stage
   Content-Type: application/json

   {
     "stage": "lost",
     "reasonCode": "Not Interested",
     "notes": "Prospect stated they have already enrolled at another institution."
   }
   ```

5. The lead is removed from your active queue and moved to the **Disqualified** archive. Reason code and notes are audit-logged.

### 2.2 Supervisor Dashboard

#### 2.2.1 Overriding Agent Status Parameters

1. Navigate to **Admin > Agent Management**.
2. The table displays current agents with columns: Name, Email, Status (Active/Idle/Offline), Assigned Leads, Last Login.
3. Click the **Edit** icon on any agent row.
4. In the modal, toggle the **Active** switch to `Off` to immediately remove the agent from the round-robin pool.

```
┌─────────────────────────────────────────────┐
│  Edit Agent: Thant Zin                      │
│                                             │
│  Name:    [Thant Zin              ]         │
│  Email:   [thant@sti.edu          ]         │
│  Phone:   [+959123456789          ]         │
│  Active:  [● YES / ○ NO]                    │
│                                             │
│  Current Load: 12 assigned leads            │
│                                             │
│  [Cancel]  [Save Changes]                   │
└─────────────────────────────────────────────┘
```

5. Saving with `Active = NO` triggers:

   ```http
   PATCH /api/v1/agents/5
   Content-Type: application/json

   { "isActive": false }
   ```

6. The agent is immediately excluded from future round-robin queries. Their existing leads remain assigned (they can still work them), but no new leads are routed to them.

#### 2.2.2 Force Offline Idling Staff

To forcibly idle an agent who is online but not responding to SLA deadlines:

1. Navigate to **Admin > Live Monitor**.
2. Find the agent with breached SLAs.
3. Click **Force Idle**.
4. Confirmation dialog: _"This will mark Agent {name} as inactive. {N} leads will need reassignment. Continue?"_
5. On confirm, the system:
   - Sets `isActive = false` on the agent.
   - Opens a reassignment prompt.

#### 2.2.3 Auditing Historical State Transition Ledgers

1. Navigate to **Admin > Audit Log**.
2. The ledger displays every state transition with:

```
┌────────┬──────────┬────────────┬──────────────────┬─────────────┐
│ Time   │ Lead ID  │ From Stage │ To Stage         │ Performed By│
├────────┼──────────┼────────────┼──────────────────┼─────────────┤
│ 13:45  │ 1042     │ contacted  │ qualified        │ Agent Thant │
│ 13:22  │ 1041     │ lead       │ contacted        │ System (auto│
│        │          │            │                  │ -welcome)   │
│ 13:22  │ 1040     │ lead       │ lost             │ Supervisor  │
│        │          │            │ (Not Interested)  │ (Admin)     │
│ 13:22  │ 1039     │ qualified  │ converted        │ Agent Su Su │
└────────┴──────────┴────────────┴──────────────────┴─────────────┘
```

Click any row to expand full `lead_sla_logs` and `lead_messages` history for that lead.

#### 2.2.4 Executing Priority Lead Reassignments

1. Navigate to the lead detail page.
2. Click **Reassign** in the top-right action bar.
3. The agent selector shows all active agents with their current load:

```
┌─────────────────────────────────────────────┐
│  Reassign Lead #1042                         │
│  Current Agent: Su Su (12 leads)            │
│                                             │
│  Select new agent:                          │
│  ○ Thant Zin     (8 leads)  ⬅ Recommended   │
│  ○ Kyaw Kyaw     (10 leads)                 │
│  ○ Hla Hla       (11 leads)                 │
│  ○ Admin Pool    (unassigned)               │
│                                             │
│  Reason for reassignment (required):        │
│  [Agent overloaded                  ]       │
│                                             │
│  [Cancel]  [Confirm Reassignment]           │
└─────────────────────────────────────────────┘
```

4. On confirm, the system calls:

   ```http
   POST /api/v1/leads/1042/reassign
   Content-Type: application/json

   {
     "agentId": 3,
     "reason": "Agent overloaded — load balancing"
   }
   ```

5. The backend executes `RoundRobinDispatcher.reassignLead()`:
   - Decrements old agent's `assignedLeadsCount`.
   - Increments new agent's `assignedLeadsCount`.
   - Updates `leads.assignedAgentId`.
   - Emits WebSocket `lead:assigned` to the new agent.
   - Resets the SLA timer for this lead (a new `lead_sla_log` row is created with a fresh 15-minute deadline).

---

## 3. Core Software Engineering Specifications (TypeScript)

### 3.1 Type Definitions & Interfaces

```typescript
// ──────────────────────────────────────────────
// Domain Enums
// ──────────────────────────────────────────────

/** Source platform of the lead entry. */
enum LeadSource {
  meta = "meta", // Facebook Messenger or Lead Ads
  manual = "manual", // Manually entered by an agent
  website = "website", // Website contact form (future)
}

/** Current stage of the lead in the funnel. */
enum FunnelStage {
  lead = "lead", // Raw inbound, not yet contacted
  contacted = "contacted", // First outreach performed
  qualified = "qualified", // Met qualification criteria
  converted = "converted", // Enrolled / signed
  lost = "lost", // Disqualified or not pursued
}

/** SLA compliance status. */
enum SlaStatus {
  pending = "pending", // Countdown active, deadline not reached
  responded = "responded", // Agent responded before deadline
  breached = "breached", // Deadline elapsed with no response
}

/** Direction of a message in the lead thread. */
type MessageDirection = "inbound" | "outbound";

/** Content type of a message. */
type MessageContentType = "text" | "template";

/** Discrete event type for the queue worker. */
type WebhookEventType = "messaging" | "leadgen";

/** Numeric code for lead disqualification reasons. */
type DisqualificationReasonCode =
  | "Not Interested"
  | "Wrong Contact"
  | "Duplicate"
  | "Not Qualified (Academic)"
  | "Enrolled Elsewhere"
  | "Financial Constraints"
  | "Unreachable (No Response)"
  | "Spam / Bot";

// ──────────────────────────────────────────────
// Core Data Records (mirrors Prisma schema)
// ──────────────────────────────────────────────

/** An admissions agent who receives and processes leads. */
interface AgentRecord {
  id: number;
  name: string;
  email: string;
  phone: string | null;
  avatarUrl: string | null;
  isActive: boolean;
  assignedLeadsCount: number;
  createdAt: Date;
  updatedAt: Date;
}

/** A prospect or lead in the admissions funnel. */
interface LeadRecord {
  id: number;
  source: LeadSource;
  currentStage: FunnelStage;
  externalLeadId: string | null; // Facebook PSID for Messenger leads
  name: string | null;
  phone: string | null; // Stored in E.164 format
  email: string | null;
  isBotMuted: boolean; // true after agent's first manual message
  assignedAgentId: number | null;
  createdAt: Date;
  updatedAt: Date;

  // Relations (populated on detail queries)
  assignedAgent?: AgentRecord | null;
  slaLogs?: SlaLogRecord[];
  messages?: LeadMessageRecord[];
}

/** SLA tracking entry for a single assignment cycle. */
interface SlaLogRecord {
  id: number;
  leadId: number;
  assignedAt: Date; // When the lead was assigned
  slaDeadline: Date; // assignedAt + SLA_RESPONSE_MINUTES
  firstResponseAt: Date | null; // Set when agent sends first message
  responseTimeSeconds: number | null; // Delta between assignedAt and firstResponseAt
  status: SlaStatus;

  lead?: LeadRecord | null;
}

/** A single message in a lead's conversation thread. */
interface LeadMessageRecord {
  id: number;
  leadId: number;
  messageId: string | null; // Facebook mid for inbound messages
  direction: MessageDirection;
  contentType: MessageContentType;
  content: string;
  sentAt: Date;

  lead?: LeadRecord | null;
}

// ──────────────────────────────────────────────
// API Payload Types
// ──────────────────────────────────────────────

/** Result of the phone number normalization service. */
interface NormalizedPhone {
  original: string; // Raw input as received
  normalized: string | null; // E.164 output, or null if invalid
  countryCode: string | null; // ISO alpha-2 code (e.g., "MM", "SG")
  valid: boolean;
}

/** Event envelope for the Redis queue worker. */
interface QueueEvent {
  type: WebhookEventType;
  payload: Record<string, unknown>;
  receivedAt: string; // ISO 8601
}

/** Standardized API success response wrapper. */
interface ApiSuccessResponse<T> {
  success: true;
  data: T;
  meta?: {
    page?: number;
    limit?: number;
    total?: number;
    totalPages?: number;
  };
}

/** Standardized API error response wrapper. */
interface ApiErrorResponse {
  success: false;
  error: {
    code: string; // Machine-readable error code (e.g., "NOT_FOUND")
    message: string; // Human-readable description
    details?: unknown; // Optional validation error details
  };
}
```

### 3.2 Lead State Machine

The state machine enforces deterministic transitions through the five-stage funnel. Invalid transitions (e.g., jumping from "lead" to "converted" directly) are rejected with a 422 Unprocessable Entity response.

```typescript
// ──────────────────────────────────────────────
// State Machine Specification
// ──────────────────────────────────────────────

/**
 * Canonical map of permitted transitions.
 * Key: current stage
 * Value: set of allowed target stages
 */
const ALLOWED_TRANSITIONS: Record<FunnelStage, Set<FunnelStage>> = {
  [FunnelStage.lead]: new Set([FunnelStage.contacted, FunnelStage.lost]),
  [FunnelStage.contacted]: new Set([FunnelStage.qualified, FunnelStage.lost]),
  [FunnelStage.qualified]: new Set([FunnelStage.converted, FunnelStage.lost]),
  [FunnelStage.converted]: new Set(), // Terminal state — no transitions out
  [FunnelStage.lost]: new Set(), // Terminal state — no transitions out
};

// ──────────────────────────────────────────────
// Validation Engine
// ──────────────────────────────────────────────

/**
 * Determines whether a stage transition is permitted.
 *
 * @param current - The lead's current stage.
 * @param target  - The requested target stage.
 * @returns       - true if the transition is valid; false otherwise.
 */
function isValidTransition(current: FunnelStage, target: FunnelStage): boolean {
  if (current === target) {
    // No-op: staying at the same stage is always valid
    return true;
  }

  const allowed = ALLOWED_TRANSITIONS[current];
  if (!allowed) {
    return false; // Unknown current stage
  }

  return allowed.has(target);
}

/**
 * Returns a human-readable error message describing why a transition
 * was rejected, used for the 422 response body.
 */
function getTransitionErrorMessage(
  current: FunnelStage,
  target: FunnelStage,
): string {
  if (current === target) {
    return ""; // Always allowed
  }

  if (current === FunnelStage.converted || current === FunnelStage.lost) {
    return `Lead is in terminal stage "${current}". No further transitions are permitted.`;
  }

  const allowed = ALLOWED_TRANSITIONS[current];
  const allowedList = Array.from(allowed ?? [])
    .map((s) => `"${s}"`)
    .join(", ");

  return `Cannot transition from "${current}" to "${target}". Allowed targets: [${allowedList}].`;
}

// ──────────────────────────────────────────────
// Transition Executor
// ──────────────────────────────────────────────

/**
 * Executes a validated state transition for a lead.
 * Throws if the transition is invalid.
 */
async function transitionLeadStage(
  leadId: number,
  targetStage: FunnelStage,
  reasonCode?: DisqualificationReasonCode,
  notes?: string,
): Promise<LeadRecord> {
  const { prisma } = await import("../config/database");

  // Fetch current lead state
  const lead = await prisma.lead.findUnique({ where: { id: leadId } });
  if (!lead) {
    throw new ApiError(404, `Lead ${leadId} not found`, "NOT_FOUND");
  }

  const current = lead.currentStage as FunnelStage;

  // Validate transition
  if (!isValidTransition(current, targetStage)) {
    throw new ApiError(
      422,
      getTransitionErrorMessage(current, targetStage),
      "INVALID_STATE_TRANSITION",
      {
        leadId,
        currentStage: current,
        requestedStage: targetStage,
        allowedTargets: Array.from(ALLOWED_TRANSITIONS[current] ?? []),
      },
    );
  }

  // Execute transition
  const updated = await prisma.lead.update({
    where: { id: leadId },
    data: {
      currentStage: targetStage,
    },
  });

  // If transitioning to "lost", store reason code (in production this
  // would persist to an audit_events or lead_dispositions table)
  if (targetStage === FunnelStage.lost && reasonCode) {
    await prisma.leadMessage.create({
      data: {
        leadId,
        direction: "outbound",
        contentType: "text",
        content: `[SYSTEM] Lead disqualified. Reason: ${reasonCode}. Notes: ${notes ?? "(none)"}`,
        sentAt: new Date(),
      },
    });
  }

  return updated;
}
```

**State Transition Diagram:**

```
                    ┌─────────┐
                    │  lead   │
                    └────┬────┘
                   ┌─────┴──────┐
                   ▼            ▼
              ┌──────────┐  ┌──────┐
              │contacted │  │ lost │ (terminal)
              └─────┬────┘  └──────┘
                    │
                    ▼
              ┌──────────┐
              │qualified │
              └─────┬────┘
                   ┌┴──────┐
                   ▼       ▼
            ┌─────────┐  ┌──────┐
            │converted│  │ lost │ (terminal)
            │terminal │  └──────┘
            └─────────┘
```

### 3.3 Phone Standardizer Regex Engine

Full production implementation with Myanmar (MM) specialization:

```typescript
// ──────────────────────────────────────────────
// PhoneStandardizer.ts — Complete Implementation
// ──────────────────────────────────────────────

interface NormalizedPhone {
  original: string;
  normalized: string | null;
  countryCode: string | null;
  valid: boolean;
}

class PhoneStandardizer {
  private static readonly E164_MIN_LENGTH = 7;
  private static readonly E164_MAX_LENGTH = 15;

  private static readonly KNOWN_COUNTRY_CODES: Record<string, string> = {
    "95": "MM", // Myanmar
    "1": "US", // United States
    "44": "GB", // United Kingdom
    "65": "SG", // Singapore
    "66": "TH", // Thailand
    "81": "JP", // Japan
    "82": "KR", // South Korea
    "86": "CN", // China
  };

  /**
   * Normalize a raw phone string to strict E.164 format.
   *
   * Processing pipeline:
   *   1. Strip all non-digit characters except leading '+'.
   *   2. Classify input by prefix.
   *   3. Apply country-specific transformation.
   *   4. Validate final length against E.164 spec (7–15 digits).
   *
   * @param input - Raw phone string from any source.
   * @returns NormalizedPhone with E.164 result and metadata.
   */
  static normalize(input: string | null | undefined): NormalizedPhone {
    const result: NormalizedPhone = {
      original: input ?? "",
      normalized: null,
      countryCode: null,
      valid: false,
    };

    // Guard: null / undefined / empty
    if (!input || input.trim().length === 0) {
      return result;
    }

    // Step 1: Strip all non-digit characters except leading '+'
    //   Regex: /[^\d+]/g
    //   Effect: "09 799-123456" → "09799123456"
    //           "+65 8123 4567" → "+6581234567"
    const cleaned = input.replace(/[^\d+]/g, "");

    if (cleaned.length === 0) {
      return result;
    }

    // Step 2: Classify prefix
    if (cleaned.startsWith("+")) {
      // Already has international prefix: "+959799123456"
      const digits = cleaned.slice(1);
      if (
        digits.length >= this.E164_MIN_LENGTH &&
        digits.length <= this.E164_MAX_LENGTH
      ) {
        result.normalized = cleaned;
        result.countryCode = this.extractCountryCode(cleaned);
        result.valid = true;
      }
      return result;
    }

    if (cleaned.startsWith("00")) {
      // International prefix "00": "00959799123456"
      const withoutPrefix = cleaned.slice(2);
      if (
        withoutPrefix.length >= this.E164_MIN_LENGTH &&
        withoutPrefix.length <= this.E164_MAX_LENGTH
      ) {
        result.normalized = "+" + withoutPrefix;
        result.countryCode = this.extractCountryCode(result.normalized);
        result.valid = true;
      }
      return result;
    }

    // Myanmar-specific handling
    if (cleaned.startsWith("09") || cleaned.startsWith("9")) {
      // Myanmar mobile: "09799123456" → drop leading "0" → "9799123456"
      const localNumber = cleaned.startsWith("09")
        ? cleaned.slice(1) // "09799123456" → "9799123456"
        : cleaned; // "9799123456"  → "9799123456"

      // Myanmar local numbers are 8–10 digits
      if (localNumber.length >= 8 && localNumber.length <= 10) {
        result.normalized = "+95" + localNumber; // "+95" + "9799123456" = "+959799123456"
        result.countryCode = "MM";
        result.valid = true;
      }
      return result;
    }

    // Fallback: assume Myanmar for any local-looking number
    if (cleaned.length >= 7 && cleaned.length <= 11) {
      const localNumber = cleaned.startsWith("0") ? cleaned.slice(1) : cleaned;
      result.normalized = "+95" + localNumber;
      result.countryCode = "MM";
      result.valid = true;
      return result;
    }

    // Could not classify — return as-is (invalid)
    return result;
  }

  /**
   * Identify ISO country code from an E.164 number.
   * Tries 2-digit codes first, then 1-digit codes.
   *
   * @param e164 - A valid E.164 string starting with '+'.
   * @returns ISO alpha-2 country code or null.
   */
  private static extractCountryCode(e164: string): string | null {
    if (!e164.startsWith("+")) return null;

    const twoDigit = e164.slice(1, 3); // "+959799123456" → "95"
    if (this.KNOWN_COUNTRY_CODES[twoDigit]) {
      return this.KNOWN_COUNTRY_CODES[twoDigit];
    }

    const oneDigit = e164.slice(1, 2); // "+16501234567" → "1"
    if (this.KNOWN_COUNTRY_CODES[oneDigit]) {
      return this.KNOWN_COUNTRY_CODES[oneDigit];
    }

    return null;
  }
}
```

---

## 4. REST & Webhook API Specification

### 4.1 Meta Messenger Hook

```
POST /api/v1/webhooks/meta
```

**Purpose:** Primary ingestion endpoint for Facebook Messenger platform events. Receives message payloads, verifies authenticity via HMAC-SHA256 signature, acknowledges instantly, and enqueues for background processing.

**Required Headers:**

| Header                | Value                                                          | Mandatory |
| --------------------- | -------------------------------------------------------------- | --------- |
| `Content-Type`        | `application/json`                                             | Yes       |
| `X-Hub-Signature-256` | `sha256=<HMAC-SHA256 hex digest of raw body using App Secret>` | Yes       |

**Signature Verification:**

```
expected = HMAC-SHA256(rawBody, META_APP_SECRET).toHex()
provided = X-Hub-Signature-256.replace("sha256=", "")
match    = timingSafeEqual(expected, provided)
```

**Request Body (Facebook Standard Messaging Webhook Payload):**

```json
{
  "object": "page",
  "entry": [
    {
      "id": "123456789012345",
      "time": 1715932800000,
      "messaging": [
        {
          "sender": {
            "id": "6789012345678901"
          },
          "recipient": {
            "id": "123456789012345"
          },
          "timestamp": 1715932800000,
          "message": {
            "mid": "m_abc123def456ghi789",
            "text": "Hi, I want to know about the upcoming diploma intake fees.",
            "seq": 42,
            "is_echo": false,
            "quick_reply": null
          }
        }
      ]
    }
  ]
}
```

**Response (200 OK — Acknowledgment):**

```json
{
  "success": true,
  "data": {
    "received": true
  }
}
```

**Response (401 Unauthorized — Signature Mismatch):**

```json
{
  "success": false,
  "error": {
    "code": "UNAUTHORIZED",
    "message": "Invalid webhook signature"
  }
}
```

**Response (403 Forbidden — Verification Failure):**

```json
{
  "success": false,
  "error": {
    "code": "VERIFICATION_FAILED",
    "message": "Webhook verification failed"
  }
}
```

**Enqueued Event (Internal Redis Queue Payload):**

```json
{
  "type": "messaging",
  "payload": {
    "sender": {
      "id": "6789012345678901"
    },
    "recipient": {
      "id": "123456789012345"
    },
    "timestamp": 1715932800000,
    "message": {
      "mid": "m_abc123def456ghi789",
      "text": "Hi, I want to know about the upcoming diploma intake fees.",
      "seq": 42,
      "is_echo": false
    }
  },
  "receivedAt": "2026-05-17T13:45:00.000Z"
}
```

### 4.2 Meta Lead Ads Hook

```
POST /api/v1/webhooks/meta
```

**Note:** Lead Ads events arrive on the **same endpoint** as Messenger events, differentiated by the `entry[0].changes[].field = "leadgen"` property. The controller dispatches to the lead gen handler based on this field.

**Required Headers:** Same as §4.1.

**Request Body (Facebook Lead Ads Webhook Payload):**

```json
{
  "object": "page",
  "entry": [
    {
      "id": "123456789012345",
      "time": 1715932900000,
      "changes": [
        {
          "field": "leadgen",
          "value": {
            "leadgen_id": "abc123leadgen456",
            "page_id": "123456789012345",
            "form_id": "form_789012345",
            "ad_id": "ad_345678901234",
            "adgroup_id": "adgroup_5678901234",
            "created_time": 1715932900
          }
        }
      ]
    }
  ]
}
```

**Response (200 OK — Acknowledgment):**

```json
{
  "success": true,
  "data": {
    "received": true
  }
}
```

**Downstream Graph API Resolution (Background Worker):**

```
GET https://graph.facebook.com/v22.0/abc123leadgen456
    ?access_token={META_PAGE_ACCESS_TOKEN}
```

**Graph API Response (Decrypted Form Data):**

```json
{
  "id": "abc123leadgen456",
  "created_time": "2026-05-17T13:48:20+0000",
  "ad_id": "ad_345678901234",
  "form_id": "form_789012345",
  "page_id": "123456789012345",
  "ad_name": "Diploma Intake May 2026",
  "field_data": [
    {
      "name": "full_name",
      "values": ["John Doe"]
    },
    {
      "name": "phone_number",
      "values": ["09 799 123456"]
    },
    {
      "name": "email",
      "values": ["john.doe@example.com"]
    },
    {
      "name": "city",
      "values": ["Yangon"]
    },
    {
      "name": "program_of_interest",
      "values": ["Diploma in Business Administration"]
    }
  ]
}
```

**Parsed and Normalized Data Object (After `parseFieldData` + `PhoneStandardizer.normalize`):**

```json
{
  "fullName": "John Doe",
  "phoneNumber": "+959799123456",
  "phoneNormalized": {
    "original": "09 799 123456",
    "normalized": "+959799123456",
    "countryCode": "MM",
    "valid": true
  },
  "email": "john.doe@example.com",
  "city": "Yangon",
  "programOfInterest": "Diploma in Business Administration"
}
```

### 4.3 Webhook Verification

```
GET /api/v1/webhooks/meta?hub.mode=subscribe&hub.verify_token={VERIFY_TOKEN}&hub.challenge={CHALLENGE}
```

**Purpose:** Facebook platform's required challenge-response handshake to verify webhook endpoint ownership.

**Query Parameters:**

| Parameter          | Type     | Description                            |
| ------------------ | -------- | -------------------------------------- |
| `hub.mode`         | `string` | Must be `"subscribe"`                  |
| `hub.verify_token` | `string` | Must match `META_VERIFY_TOKEN` env var |
| `hub.challenge`    | `string` | Echoed back on success                 |

**Response (200 OK — Verified):**

```
{challenge}
```

_Content-Type: `text/html`_

**Response (403 Forbidden — Token Mismatch):**

```json
{
  "success": false,
  "error": {
    "code": "VERIFICATION_FAILED",
    "message": "Webhook verification failed"
  }
}
```

### 4.4 Lead CRUD

#### List Leads

```
GET /api/v1/leads?page=1&limit=20&stage=lead&source=meta&agentId=5
```

**Query Parameters:**

| Parameter | Type     | Default  | Description              |
| --------- | -------- | -------- | ------------------------ |
| `page`    | `number` | `1`      | Page number (1-indexed)  |
| `limit`   | `number` | `20`     | Items per page (max 100) |
| `stage`   | `string` | optional | Filter by `FunnelStage`  |
| `source`  | `string` | optional | Filter by `LeadSource`   |
| `agentId` | `number` | optional | Filter by assigned agent |

**Response (200 OK):**

```json
{
  "success": true,
  "data": [
    {
      "id": 1042,
      "source": "meta",
      "currentStage": "contacted",
      "externalLeadId": "6789012345678901",
      "name": null,
      "phone": null,
      "email": null,
      "isBotMuted": true,
      "assignedAgentId": 3,
      "createdAt": "2026-05-17T13:45:00.000Z",
      "updatedAt": "2026-05-17T13:46:30.000Z",
      "assignedAgent": {
        "id": 3,
        "name": "Su Su"
      }
    }
  ],
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 47,
    "totalPages": 3
  }
}
```

#### Get Single Lead

```
GET /api/v1/leads/1042
```

**Response (200 OK):**

```json
{
  "success": true,
  "data": {
    "id": 1042,
    "source": "meta",
    "currentStage": "contacted",
    "externalLeadId": "6789012345678901",
    "name": null,
    "phone": null,
    "email": null,
    "isBotMuted": true,
    "assignedAgentId": 3,
    "createdAt": "2026-05-17T13:45:00.000Z",
    "updatedAt": "2026-05-17T13:46:30.000Z",
    "assignedAgent": {
      "id": 3,
      "name": "Su Su",
      "email": "susu@sti.edu",
      "phone": "+959123456789",
      "avatarUrl": null,
      "isActive": true,
      "assignedLeadsCount": 12,
      "createdAt": "2026-04-01T00:00:00.000Z",
      "updatedAt": "2026-05-17T13:46:30.000Z"
    },
    "slaLogs": [
      {
        "id": 201,
        "leadId": 1042,
        "assignedAt": "2026-05-17T13:45:00.000Z",
        "slaDeadline": "2026-05-17T14:00:00.000Z",
        "firstResponseAt": "2026-05-17T13:46:30.000Z",
        "responseTimeSeconds": 90,
        "status": "responded"
      }
    ],
    "messages": [
      {
        "id": 301,
        "leadId": 1042,
        "messageId": "m_abc123def456ghi789",
        "direction": "inbound",
        "contentType": "text",
        "content": "Hi, I want to know about the upcoming diploma intake fees.",
        "sentAt": "2026-05-17T13:45:00.000Z"
      },
      {
        "id": 302,
        "leadId": 1042,
        "messageId": null,
        "direction": "outbound",
        "contentType": "template",
        "content": "Hi! Thanks for reaching out to us. An Admissions Officer has been assigned to help you with the diploma fees and will message you shortly.",
        "sentAt": "2026-05-17T13:45:01.000Z"
      }
    ]
  }
}
```

#### Update Lead

```
PATCH /api/v1/leads/1042
```

**Request Body:**

```json
{
  "name": "John Doe",
  "phone": "+959799123456",
  "email": "john.doe@example.com",
  "currentStage": "qualified",
  "assignedAgentId": 5
}
```

**Response (200 OK):**

```json
{
  "success": true,
  "data": {
    "id": 1042,
    "source": "meta",
    "currentStage": "qualified",
    "externalLeadId": "6789012345678901",
    "name": "John Doe",
    "phone": "+959799123456",
    "email": "john.doe@example.com",
    "isBotMuted": true,
    "assignedAgentId": 5,
    "createdAt": "2026-05-17T13:45:00.000Z",
    "updatedAt": "2026-05-17T14:00:00.000Z"
  }
}
```

#### Get Lead Messages

```
GET /api/v1/leads/1042/messages
```

**Response (200 OK):**

```json
{
  "success": true,
  "data": [
    {
      "id": 301,
      "leadId": 1042,
      "messageId": "m_abc123def456ghi789",
      "direction": "inbound",
      "contentType": "text",
      "content": "Hi, I want to know about the upcoming diploma intake fees.",
      "sentAt": "2026-05-17T13:45:00.000Z"
    },
    {
      "id": 302,
      "leadId": 1042,
      "messageId": null,
      "direction": "outbound",
      "contentType": "template",
      "content": "Hi! Thanks for reaching out to us. An Admissions Officer has been assigned to help you with the diploma fees and will message you shortly.",
      "sentAt": "2026-05-17T13:45:01.000Z"
    },
    {
      "id": 303,
      "leadId": 1042,
      "messageId": null,
      "direction": "outbound",
      "contentType": "text",
      "content": "Good afternoon! This is Su Su from STI Admissions. I see you're interested in our diploma programs. I'd be happy to walk you through the fees and intake schedules.",
      "sentAt": "2026-05-17T13:46:30.000Z"
    }
  ]
}
```

### 4.5 State Transition

```
PATCH /api/v1/leads/:id/stage
```

**Purpose:** Transition a lead through the funnel state machine. Invalid transitions are rejected with 422 and a detailed explanation.

**Standard Progression Request (lead → contacted):**

```json
{
  "stage": "contacted"
}
```

**Disqualification (any → lost) with Reason Code:**

```json
{
  "stage": "lost",
  "reasonCode": "Not Interested",
  "notes": "Prospect stated they have already enrolled at another institution."
}
```

**Response (200 OK — Transition Successful):**

```json
{
  "success": true,
  "data": {
    "id": 1042,
    "source": "meta",
    "currentStage": "lost",
    "externalLeadId": "6789012345678901",
    "name": "John Doe",
    "phone": "+959799123456",
    "email": "john.doe@example.com",
    "isBotMuted": true,
    "assignedAgentId": 3,
    "createdAt": "2026-05-17T13:45:00.000Z",
    "updatedAt": "2026-05-17T14:02:00.000Z",
    "transition": {
      "from": "qualified",
      "to": "lost",
      "reasonCode": "Not Interested",
      "timestamp": "2026-05-17T14:02:00.000Z"
    }
  }
}
```

**Response (422 Unprocessable Entity — Invalid Transition):**

```json
{
  "success": false,
  "error": {
    "code": "INVALID_STATE_TRANSITION",
    "message": "Cannot transition from \"lead\" to \"converted\". Allowed targets: [\"contacted\", \"lost\"].",
    "details": {
      "leadId": 1042,
      "currentStage": "lead",
      "requestedStage": "converted",
      "allowedTargets": ["contacted", "lost"]
    }
  }
}
```

**Response (422 — Terminal Stage Lock):**

```json
{
  "success": false,
  "error": {
    "code": "INVALID_STATE_TRANSITION",
    "message": "Lead is in terminal stage \"lost\". No further transitions are permitted.",
    "details": {
      "leadId": 1042,
      "currentStage": "lost",
      "requestedStage": "qualified",
      "allowedTargets": []
    }
  }
}
```

### 4.6 Agent Management

#### List Agents

```
GET /api/v1/agents?includeInactive=true
```

**Query Parameters:**

| Parameter         | Type      | Default | Description                |
| ----------------- | --------- | ------- | -------------------------- |
| `includeInactive` | `boolean` | `false` | Include deactivated agents |

**Response (200 OK):**

```json
{
  "success": true,
  "data": [
    {
      "id": 1,
      "name": "Thant Zin",
      "email": "thant@sti.edu",
      "phone": "+959123456789",
      "avatarUrl": null,
      "isActive": true,
      "assignedLeadsCount": 8,
      "createdAt": "2026-04-01T00:00:00.000Z",
      "updatedAt": "2026-05-17T14:00:00.000Z"
    },
    {
      "id": 3,
      "name": "Su Su",
      "email": "susu@sti.edu",
      "phone": "+959987654321",
      "avatarUrl": "https://cdn.sti.edu/avatars/susu.jpg",
      "isActive": true,
      "assignedLeadsCount": 12,
      "createdAt": "2026-04-01T00:00:00.000Z",
      "updatedAt": "2026-05-17T13:46:30.000Z"
    }
  ]
}
```

#### Create Agent

```
POST /api/v1/agents
```

**Request Body:**

```json
{
  "name": "Kyaw Kyaw",
  "email": "kyawkyaw@sti.edu",
  "phone": "+959112233445",
  "avatarUrl": null
}
```

**Response (201 Created):**

```json
{
  "success": true,
  "data": {
    "id": 7,
    "name": "Kyaw Kyaw",
    "email": "kyawkyaw@sti.edu",
    "phone": "+959112233445",
    "avatarUrl": null,
    "isActive": true,
    "assignedLeadsCount": 0,
    "createdAt": "2026-05-17T14:05:00.000Z",
    "updatedAt": "2026-05-17T14:05:00.000Z"
  }
}
```

#### Update Agent

```
PATCH /api/v1/agents/7
```

**Request Body (Deactivate):**

```json
{
  "isActive": false
}
```

**Response (200 OK):**

```json
{
  "success": true,
  "data": {
    "id": 7,
    "name": "Kyaw Kyaw",
    "email": "kyawkyaw@sti.edu",
    "phone": "+959112233445",
    "avatarUrl": null,
    "isActive": false,
    "assignedLeadsCount": 3,
    "createdAt": "2026-05-17T14:05:00.000Z",
    "updatedAt": "2026-05-17T14:10:00.000Z"
  }
}
```

#### Get Agent Leads

```
GET /api/v1/agents/3/leads
```

**Response (200 OK):**

```json
{
  "success": true,
  "data": [
    {
      "id": 1042,
      "source": "meta",
      "currentStage": "contacted",
      "externalLeadId": "6789012345678901",
      "name": "John Doe",
      "phone": "+959799123456",
      "email": "john.doe@example.com",
      "isBotMuted": true,
      "assignedAgentId": 3,
      "createdAt": "2026-05-17T13:45:00.000Z",
      "updatedAt": "2026-05-17T13:46:30.000Z",
      "slaLogs": [
        {
          "id": 201,
          "leadId": 1042,
          "assignedAt": "2026-05-17T13:45:00.000Z",
          "slaDeadline": "2026-05-17T14:00:00.000Z",
          "firstResponseAt": "2026-05-17T13:46:30.000Z",
          "responseTimeSeconds": 90,
          "status": "responded"
        }
      ]
    }
  ]
}
```

### 4.7 SLA & Dashboard

#### SLA Statistics

```
GET /api/v1/sla/stats
```

**Response (200 OK):**

```json
{
  "success": true,
  "data": {
    "total": 150,
    "breached": 12,
    "responded": 120,
    "pending": 18,
    "breachRate": 8.0,
    "avgResponseTimeSeconds": 245
  }
}
```

#### SLA Breaches

```
GET /api/v1/sla/breaches?page=1&limit=10
```

**Response (200 OK):**

```json
{
  "success": true,
  "data": [
    {
      "id": 185,
      "leadId": 1088,
      "assignedAt": "2026-05-17T10:30:00.000Z",
      "slaDeadline": "2026-05-17T10:45:00.000Z",
      "firstResponseAt": null,
      "responseTimeSeconds": null,
      "status": "breached",
      "lead": {
        "id": 1088,
        "name": "Jane Smith",
        "assignedAgentId": 1
      }
    }
  ],
  "meta": {
    "page": 1,
    "limit": 10,
    "total": 12
  }
}
```

#### Pending SLAs

```
GET /api/v1/sla/pending
```

**Response (200 OK):**

```json
{
  "success": true,
  "data": [
    {
      "id": 202,
      "leadId": 1090,
      "assignedAt": "2026-05-17T13:55:00.000Z",
      "slaDeadline": "2026-05-17T14:10:00.000Z",
      "firstResponseAt": null,
      "responseTimeSeconds": null,
      "status": "pending",
      "lead": {
        "id": 1090,
        "name": null,
        "assignedAgentId": 3
      }
    }
  ]
}
```

#### Dashboard Summary

```
GET /api/v1/dashboard/summary
```

**Response (200 OK):**

```json
{
  "success": true,
  "data": {
    "totalLeads": 150,
    "stageBreakdown": {
      "lead": 45,
      "contacted": 60,
      "qualified": 25,
      "converted": 8,
      "lost": 12
    },
    "slaStats": {
      "total": 150,
      "breached": 12,
      "responded": 120,
      "pending": 18,
      "breachRate": 8.0,
      "avgResponseTimeSeconds": 245
    },
    "activeAgents": 5
  }
}
```

### 4.8 Health Check

```
GET /api/v1/health
```

**Purpose:** Liveness probe for container orchestration and load balancers.

**Response (200 OK):**

```json
{
  "status": "ok",
  "timestamp": "2026-05-17T14:00:00.000Z"
}
```

---

## Appendix A: Error Code Reference

| HTTP Status | Error Code                 | Description                                          |
| ----------- | -------------------------- | ---------------------------------------------------- |
| 400         | `BAD_REQUEST`              | Malformed request body or missing required fields    |
| 401         | `UNAUTHORIZED`             | Missing or invalid webhook signature                 |
| 403         | `FORBIDDEN`                | Insufficient permissions                             |
| 404         | `NOT_FOUND`                | Resource (lead, agent) does not exist                |
| 409         | `CONFLICT`                 | Duplicate resource (e.g., duplicate email)           |
| 422         | `INVALID_STATE_TRANSITION` | Funnel stage transition violates state machine rules |
| 429         | `TOO_MANY_REQUESTS`        | Rate limit exceeded (webhook endpoint)               |
| 500         | `INTERNAL_ERROR`           | Unexpected server error                              |

All error responses follow the canonical envelope:

```json
{
  "success": false,
  "error": {
    "code": "ERROR_CODE",
    "message": "Human-readable description of the problem.",
    "details": {}
  }
}
```

## Appendix B: Environment Configuration Reference

| Variable                 | Required | Default                 | Description                                               |
| ------------------------ | -------- | ----------------------- | --------------------------------------------------------- |
| `PORT`                   | No       | `3000`                  | HTTP server listen port                                   |
| `NODE_ENV`               | No       | `development`           | Runtime environment (`development`, `production`, `test`) |
| `DATABASE_URL`           | Yes      | —                       | PostgreSQL connection string                              |
| `REDIS_URL`              | Yes      | —                       | Redis connection string                                   |
| `META_PAGE_ACCESS_TOKEN` | Yes      | —                       | Facebook Page Access Token (long-lived)                   |
| `META_APP_SECRET`        | Yes      | —                       | Facebook App Secret for signature verification            |
| `META_VERIFY_TOKEN`      | Yes      | —                       | Custom token for webhook challenge-response               |
| `SLA_RESPONSE_MINUTES`   | No       | `15`                    | SLA countdown duration in minutes                         |
| `CORS_ORIGIN`            | No       | `http://localhost:5173` | Allowed CORS origin for agent dashboard                   |

## Appendix C: WebSocket Event Reference

| Event Name        | Direction      | Payload                                        | Trigger                               |
| ----------------- | -------------- | ---------------------------------------------- | ------------------------------------- |
| `lead:assigned`   | Server → Agent | `{ leadId, name, phone, source, slaDeadline }` | New lead assigned via round-robin     |
| `lead:newMessage` | Server → Agent | `{ leadId, content, timestamp }`               | New inbound message from prospect     |
| `sla:breached`    | Server → Admin | `{ leadId, agentId, slaLogId, timestamp }`     | SLA deadline elapsed without response |

All events are emitted to agent-specific rooms (`agent:{agentId}`) or the admin monitor room (`admin:monitor`).

---

_End of Technical User Manual — STI Admissions CRM & SLA Routing Engine v1.0.0_
