## Scenario A: User Sends a Message on Facebook Messenger

_This represents conversational lead capture, where the interaction begins as a chat._

```
[User Messages Page] ──► [Webhook Ingests & Dumps to Queue] ──► [Idempotency Pass]
                                                                        │
[Auto-Welcome Sent] ◄── [Agent Assigned via Round-Robin] ◄─── [Create Lead & SLA Log]

```

### 1. The Trigger (User Action)

A prospective student finds your Facebook page and clicks "Send Message." They type: _"Hi, I want to know about the upcoming diploma intake fees."_

### 2. Step-by-Step System Execution

- **Step 1: Ingestion & Validation:** Facebook fires a `messaging` webhook event to your `/api/v1/webhooks/meta` endpoint. Your system immediately logs the `mid` (Message ID) and the sender's unique `sender.id` (PSID), returning a `200 OK` back to Facebook in less than 500 milliseconds.
- **Step 2: Idempotency & Lookup Check:** Your backend queries your cache/database to see if this `sender.id` already exists.
- _Result:_ It does not exist. This is a brand-new prospect.

- **Step 3: Database Creation:** The system creates a new record in the `leads` table:
- `source`: `'meta'`
- `current_stage`: `'lead'`
- `external_lead_id`: The user's Facebook PSID.

- **Step 4: Automated Routing:** The system invokes your `RoundRobinDispatcher`. It detects that Agent Thant is next in line. The lead is assigned to him (`assigned_agent_id = 101`).
- **Step 5: SLA Initialization:** The system logs an entry in `lead_sla_logs`. It stamps `assigned_at = NOW()` and calculates `sla_deadline = NOW() + 15 minutes`.
- **Step 6: Instant Omni-Channel Welcomer:** The system automatically triggers a POST request to the Facebook Graph API Messenger endpoint, sending a pre-configured template back to the user: _"Hi! Thanks for reaching out to us. An Admissions Officer has been assigned to help you with the diploma fees and will message you shortly."_

### 3. End-State Metrics

The lead is securely in the database, assigned to a specific agent, the customer was engaged in under 2 seconds, and a ticking 15-minute countdown clock is actively running on Agent Thant's dashboard.

---

## Scenario B: User Fills Out a Lead Form (Meta Lead Ads)

_This represents structured lead capture, where the user submits specific contact details._

```
[User Submits Lead Form] ──► [Webhook Ingests Form Payload] ──► [Normalize Phone/Email]
                                                                        │
[Agent Notified via App] ◄── [Agent Assigned via Round-Robin] ◄── [Create Lead & SLA Log]

```

### 1. The Trigger (User Action)

A user is scrolling through Facebook, sees an advertisement for your program, and clicks "Apply Now." A native Facebook pop-up form appears. They fill in their name (_"John Doe"_), phone number (_"09 799 123456"_), and email, then hit submit.

### 2. Step-by-Step System Execution

- **Step 1: Ingestion & Validation:** Facebook fires a `leadgen` webhook event to your server containing a `leadgen_id`. Your backend acknowledges the receipt instantly.
- **Step 2: Fetching Secure Data:** Because Meta lead ad payloads are encrypted for privacy, your background worker handles the event by making an outbound call back to the Facebook Graph API using your system's Page Access Token to fetch the actual form data.
- **Step 3: Data Normalization:** The system parses the raw returned JSON. It extracts the raw phone number string `"09 799 123456"`. It passes this through your **Phone Number Standardizer**, which cleans out spaces and drops the leading zero, formatting it strictly into international compliance: `"+959799123456"`.
- **Step 4: Database Ingestion:** The system checks the database for an existing lead with that phone number.
- _Result:_ None found. It inserts the lead: Name: _John Doe_, Phone: _+959799123456_, Source: _'meta'_, Stage: _'lead'_.

- **Step 5: Routing & SLA Injection:** The `RoundRobinDispatcher` passes the lead to the next available agent (Agent Su Su). The system logs a fresh `lead_sla_logs` record with a strict 15-minute resolution window.
- **Step 6: Agent Notification:** The system does _not_ send an auto-message to the user's personal messenger because they haven't started a chat conversation yet. Instead, the backend pushes a real-time WebSocket notification to Agent Su Su’s desktop application dashboard, popping up an alert: _"URGENT: New high-intent Meta Lead 'John Doe' assigned to you. 15 minutes left to call."_

### 3. End-State Metrics

The clean, normalized contact details are saved, distributed evenly without manual manager intervention, and tracking data is queued up for the daily conversion dashboard.

---

## Operational Features to Support These Flows

To ensure these scenarios execute perfectly, your TypeScript application must include these supportive modules:

### Real-Time WebSocket Notification Gateway

A WebSocket server layer (such as Socket.io built into your TypeScript backend) that pushes instant sound and visual alerts directly to the web browsers of your admissions agents the millisecond a lead is assigned to them via the Round-Robin engine.

### Automated Message Muter Switch

A specialized database trigger or application service that monitors manual inputs. The exact second Agent Thant opens the chat window and types a manual message to the user, the system switches an internal database flag `is_bot_muted = true` for that lead ID. This completely stops your automated welcome scripts or keyword bots from firing on that thread, giving the human absolute control over the sales interaction.
