import express from "express";
import cors from "cors";
import helmet from "helmet";
import { webhookRoutes } from "./routes/webhook";
import { leadRoutes } from "./routes/lead";
import { agentRoutes } from "./routes/agent";
import { slaRoutes } from "./routes/sla";
import { dashboardRoutes } from "./routes/dashboard";
import { errorHandler } from "./middleware/errorHandler";

export function createApp() {
  const app = express();

  app.use(helmet());
  app.use(cors());

  // Capture raw body for webhook signature verification
  app.use(
    express.json({
      verify: (req, _res, buf) => {
        (req as any).rawBody = buf.toString();
      },
    }),
  );

  // Routes
  app.use("/api/v1/webhooks", webhookRoutes);
  app.use("/api/v1/leads", leadRoutes);
  app.use("/api/v1/agents", agentRoutes);
  app.use("/api/v1/sla", slaRoutes);
  app.use("/api/v1/dashboard", dashboardRoutes);

  // Health check
  app.get("/api/v1/health", (_req, res) => {
    res.json({ status: "ok", timestamp: new Date().toISOString() });
  });

  // Error handler
  app.use(errorHandler);

  return app;
}
