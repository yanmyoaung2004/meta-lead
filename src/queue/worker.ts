import { getRedis } from "../config/redis";
import { logger } from "../config/logger";
import { config } from "../config";
import { IdempotencyService } from "../services/IdempotencyService";
import { LeadService } from "../services/LeadService";
import { RoundRobinDispatcher } from "../services/RoundRobinDispatcher";
import { SlaService } from "../services/SlaService";
import { NotificationService } from "../services/NotificationService";
import { MuterService } from "../services/MuterService";
import { ProviderRegistry } from "../providers/ProviderRegistry";
import { generateIdempotencyKey } from "../providers/IdempotencyKeyFactory";
import type { PlatformType } from "../providers/SocialMediaProvider";
import type { PlatformWebhookEvent } from "../providers/dto/PlatformWebhookEvent";
import type { AuthTokenDTO } from "../providers/dto/AuthTokenDTO";

interface QueueEvent {
  platform: PlatformType;
  event: PlatformWebhookEvent;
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

        const parsed: QueueEvent = JSON.parse(raw);
        await processEvent(parsed.platform, parsed.event);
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

async function processEvent(
  platform: PlatformType,
  event: PlatformWebhookEvent,
): Promise<void> {
  const eventId = generateIdempotencyKey(event);

  const isNew = await IdempotencyService.isNewEvent(eventId);
  if (!isNew) {
    logger.debug({ eventId, kind: event.kind }, "Skipping duplicate event");
    return;
  }

  try {
    switch (event.kind) {
      case "inbound_message":
        await handleInboundMessage(platform, event);
        break;
      case "lead_form":
        await handleLeadForm(platform, event);
        break;
      case "delivery_receipt":
        logger.debug({ eventId, platform }, "Delivery receipt ignored");
        break;
      case "read_receipt":
        logger.debug({ eventId, platform }, "Read receipt ignored");
        break;
      case "echo":
        logger.debug({ eventId, platform }, "Echo event ignored");
        break;
    }
    logger.info({ eventId, kind: event.kind, platform }, "Event processed successfully");
  } catch (err) {
    logger.error({ err, eventId, kind: event.kind, platform }, "Event processing failed");
    throw err;
  }
}

async function handleInboundMessage(
  platform: PlatformType,
  event: PlatformWebhookEvent & { kind: "inbound_message" },
): Promise<void> {
  const msg = event.message;
  const senderId = msg.senderId;

  if (!senderId || !msg.text) {
    logger.warn({ platform, msg }, "Inbound message missing sender or content");
    return;
  }

  const existing = await LeadService.findByPlatformExternalId(platform, senderId);
  const isNew = !existing;

  const leadId =
    existing?.id ??
    (
      await LeadService.createLead({
        source: platform as any,
        platform,
        externalLeadId: senderId,
        platformConversationId: msg.conversationId,
      })
    ).id;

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
        platform,
        deadline.toISOString(),
      );
    }

    const isMuted = await MuterService.shouldSuppressAutomation(leadId);
    if (!isMuted) {
      try {
        const provider = ProviderRegistry.getProvider(platform);
        const token = getDefaultToken(platform);
        await provider.sendMessage(senderId, {
          idempotencyKey: `welcome-${leadId}`,
          text: 'Hi! Thanks for reaching out to us. An Admissions Officer has been assigned to help you with the diploma fees and will message you shortly.',
          media: [],
          messageType: "direct",
          priority: "standard",
        }, token);
      } catch (err) {
        logger.error({ err, platform, leadId }, "Failed to send welcome message");
      }
    }
  }

  await LeadService.addMessage(leadId, {
    messageId: msg.messageId,
    content: msg.text,
    contentType: "text",
    direction: "inbound",
  });
}

async function handleLeadForm(
  platform: PlatformType,
  event: PlatformWebhookEvent & { kind: "lead_form" },
): Promise<void> {
  const form = event.form;

  try {
    const provider = ProviderRegistry.getProvider(platform);
    const token = getDefaultToken(platform);
    const resolvedForm = await provider.fetchLeadFormData(form.leadFormRef, token);

    if (resolvedForm.phoneNumber) {
      const existing = await LeadService.findByPlatformPhone(platform, resolvedForm.phoneNumber);
      if (existing) return;
    }

    const lead = await LeadService.createLead({
      source: platform as any,
      platform,
      name: resolvedForm.fullName ?? undefined,
      phone: resolvedForm.phoneNumber ?? undefined,
      email: resolvedForm.email ?? undefined,
    });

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
        platform,
        deadline.toISOString(),
      );
    }
  } catch (err) {
    logger.error({ err, platform, leadFormRef: form.leadFormRef }, "Lead form processing failed");
  }
}

function getDefaultToken(platform: PlatformType): AuthTokenDTO {
  const accessToken =
    platform === "meta"
      ? config.meta.pageAccessToken
      : platform === "tiktok"
        ? config.tiktok.accessToken ?? ""
        : config.linkedin.accessToken ?? "";

  return {
    accessToken,
    tokenType: "Bearer",
    refreshToken: null,
    expiresAt: null,
    scopes: [],
    platformActorId: "",
    rawResponse: {},
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
