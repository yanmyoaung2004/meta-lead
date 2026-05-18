# STI Admissions Lead Management System

A comprehensive lead management system for STI admissions that handles Facebook Messenger and Lead Ads ingestion with round-robin agent assignment, SLA enforcement, and real-time WebSocket notifications.

## Features

- **Dual Lead Ingestion**: Supports both Facebook Messenger conversations and structured Lead Ads forms
- **Round-Robin Agent Assignment**: Automatically distributes leads evenly across active admissions agents
- **SLA Enforcement**: Tracks response times and escalates overdue leads
- **Real-time Notifications**: WebSocket-powered dashboard updates for agents
- **Idempotency Guard**: Ensures every unique platform event is processed exactly once
- **Phone Number Normalization**: Converts phone numbers to E.164 format for deduplication
- **Background Processing**: Webhook acknowledgments within 500ms using Redis queue
- **REST API**: Comprehensive API for lead management, agent management, and SLA tracking

## Prerequisites

- Node.js >= 24
- Docker (for PostgreSQL and Redis)
- Facebook Developer Account
- Facebook Page for testing

## Quick Start

### 1. Clone and Install

```bash
git clone <repo-url> sti-admissions
cd sti-admissions
npm install
```

### 2. Infrastructure Setup

#### Using Docker (Recommended for Development)

```bash
# Start all services with docker-compose
docker-compose up -d
```

#### Manual Setup

1. **PostgreSQL**:

   ```bash
   # Ubuntu/Debian
   sudo apt install postgresql postgresql-contrib
   sudo systemctl start postgresql
   createdb sti_admissions
   createuser sti_user -P   # enter password when prompted
   ```

2. **Redis**:
   ```bash
   # Ubuntu/Debian
   sudo apt install redis-server
   sudo systemctl start redis-server
   ```

### 3. Environment Configuration

Copy the example environment file and edit it:

```bash
cp .env.example .env
```

Edit the `.env` file with your configuration:

```ini
# Server
PORT=3000
NODE_ENV=development

# Database
DATABASE_URL="postgresql://sti_user:sti_password@localhost:5432/sti_admissions?schema=public"

# Redis
REDIS_URL="redis://localhost:6379"

# Facebook / Meta
META_PAGE_ACCESS_TOKEN=your_page_access_token
META_APP_SECRET=your_app_secret
META_VERIFY_TOKEN=your_verify_token

# SLA Configuration
SLA_RESPONSE_MINUTES=15

# CORS
CORS_ORIGIN=http://localhost:5173
```

### 4. Database Migration

```bash
npx prisma migrate dev --name init
```

### 5. Start the Application

```bash
# Development mode (hot reload)
npm run dev

# Or production build
npm run build
npm start
```

## Development

### Available Scripts

- `npm run dev` - Run in development mode with hot reload
- `npm run build` - Build the TypeScript code
- `npm start` - Start the built application
- `npm test` - Run the test suite
- `npm run test:watch` - Run tests in watch mode
- `npm run lint` - Run ESLint
- `npm run typecheck` - Run TypeScript type checking
- `npm run db:migrate` - Run database migrations
- `npm run db:push` - Push database schema
- `npm run db:studio` - Open Prisma Studio

## Architecture

The system is built with a layered architecture:

1. **Edge Ingestion Layer** - Accepts incoming webhooks, validates signatures, acknowledges within 500 ms, and enqueues raw payloads into Redis
2. **Idempotency Guard** - Deduplicates events using Redis SET NX with a 24-hour TTL window
3. **Routing Layer** - Executes round-robin allocation against active agents
4. **Automation Layer** - Sends welcome messages, triggers SLA countdowns, and dispatches real-time WebSocket notifications
5. **State Engine** - Manages lead stage transitions through a deterministic finite-state machine

## API Endpoints

### Webhooks

- `POST /api/v1/webhooks/meta` - Facebook Messenger webhook endpoint
- `POST /api/v1/webhooks/meta-leadgen` - Facebook Lead Ads webhook endpoint
- `GET /api/v1/webhooks/meta` - Webhook verification endpoint

### Leads

- `GET /api/v1/leads` - List all leads
- `PATCH /api/v1/leads/:id/stage` - Update lead stage

### Agents

- `GET /api/v1/agents` - List all agents
- `POST /api/v1/agents` - Create a new agent
- `PATCH /api/v1/agents/:id` - Update an agent

### SLA & Dashboard

- `GET /api/v1/sla/stats` - Get SLA statistics
- `GET /api/v1/dashboard/summary` - Get dashboard summary
- `GET /api/v1/health` - Health check endpoint

## Testing

The system includes a comprehensive test suite:

```bash
npm test
```

## Facebook Integration Setup

### 1. Create a Meta App

1. Go to [https://developers.facebook.com](https://developers.facebook.com)
2. Click **My Apps** → **Create App**
3. Choose **Business** as the app type
4. Fill in app details and create

### 2. Get the App Secret

1. In your app dashboard, go to **Settings** → **Basic**
2. Find **App Secret**
3. Click **Show** and copy the value for `META_APP_SECRET` in your `.env` file

### 3. Add Messenger Product

1. In the left sidebar, click **Add Product**
2. Find **Messenger** and click **Set Up**

### 4. Generate a Page Access Token

1. In the Messenger settings, scroll to **Access Tokens**
2. Click **Add or Remove Pages**
3. Select the Facebook Page
4. Click **Generate Token** and copy it for `META_PAGE_ACCESS_TOKEN`

### 5. Configure Webhooks

1. In the Messenger settings, scroll to **Webhooks**
2. Click **Add Callback URL**
3. Set **Callback URL** to `https://your-domain.com/api/v1/webhooks/meta`
4. Set **Verify Token** (must match `META_VERIFY_TOKEN` in your `.env` file)
5. Subscribe to `messages`, `messaging_postbacks`, and `message_deliveries`

## Lead State Machine

Leads progress through a deterministic state machine:

```
lead → contacted → qualified → converted (terminal)
  ↓                              ↑
  ↓                              │
  ↓                ┌───────────────┘
  └── lost ────────▶
```

## Technical Details

### Phone Number Normalization

The system normalizes phone numbers to E.164 format for deduplication:

- Strips non-digit characters except leading '+'
- Classifies by prefix
- Applies country-specific transformation
- Validates against E.164 specification (7-15 digits)

### Round-Robin Allocation

The system distributes leads evenly across active admissions agents using an atomic pointer increment in Redis to ensure fair distribution.

### SLA Monitoring

Continuously monitors all pending SLA deadlines and escalates breached commitments via logging and real-time alerts.

## License

ISC
