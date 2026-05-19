import { Router } from "express";
import {
  verifyWebhook,
  handleWebhookEvent,
} from "../controllers/webhookController";
import { asyncHandler } from "../utils/asyncHandler";

const router = Router();

// GET /api/v1/webhooks/:platform — Platform webhook challenge-response
router.get("/:platform", asyncHandler(verifyWebhook));

// POST /api/v1/webhooks/:platform — Incoming webhook events
router.post("/:platform", asyncHandler(handleWebhookEvent));

export { router as webhookRoutes };
