import type { FastifyInstance } from "fastify";
import pg from "pg";
import { config } from "./config.js";

// Server-Sent Events: relays Postgres NOTIFY('dex_events') emitted by the Go indexer to browsers.
export async function registerStream(app: FastifyInstance) {
  const clients = new Set<(chunk: string) => void>();
  let closing = false;

  async function listen() {
    const c = new pg.Client({ connectionString: config.databaseUrl });
    c.on("error", () => retry());
    c.on("end", () => retry());
    c.on("notification", (m) => {
      const msg = `event: indexed\ndata: ${m.payload ?? "{}"}\n\n`;
      for (const send of clients) send(msg);
    });
    try {
      await c.connect();
      await c.query("LISTEN dex_events");
    } catch { retry(); }
    app.addHook("onClose", async () => { closing = true; await c.end().catch(() => undefined); });
  }
  let retrying = false;
  function retry() {
    if (closing || retrying) return;
    retrying = true;
    setTimeout(() => { retrying = false; listen().catch(() => retry()); }, 2000);
  }
  await listen();

  app.get("/v1/stream", (req, reply) => {
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "Access-Control-Allow-Origin": (req.headers.origin as string) ?? "*",
    });
    res.write(`event: hello\ndata: {}\n\n`);
    const send = (chunk: string) => res.write(chunk);
    clients.add(send);
    const ping = setInterval(() => res.write(`: ping\n\n`), 15_000);
    req.raw.on("close", () => { clearInterval(ping); clients.delete(send); });
  });
}
