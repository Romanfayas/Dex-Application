import Fastify from "fastify";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import { ZodError } from "zod";
import { config, deployment } from "./config.js";
import { migrate, pool } from "./db.js";
import { ApiError, registerRoutes } from "./routes.js";
import { registerStream } from "./stream.js";
import { registerOrderRoutes } from "./orders.js";
import { registerFarmRoutes } from "./farms.js";
import { registerLaunchRoutes } from "./launchpad.js";
import { registerSwapRoutes } from "./swap.js";
import { registerAdminRoutes } from "./admin.js";
import { startKeeper } from "./keeper.js";

export async function buildApp() {
  const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? "info" }, trustProxy: true });

  await app.register(cors, { origin: config.corsOrigins, methods: ["GET", "POST", "DELETE", "OPTIONS"], allowedHeaders: ["content-type", "authorization"] });
  await app.register(rateLimit, { global: true, max: 600, timeWindow: "1 minute", allowList: ["/healthz", "/v1/stream"] });

  app.setErrorHandler((err: any, _req, reply) => {
    if (err instanceof ApiError) {
      return reply.status(err.status).send({ error: { code: err.code, message: err.message, ...(err.extra ?? {}) } });
    }
    if (err instanceof ZodError) {
      return reply.status(400).send({ error: { code: "bad_request", message: err.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") } });
    }
    if (err.statusCode === 429) {
      return reply.status(429).send({ error: { code: "rate_limited", message: "Too many requests, slow down" } });
    }
    app.log.error(err);
    return reply.status(err.statusCode ?? 500).send({ error: { code: "internal", message: err.statusCode && err.statusCode < 500 ? err.message : "Internal server error" } });
  });
  app.setNotFoundHandler((_req, reply) => reply.status(404).send({ error: { code: "not_found", message: "Route not found" } }));

  await registerRoutes(app);
  await registerOrderRoutes(app);
  await registerFarmRoutes(app);
  await registerLaunchRoutes(app);
  await registerSwapRoutes(app);
  await registerAdminRoutes(app);
  await registerStream(app);
  app.addHook("onClose", async () => { await pool.end(); });
  return app;
}

async function main() {
  await migrate({ info: (o, m) => console.log(m, o) });
  const app = await buildApp();
  let stopKeeper: (() => void) | null = null;
  app.addHook("onClose", async () => { stopKeeper?.(); });
  await app.listen({ port: config.port, host: config.host });
  app.log.info({ network: deployment.network, chainId: deployment.chainId }, "API ready");
  stopKeeper = startKeeper({ info: (o, m) => app.log.info(o, m), warn: (o, m) => app.log.warn(o, m) });
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
