import { getRedis } from "../config/redis";
import { logger } from "../config/logger";
import { IdempotencyService } from "../services/IdempotencyService";
import { LeadService } from "../services/LeadService";
import { MetaLeadAdsService } from "../services/MetaLeadAdsService";
import { RoundRobinDispatcher } from "../services/RoundRobinDispatcher";
import { SlaService } from "../services/SlaService";
import { MetaMessengerClient } from "../services/MetaMessengerClient";
import { NotificationService } from "../services/NotificationService";
import { MuterService } from "../services/MuterService";

interface QueueEvent {
  type: "messaging" | "leadgen";
  payload: Record<string, unknown>;
  receivedAt: string;
}

const QUEUE_KEY = "webhook:queue";
const POLL_INTERVAL_MS = 1000;

let isRunning = false;

export async function startWorker(): Promise<void> {
  if (isRunning) {
    logger.warn("Worker already running");
    return;
  }

  isRunning = true;
  logger.info("Queue worker started");

  const redis = getRedis();

  const poll = async () => {
    while (isRunning) {
      try {
        const raw = await redis.rpop(QUEUE_KEY);
        if (!raw) {
          await sleep(POLL_INTERVAL_MS);
          continue;
        }

        const event: QueueEvent = JSON.parse(raw);
        await processEvent(event);
      } catch (err) {
        logger.error({ err }, "Worker poll error");
        await sleep(POLL_INTERVAL_MS);
      }
    }
  };

  poll().catch((err) => {
    logger.error({ err }, "Worker crashed");
    isRunning = false;
  });
}

export function stopWorker(): void {
  isRunning = false;
  logger.info("Queue worker stopped");
}

async function processEvent(event: QueueEvent): Promise<void> {
  const eventId = getEventId(event);

  // Idempotency check
  const isNew = await IdempotencyService.isNewEvent(eventId);
  if (!isNew) {
    logger.debug({ eventId, type: event.type }, "Skipping duplicate event");
    return;
  }

  try {
    if (event.type === "messaging") {
      await handleMessagingEvent(event.payload);
    } else if (event.type === "leadgen") {
      await handleLeadGenEvent(event.payload);
    }
    logger.info({ eventId, type: event.type }, "Event processed successfully");
  } catch (err) {
    logger.error({ err, eventId, type: event.type }, "Event processing failed");
    throw err;
  }
}

function getEventId(event: QueueEvent): string {
  if (event.type === "messaging") {
    return (
      (event.payload as any)?.message?.mid ??
      (event.payload as any)?.mid ??
      `${Date.now()}`
    );
  }
  return (event.payload as any)?.leadgen_id ?? `${Date.now()}`;
}

async function handleMessagingEvent(
  payload: Record<string, unknown>,
): Promise<void> {
  const senderId = (payload as any).sender?.id;
  const message = (payload as any).message;

  if (!senderId || !message) {
    logger.warn({ payload }, "Messaging event missing sender or message");
    return;
  }

  // Look up by PSID — if not found, create new lead
  const existing = await LeadService.findByExternalId(senderId);
  const isNew = !existing;

  const leadId =
    existing?.id ??
    (
      await LeadService.createLead({
        source: "meta",
        externalLeadId: senderId,
      })
    ).id;

  // For new leads: assign via round-robin and set SLA
  if (isNew) {
    const agentId = await RoundRobinDispatcher.assignLead(leadId);
    if (agentId) {
      const now = new Date();
      const deadline = new Date(now.getTime() + 15 * 60_000);
      await SlaService.logAssignment(leadId);
      NotificationService.notifyLeadAssigned(
        agentId,
        leadId,
        null,
        null,
        "meta",
        deadline.toISOString(),
      );
    }

    // Send automated welcome message (only if bot is not muted)
    const isMuted = await MuterService.shouldSuppressAutomation(leadId);
    if (!isMuted) {
      await MetaMessengerClient.sendWelcomeMessage(senderId);
    }
  }

  // Store the inbound message
  await LeadService.addMessage(leadId, {
    messageId: message.mid ?? "",
    content: message.text ?? "",
    contentType: "text",
    direction: "inbound",
  });
}

async function handleLeadGenEvent(
  payload: Record<string, unknown>,
): Promise<void> {
  const leadgenId = (payload as any).leadgen_id as string;

  if (!leadgenId) {
    logger.warn({ payload }, "Leadgen event missing leadgen_id");
    return;
  }

  // Fetch secure data from Graph API
  const formData = await MetaLeadAdsService.fetchLeadData(leadgenId);

  // Deduplicate by phone
  if (formData.phoneNumber) {
    const existing = await LeadService.findByPhone(formData.phoneNumber);
    if (existing) return; // Lead already exists
  }

  const lead = await LeadService.createLead({
    source: "meta",
    name: formData.fullName,
    phone: formData.phoneNumber,
    email: formData.email,
  });

  // Assign via round-robin and set SLA
  const agentId = await RoundRobinDispatcher.assignLead(lead.id);
  if (agentId) {
    const now = new Date();
    const deadline = new Date(now.getTime() + 15 * 60_000);
    await SlaService.logAssignment(lead.id);
    NotificationService.notifyLeadAssigned(
      agentId,
      lead.id,
      lead.name,
      lead.phone,
      "meta",
      deadline.toISOString(),
    );
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
