import Fastify from "fastify";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import { ZodError } from "zod";
import { config } from "./config.js";
import { ChainError, closeChains, enabledChains, initChains, resolveChain, runOnChain } from "./chains.js";
import { basePool, migrateAll } from "./db.js";
import { envGuard } from "./envGuard.js";
import { loadMarketCache, startMarketPrices } from "./lib/market.js";
import { ApiError, registerRoutes } from "./routes.js";
import { registerStream } from "./stream.js";
import { registerOrderRoutes } from "./orders.js";
import { registerFarmRoutes } from "./farms.js";
import { registerLaunchRoutes } from "./launchpad.js";
import { registerSwapRoutes } from "./swap.js";
import { registerAdminRoutes } from "./admin.js";
import { createKeeper } from "./keeper.js";

export async function buildApp() {
  const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? "info" }, trustProxy: true });

  await app.register(cors, { origin: config.corsOrigins, methods: ["GET", "POST", "DELETE", "OPTIONS"], allowedHeaders: ["content-type", "authorization"] });
  // baseline hardening for every response; admin responses are never cached by browsers or proxies
  app.addHook("onSend", async (req, reply) => {
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("X-Frame-Options", "DENY");
    reply.header("Referrer-Policy", "no-referrer");
    if (req.url.startsWith("/v1/admin")) reply.header("Cache-Control", "no-store");
  });
  await app.register(rateLimit, { global: true, max: 600, timeWindow: "1 minute", allowList: ["/healthz", "/v1/stream"] });

  // One API serves every chain of the environment. The chain comes from ?chain=<id> (or an x-chain header); with none
  // given the default chain answers. The handler then runs inside that chain's context (own database schema, RPC, wallet).
  app.addHook("onRequest", (req, _reply, done) => {
    if (req.method === "OPTIONS" || req.url.split("?")[0] === "/v1/chains") return done();
    try {
      const ref = (req.query as { chain?: string } | undefined)?.chain ?? (req.headers["x-chain"] as string | undefined);
      runOnChain(resolveChain(ref), done);
    } catch (e) { done(e as Error); }
  });

  app.setErrorHandler((err: any, _req, reply) => {
    if (err instanceof ChainError) {
      return reply.status(err.status).send({ error: { code: err.code, message: err.message } });
    }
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
  app.addHook("onClose", async () => { await closeChains(); await basePool.end(); });
  return app;
}

async function main() {
  const log = { info: (o: any, m?: string) => console.log(m ?? "", o), warn: (o: any, m?: string) => console.warn(m ?? "", o) };
  await envGuard();                                    // refuses a testnet/mainnet mix-up before anything else happens
  await initChains(log);
  if (enabledChains().length === 0) throw new Error(`No chain is usable for CHAIN_ENV=${config.chainEnv}. Deploy contracts (scripts/testnet.sh <chain> deploy) and check RPC settings.`);
  await migrateAll(log);
  const app = await buildApp();
  const stops: (() => void)[] = [];
  app.addHook("onClose", async () => { stops.forEach((f) => f()); });
  await app.listen({ port: config.port, host: config.host });
  const alog = { info: (o: any, m?: string) => app.log.info(o, m), warn: (o: any, m?: string) => app.log.warn(o, m) };
  app.log.info({ env: config.chainEnv, chains: enabledChains().map((c) => c.id) }, "API ready");
  // background jobs run once per chain, each inside its own chain context
  for (const chain of enabledChains()) {
    await runOnChain(chain, async () => {
      if (config.marketPrices) stops.push(startMarketPrices({ info: (o, m) => app.log.info({ chain: chain.id, ...o }, m), warn: (o, m) => app.log.warn({ chain: chain.id, ...o }, m) }, config.marketPriceEveryMs));
      else await loadMarketCache().catch(() => {});
      chain.keeper = createKeeper(chain);
      const stop = chain.keeper.start(alog);
      if (stop) stops.push(stop);
    });
  }
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
