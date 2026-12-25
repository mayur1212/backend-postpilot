import express from "express";
import cors from "cors";
import helmet from "helmet";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import { authRoutes } from "./routes/authRoutes.js";
import { userRoutes } from "./routes/userRoutes.js";
import { businessRoutes } from "./routes/businessRoutes.js";
import { postRoutes } from "./routes/postRoutes.js";
import { aiRoutes, mediaRoutes } from "./routes/aiRoutes.js";
import { scheduleRoutes } from "./routes/scheduleRoutes.js";
import { dashboardRoutes, feedRoutes } from "./routes/dashboardRoutes.js";
import { requireAuth } from "./middleware/authMiddleware.js";
import { handleError, unknownRoute } from "./middleware/errorMiddleware.js";
import { createCloudflareAI } from "./services/cloudflareAI.js";
import { createAI } from "./services/openaiService.js";
import { createImageStorage } from "./services/imageStorage.js";
import { HttpError, send } from "./utils/http.js";

function limiter(limit, windowMs, keyGenerator) {
  const getKey = keyGenerator || ((req) => ipKeyGenerator(
    req.get("x-nf-client-connection-ip") || req.ip || req.socket.remoteAddress || "unknown",
  ));
  return rateLimit({
    limit, windowMs, standardHeaders: "draft-8", legacyHeaders: false, keyGenerator: getKey,
    handler: (_req, _res, next) => next(new HttpError(429, "RATE_LIMIT", "Too many requests. Try again in a moment.")),
  });
}

export function createApp({
  db, config, ai = config.aiProvider === "cloudflare" ? createCloudflareAI(config) : createAI(config),
  storage = createImageStorage(config), imageJobs = null,
}) {
  const app = express();
  Object.assign(app.locals, { db, config, ai, storage, imageJobs });
  app.disable("x-powered-by");
  app.set("trust proxy", config.trustProxy);
  app.use(helmet());
  app.use(cors({
    origin: (origin, done) => done(null, Boolean(origin && config.origins.includes(origin))),
    credentials: true,
    methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-PostPilot-Client"],
  }));
  app.use(express.json({ limit: "64kb" }));

  app.get("/", (_req, res) => send(res, { service: "PostPilot AI" }));
  app.get("/api/health", async (_req, res) => {
    try {
      await db.query("SELECT 1 FROM posts LIMIT 0");
      const storageCheck = storage.check ? await storage.check() : { ok: true };
      if (!storageCheck.ok) return res.status(503).json({ data: { status: "degraded", database: "ok", storage: storageCheck.reason } });
      return send(res, { status: "ok", database: "ok", storage: "ok" });
    } catch {
      return res.status(503).json({ data: { status: "degraded", database: "unavailable" } });
    }
  });
  app.use("/api", (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  }, limiter(300, 60000));
  app.use("/api/auth", authRoutes(limiter(20, 15 * 60000)));
  const api = express.Router();
  api.use(requireAuth);
  api.use("/users", userRoutes);
  api.use("/business", businessRoutes);
  api.use("/posts", postRoutes);
  api.use("/ai", limiter(10, 60000, (req) => req.auth.user.id), aiRoutes);
  api.use("/media", mediaRoutes);
  api.use("/schedules", scheduleRoutes);
  api.use("/dashboard", dashboardRoutes);
  api.use("/published-posts", feedRoutes);
  app.use("/api", api);
  app.use(unknownRoute);
  app.use(handleError);
  return app;
}
