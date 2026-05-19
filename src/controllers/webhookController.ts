import { Request, Response } from "express";
import { logger } from "../config/logger";
import { sendSuccess, sendError } from "../utils/response";
import { ProviderRegistry } from "../providers/ProviderRegistry";
import type { PlatformType } from "../providers/SocialMediaProvider";
import type { PlatformWebhookEvent } from "../providers/dto/PlatformWebhookEvent";

export async function verifyWebhook(req: Request, res: Response): Promise<void> {
  const platform = req.params.platform as PlatformType;

  let provider;
  try {
    provider = ProviderRegistry.getProvider(platform);
  } catch {
    sendError(res, 400, "UNSUPPORTED_PLATFORM", `Unsupported platform: ${platform}`);
    return;
  }

  const result = await provider.handleChallengeResponse(
    req.query as Record<string, string | undefined>
  );

  if (result.accepted && result.challengeResponse !== undefined) {
    logger.info({ platform }, "Webhook challenge verified");
    res.status(result.statusCode).send(result.challengeResponse);
    return;
  }

  logger.warn({ platform }, "Webhook challenge verification failed");
  sendError(res, result.statusCode, "VERIFICATION_FAILED", "Webhook verification failed");
}

export async function handleWebhookEvent(
  req: Request,
  res: Response,
): Promise<void> {
  const platform = req.params.platform as PlatformType;

  let provider;
  try {
    provider = ProviderRegistry.getProvider(platform);
  } catch {
    sendError(res, 400, "UNSUPPORTED_PLATFORM", `Unsupported platform: ${platform}`);
    return;
  }

  // Verify webhook signature
  const rawBody = (req as any).rawBody ?? Buffer.from(JSON.stringify(req.body));
  const headers = req.headers as Record<string, string | string[] | undefined>;

  const sigResult = await provider.verifyWebhookSignature(rawBody, headers);

  if (!sigResult.verified) {
    logger.warn({ platform, reason: sigResult.reason }, "Webhook signature verification failed");
    sendError(res, 401, "INVALID_SIGNATURE", sigResult.reason ?? "Signature verification failed");
    return;
  }

  logger.debug({ platform }, "Webhook signature verified");

  // Acknowledge immediately — processing happens in background
  sendSuccess(res, { received: true }, 200);

  // Parse events and enqueue
  const events = await provider.parseWebhookEvents(sigResult.payload);

  for (const event of events) {
    await enqueueEvent(platform, event);
  }
}

async function enqueueEvent(
  platform: PlatformType,
  event: PlatformWebhookEvent,
): Promise<void> {
  try {
    const { getRedis } = await import("../config/redis");
    const redis = getRedis();
    const queuePayload = JSON.stringify({
      platform,
      event,
      receivedAt: new Date().toISOString(),
    });
    await redis.lpush("webhook:queue", queuePayload);
    logger.debug({ platform, kind: event.kind }, "Event enqueued to Redis");
  } catch (err) {
    logger.error({ err, platform, kind: event.kind }, "Failed to enqueue webhook event");
  }
}
