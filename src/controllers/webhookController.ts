import { Request, Response } from "express";
import { config } from "../config";
import { logger } from "../config/logger";
import { sendSuccess, sendError } from "../utils/response";

export function verifyWebhook(req: Request, res: Response): void {
  const mode = req.query["hub.mode"] as string | undefined;
  const token = req.query["hub.verify_token"] as string | undefined;
  const challenge = req.query["hub.challenge"] as string | undefined;

  if (mode === "subscribe" && token === config.meta.verifyToken && challenge) {
    logger.info("Webhook verified successfully");
    res.status(200).send(challenge);
    return;
  }

  logger.warn({ mode, token }, "Webhook verification failed");
  sendError(res, 403, "VERIFICATION_FAILED", "Webhook verification failed");
}

export async function handleWebhookEvent(
  req: Request,
  res: Response,
): Promise<void> {
  const body = req.body;

  logger.debug({ body }, "Webhook event received");

  // Acknowledge immediately — processing happens in background
  sendSuccess(res, { received: true }, 200);

  const entry = body?.entry?.[0];

  if (!entry) {
    logger.warn("Webhook event missing entry");
    return;
  }

  // Handle messaging events
  if (entry.messaging) {
    for (const event of entry.messaging) {
      await enqueueEvent("messaging", event);
    }
  }

  // Handle leadgen events
  if (entry.changes) {
    for (const change of entry.changes) {
      if (change.field === "leadgen") {
        await enqueueEvent("leadgen", change.value);
      }
    }
  }
}

async function enqueueEvent(
  type: "messaging" | "leadgen",
  payload: unknown,
): Promise<void> {
  try {
    const { getRedis } = await import("../config/redis");
    const redis = getRedis();
    const event = JSON.stringify({
      type,
      payload,
      receivedAt: new Date().toISOString(),
    });
    await redis.lpush("webhook:queue", event);
    logger.debug({ type }, "Event enqueued to Redis");
  } catch (err) {
    logger.error({ err, type }, "Failed to enqueue webhook event");
  }
}
