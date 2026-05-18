import { Router } from "express";
import {
  verifyWebhook,
  handleWebhookEvent,
} from "../controllers/webhookController";
import { verifyWebhookSignature } from "../middleware/metaWebhookSignature";
import { asyncHandler } from "../utils/asyncHandler";

const router = Router();

// GET /api/v1/webhooks/meta — Facebook webhook verification
router.get("/meta", verifyWebhook);

// POST /api/v1/webhooks/meta — Incoming webhook events
router.post("/meta", verifyWebhookSignature, asyncHandler(handleWebhookEvent));

export { router as webhookRoutes };
