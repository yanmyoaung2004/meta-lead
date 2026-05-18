# Complete Setup Guide — STI Admissions Lead Management System

This guide covers **everything** you need to get the system running, from infrastructure (PostgreSQL, Redis) to Facebook Developer Console configuration (Messenger, Lead Ads).

---

## Table of Contents

1. [Prerequisites](#1-prerequisites)
2. [Infrastructure Setup (Database + Redis)](#2-infrastructure-setup-database--redis)
3. [Application Setup](#3-application-setup)
4. [Facebook Developer Console — Messenger Integration](#4-facebook-developer-console--messenger-integration)
5. [Facebook Developer Console — Lead Ads Integration](#5-facebook-developer-console--lead-ads-integration)
6. [Facebook Developer Console — Webhook Verification](#6-facebook-developer-console--webhook-verification)
7. [Testing the Integration](#7-testing-the-integration)
8. [Troubleshooting](#8-troubleshooting)

---

## 1. Prerequisites

Before starting, make sure you have:

| Tool                       | Version | Purpose                        |
| -------------------------- | ------- | ------------------------------ |
| Node.js                    | >= 24   | Runtime                        |
| npm                        | >= 11   | Package manager                |
| PostgreSQL                 | 16+     | Primary database               |
| Redis                      | 7+      | Queue & cache                  |
| Facebook Page              | Any     | The page students will message |
| Facebook Developer Account | Any     | To create the Meta app         |

---

## 2. Infrastructure Setup (Database + Redis)

### 2.1 PostgreSQL

**Option A — Docker (Recommended for development):**

```bash
docker run -d \
  --name sti-postgres \
  -e POSTGRES_USER=sti_user \
  -e POSTGRES_PASSWORD=sti_password \
  -e POSTGRES_DB=sti_admissions \
  -p 5432:5432 \
  postgres:16-alpine
```

**Option B — Local install:**

```bash
# Ubuntu/Debian
sudo apt install postgresql postgresql-contrib
sudo systemctl start postgresql
sudo -u postgres createdb sti_admissions
sudo -u postgres psql -c "CREATE USER sti_user WITH PASSWORD 'sti_password';"
sudo -u postgres psql -c "GRANT ALL PRIVILEGES ON DATABASE sti_admissions TO sti_user;"

# macOS (Homebrew)
brew install postgresql@16
brew services start postgresql@16
createdb sti_admissions
createuser sti_user -P   # enter password when prompted
psql -c "GRANT ALL PRIVILEGES ON DATABASE sti_admissions TO sti_user;"
```

Your connection string will look like:

```
DATABASE_URL="postgresql://sti_user:sti_password@localhost:5432/sti_admissions?schema=public"
```

### 2.2 Redis

**Option A — Docker:**

```bash
docker run -d --name sti-redis -p 6379:6379 redis:7-alpine
```

**Option B — Local install:**

```bash
# Ubuntu/Debian
sudo apt install redis-server
sudo systemctl start redis-server

# macOS
brew install redis
brew services start redis
```

Verify Redis is running:

```bash
redis-cli ping
# → PONG
```

Your connection string:

```
REDIS_URL="redis://localhost:6379"
```

### 2.3 Using docker-compose (All-in-One)

From the project root:

```bash
docker-compose up -d
```

This starts PostgreSQL, Redis, and the application together. PostgreSQL data persists in the `postgres_data` named volume.

### 2.4 Run Database Migrations

After PostgreSQL is running and the `.env` file has the correct `DATABASE_URL`, run:

```bash
npx prisma migrate dev --name init
```

This creates all tables: `agents`, `leads`, `lead_sla_logs`, `lead_messages`.

---

## 3. Application Setup

### 3.1 Clone and Install

```bash
git clone <repo-url> sti-admissions
cd sti-admissions
npm install
```

### 3.2 Environment Configuration

Copy the example env file and edit it:

```bash
cp .env.example .env
```

Fill in every variable:

```ini
# Server
PORT=3000
NODE_ENV=development

# Database — use the connection string from step 2.1
DATABASE_URL="postgresql://sti_user:sti_password@localhost:5432/sti_admissions?schema=public"

# Redis — use the connection from step 2.2
REDIS_URL="redis://localhost:6379"

# Facebook / Meta
META_PAGE_ACCESS_TOKEN=   ← you will get this in step 4.5
META_APP_SECRET=           ← you will get this in step 4.2
META_VERIFY_TOKEN=         ← you CHOOSE this yourself (any random string)

# SLA Configuration
SLA_RESPONSE_MINUTES=15

# CORS — the URL of your agent dashboard frontend
CORS_ORIGIN=http://localhost:5173
```

### 3.3 Generate Prisma Client

```bash
npx prisma generate
```

### 3.4 Seed Initial Agents (Optional)

Create a seed script or insert agents manually via SQL:

```bash
psql -U sti_user -d sti_admissions -c "
INSERT INTO agents (name, email, phone, is_active, assigned_leads_count)
VALUES
  ('Thant Zin', 'thant@sti.edu', '+959123456789', true, 0),
  ('Su Su', 'susu@sti.edu', '+959987654321', true, 0),
  ('Kyaw Kyaw', 'kyawkyaw@sti.edu', '+959112233445', true, 0);
"
```

### 3.5 Start the Application

```bash
# Development mode (hot reload)
npm run dev

# Or production build
npm run build
npm start
```

You should see:

```
[INFO] Starting STI Admissions Lead System...
[INFO] Redis connected
[INFO] Server listening on port 3000
[INFO] Queue worker started
[INFO] SLA monitor started
```

---

## 4. Facebook Developer Console — Messenger Integration

### 4.1 Create a Meta App

1. Go to [https://developers.facebook.com](https://developers.facebook.com)
2. Click **My Apps** (top-right) → **Create App**
3. Choose **Business** as the app type (you need Business verification for some permissions)
4. Fill in:
   - **App Name:** `STI Admissions Lead System`
   - **App Contact Email:** your email
   - **Business Portfolio:** Select or create one
5. Click **Create App**
6. Complete any security check if prompted

### 4.2 Get the App Secret

1. In your app dashboard, go to **Settings** → **Basic**
2. Find **App Secret**
3. Click **Show**
4. Copy this value — it goes into `.env` as `META_APP_SECRET`
5. Also note the **App ID** (you will need it later)

### 4.3 Add Messenger Product

1. In the left sidebar, click **Add Product**
2. Find **Messenger** and click **Set Up**
3. You are now in the Messenger settings page

### 4.4 Generate a Page Access Token

A Page Access Token allows your app to send messages on behalf of a Facebook Page.

1. In the Messenger settings, scroll to **Access Tokens**
2. Click **Add or Remove Pages**
3. A Facebook Login dialog opens. Select the Facebook Page that students will message.
4. Click **Next** → **Done**
5. Back in Messenger settings, click **Generate Token** for the page you just added
6. **IMPORTANT:** Copy this token immediately. It will only be shown once.
7. This is your `META_PAGE_ACCESS_TOKEN` — paste it into `.env`

### 4.5 Configure Webhooks (Messenger)

1. In the Messenger settings, scroll to **Webhooks**
2. Click **Add Callback URL**
3. A dialog appears with two fields:

   **Callback URL:**

   ```
   https://your-public-domain.com/api/v1/webhooks/meta
   ```

   > During development, you can use a tunneling service like **ngrok**:
   >
   > ```bash
   > ngrok http 3000
   > ```
   >
   > This gives you a URL like `https://abc123.ngrok.io`.
   > Your callback URL would be `https://abc123.ngrok.io/api/v1/webhooks/meta`

   **Verify Token:**

   ```
   MySuperSecretVerifyToken123
   ```

   > This is `META_VERIFY_TOKEN` in `.env`. Choose any string you want. It must match EXACTLY.

4. Click **Verify and Save**
5. Facebook sends a `GET` request to your callback URL with `hub.mode=subscribe`, `hub.verify_token=...`, and `hub.challenge=...`
6. If your server is running and the token matches, Facebook shows **Verified** in green

### 4.6 Subscribe to Messenger Events

1. After the callback is verified, under **Webhooks** → **Subscription Fields**:
2. Click **Add Subscriptions**
3. Check at minimum:
   - `messages` (receiving messages)
   - `messaging_postbacks` (button clicks)
   - `message_deliveries` (delivery receipts)
4. Click **Save**

### 4.7 (Optional) Configure Webhook for Pages app webhook

Alternatively, you can set up the webhook under the **Webhooks** product (not Messenger):

1. Go to **Products** → **Webhooks** → **Add New Webhook**
2. Select **Page**
3. Subscribe to:
   - `messages`
   - `messaging_postbacks`
   - `leadgen` (this is for Lead Ads — see [Section 5](#5-facebook-developer-console--lead-ads-integration))

This unified webhook receives both Messenger and Lead Ads events on the same endpoint.

---

## 5. Facebook Developer Console — Lead Ads Integration

### 5.1 Add Lead Ads Retrieval Permission

1. Go to your Meta App dashboard → **App Review** → **Permissions and Features**
2. Search for `pages_manage_metadata` and `pages_read_engagement`
3. Request **Advanced Access** for these permissions (your app may need Business Verification — follow Meta's prompts)
4. Alternatively, if you have the **Leads Access** product:
   - Go to **Products** → **Leads Access** → **Set Up**
   - Ensure your Page Access Token has the `leads_retrieval` permission

### 5.2 Subscribe to leadgen Webhook Events

If you used the **Webhooks** product from [Section 4.7](#47-optional-configure-webhook-for-pages-app-webhook), `leadgen` is already subscribed.

If you used the **Messenger** product webhook instead, you need a second subscription:

1. Go to your app → **Webhooks** (product)
2. Click **Add New Webhook**
3. Select **Page** → **Subscribe**
4. In **Subscription Fields**, check `leadgen`
5. Use the **same** Callback URL and Verify Token as [Section 4.5](#45-configure-webhooks-messenger)

### 5.3 Create a Lead Ad Campaign (Facebook Ads Manager)

1. Go to [https://www.facebook.com/adsmanager](https://www.facebook.com/adsmanager)
2. Click **Create** → **Lead Generation** as the objective
3. Fill in campaign details (audience, budget, creative)
4. Under **Lead Form**, click **Create New Form**
5. Design your form with fields:
   - `full_name` (checkbox required)
   - `phone_number` (checkbox required — this is used for deduplication)
   - `email`
   - `city` (optional)
6. Set the **Privacy Policy** link (required by Facebook)
7. Publish the campaign

Once the campaign is running and Facebook approves it, lead form submissions will fire leadgen webhooks to your callback URL.

### 5.4 Verify Lead Ads Integration

1. In your campaign, click **Test** → **Create Test Lead**
2. Facebook sends a `leadgen` webhook to your endpoint
3. Your server responds with `200 OK` and the background worker:
   - Receives the `leadgen_id`
   - Calls `GET https://graph.facebook.com/v22.0/{leadgen_id}?access_token={token}` to decrypt the data
   - Parses `field_data`, normalizes the phone number, and creates a lead record

---

## 6. Facebook Developer Console — Webhook Verification

### 6.1 How the Challenge-Response Works

When you click **Verify and Save** in the Facebook Developer Console, Facebook sends:

```
GET /api/v1/webhooks/meta
  ?hub.mode=subscribe
  &hub.verify_token=MySuperSecretVerifyToken123
  &hub.challenge=987654321
```

Your server (in `src/controllers/webhookController.ts`) does:

```
1. Check hub.mode === "subscribe"
2. Check hub.verify_token === config.meta.verifyToken
3. If both match: return hub.challenge as plain text (status 200)
4. If not match: return 403
```

Facebook receives the challenge back, confirms the endpoint is live and authenticated, and activates the webhook subscription.

### 6.2 X-Hub-Signature-256 (Payload Verification)

Every subsequent `POST` webhook includes a signature header:

```
X-Hub-Signature-256: sha256=abc123...
```

Your server verifies this with:

```
expected = HMAC-SHA256(rawRequestBody, META_APP_SECRET)
provided = strip "sha256=" from the header
timingSafeCompare(expected, provided)
```

If it doesn't match, the request is rejected with `401 Unauthorized`. This ensures no one can send fake webhooks to your endpoint.

### 6.3 Secrets Checklist

| Secret            | Where to Get It                                           | Environment Variable     |
| ----------------- | --------------------------------------------------------- | ------------------------ |
| App Secret        | Meta App Dashboard → Settings → Basic → App Secret (Show) | `META_APP_SECRET`        |
| Verify Token      | You invent this (any random string)                       | `META_VERIFY_TOKEN`      |
| Page Access Token | Meta App Dashboard → Messenger → Access Tokens → Generate | `META_PAGE_ACCESS_TOKEN` |

> ⚠️ **Important:** Never commit these secrets to version control. The `.env` file is in `.gitignore` by default. Use `.env.example` (which has placeholder values) for documentation.

---

## 7. Testing the Integration

### 7.1 Test the Webhook Endpoint

```bash
# Test verification (should return the challenge)
curl "http://localhost:3000/api/v1/webhooks/meta?hub.mode=subscribe&hub.verify_token=your_token_here&hub.challenge=12345"
# → 12345

# Test invalid token (should return 403)
curl "http://localhost:3000/api/v1/webhooks/meta?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=12345"
# → {"success":false,"error":{"code":"VERIFICATION_FAILED","message":"Webhook verification failed"}}

# Test health
curl "http://localhost:3000/api/v1/health"
# → {"status":"ok","timestamp":"2026-05-17T...Z"}
```

### 7.2 Test Messenger Message Flow

Use the Facebook **Page Inbox** or the **Graph API Explorer**:

1. If you have never messaged your page before, send a message from your personal Facebook account to the Page
2. Facebook fires a `messaging` webhook to your server
3. Your server returns `200 OK` and enqueues the event
4. The background worker:
   - Creates a new lead (`source: "meta"`, `externalLeadId: PSID`)
   - Assigns it via round-robin to the next agent
   - Creates an SLA log with a 15-minute deadline
   - Sends the welcome template message back to the user
   - Emits a WebSocket notification

### 7.3 Test Lead Ads Flow

Use the **Test Lead** button in Ads Manager:

1. Go to your ad campaign in Ads Manager
2. Click the ad → **Test** → **Create Test Lead**
3. Fill in the test form
4. The leadgen webhook fires
5. Your background worker fetches the data and creates the lead

### 7.4 Verify Database Records

```bash
# List all leads
curl "http://localhost:3000/api/v1/leads"

# Check SLA stats
curl "http://localhost:3000/api/v1/sla/stats"

# Check dashboard summary
curl "http://localhost:3000/api/v1/dashboard/summary"
```

### 7.5 Run the Unit Test Suite

```bash
npm test
```

All 22 tests should pass.

---

## 8. Troubleshooting

### 8.1 "Webhook verification failed"

**Cause:** The `hub.verify_token` in the Facebook Developer Console doesn't match `META_VERIFY_TOKEN` in `.env`.

**Fix:**

1. Check `.env`: `META_VERIFY_TOKEN=MySuperSecretVerifyToken123`
2. Check Facebook Developer Console: Verify Token must be **exactly** the same string
3. Ensure your server is running (`npm run dev`) when you click **Verify and Save** in the console

### 8.2 "Invalid webhook signature" (401)

**Cause:** The `X-Hub-Signature-256` doesn't match what the server computed.

**Fix:**

1. Ensure `META_APP_SECRET` in `.env` matches the App Secret in Facebook Developer Console (Settings → Basic)
2. Ensure the raw body is captured correctly. The server captures raw body with `express.json({ verify: ... })`. If a proxy or load balancer modifies the body before it reaches the server, the signature will not match.
3. If behind a reverse proxy (nginx, Cloudflare), ensure it does **not** re-encode or modify the request body.

### 8.3 "No active agents available"

**Cause:** Round-robin assignment found zero active agents.

**Fix:**

```bash
# Insert at least one agent
psql -U sti_user -d sti_admissions -c "
INSERT INTO agents (name, email, phone, is_active, assigned_leads_count)
VALUES ('Default Agent', 'agent@sti.edu', '+959123456789', true, 0);
"
```

### 8.4 Cannot receive Facebook webhooks on localhost

**Cause:** Facebook requires a publicly accessible HTTPS endpoint.

**Fix — Use ngrok:**

```bash
# Install ngrok
# Windows: download from https://ngrok.com/download
# macOS: brew install ngrok

# Start tunnel (keep this terminal open)
ngrok http 3000

# Output:
# Forwarding https://abc123.ngrok.io -> http://localhost:3000

# Use https://abc123.ngrok.io/api/v1/webhooks/meta as the Callback URL
```

Your `Callback URL` in Facebook Developer Console becomes:

```
https://abc123.ngrok.io/api/v1/webhooks/meta
```

### 8.5 Graph API call fails with "Error validating access token"

**Cause:** The Page Access Token expired or has insufficient permissions.

**Fix:**

1. Go to Facebook Developer Console → Messenger → Access Tokens
2. If the token is expired, click **Generate Token** again
3. If the page is not listed, click **Add or Remove Pages** to re-authorize
4. Update `META_PAGE_ACCESS_TOKEN` in `.env`

### 8.6 Database connection refused

**Cause:** PostgreSQL is not running or credentials are wrong.

**Fix:**

```bash
# Check if PostgreSQL is running
pg_isready -U sti_user

# If not running:
# Docker: docker start sti-postgres
# Local: sudo systemctl start postgresql (Linux)
#        brew services start postgresql@16 (macOS)

# Verify connection string in .env
# DATABASE_URL="postgresql://sti_user:sti_password@localhost:5432/sti_admissions?schema=public"
```

### 8.7 Redis connection refused

**Cause:** Redis is not running.

**Fix:**

```bash
redis-cli ping
# If not PONG:
# Docker: docker start sti-redis
# Local: sudo systemctl start redis-server (Linux)
#        brew services start redis (macOS)
```

### 8.8 Leadgen events arrive but no lead is created

**Cause:** Phone number deduplication finds an existing lead.

**Fix:** Check if a lead with the same phone number already exists:

```bash
curl "http://localhost:3000/api/v1/leads?phone=%2B959799123456"
```

If it exists, the worker skips creation (this is correct behavior — no duplicate leads).

### 8.9 Page Access Token never shown after generation

**Cause:** Facebook only shows the token once.

**Fix:** If you lost the token, you cannot view it again. You must:

1. Go to Facebook Developer Console → Messenger → Access Tokens
2. Click **Remove** next to the page
3. Click **Add or Remove Pages** and re-authorize
4. Click **Generate Token** again
5. **Copy it immediately** and save it to `.env`

### 8.10 App in Development Mode cannot receive live webhooks

**Cause:** Meta apps in Development Mode only send webhooks to users with a role in the app (Admin, Developer, Tester).

**Fix:**

- **For testing:** Add your Facebook personal account as a **Tester** in the app dashboard → **Roles** → **Test User**
- **For production:** Submit your app for **App Review** to get the required permissions (`pages_manage_metadata`, `pages_messaging`, `leads_retrieval`) granted for public use, then switch the app to **Live** mode.

---

## Quick Reference Card

### Environment Variables

```ini
PORT=3000
NODE_ENV=development
DATABASE_URL="postgresql://sti_user:sti_password@localhost:5432/sti_admissions"
REDIS_URL="redis://localhost:6379"
META_PAGE_ACCESS_TOKEN=EAAx...    (from Messenger → Access Tokens → Generate)
META_APP_SECRET=abc123...         (from Settings → Basic → App Secret → Show)
META_VERIFY_TOKEN=MyVerifyToken   (you choose this)
SLA_RESPONSE_MINUTES=15
CORS_ORIGIN=http://localhost:5173
```

### Key URLs

| URL                                              | Purpose                         |
| ------------------------------------------------ | ------------------------------- |
| `https://developers.facebook.com`                | Meta Developer Console          |
| `https://www.facebook.com/adsmanager`            | Facebook Ads Manager (Lead Ads) |
| `https://dashboard.ngrok.com`                    | ngrok dashboard (tunneling)     |
| `http://localhost:3000/api/v1/health`            | Application health check        |
| `http://localhost:3000/api/v1/dashboard/summary` | API dashboard summary           |
| `http://localhost:3000/api/v1/leads`             | API lead list                   |

### Facebook Developer Console Navigation

```
Dashboard → My Apps → [Your App]
  ├── Settings → Basic             → App Secret, App ID
  ├── Messenger → Access Tokens    → Page Access Token
  ├── Messenger → Webhooks         → Callback URL & Verify Token
  ├── Webhooks → Page              → Subscription fields (messages, leadgen)
  ├── App Review → Permissions     → Request Advanced Access
  └── Roles → Test Users           → Add testers
```

### CLI Commands Quick Start

```bash
# Install
npm install

# Database
npx prisma generate
npx prisma migrate dev --name init

# Development
npm run dev

# Test
npm test

# Build for production
npm run build
npm start
```
