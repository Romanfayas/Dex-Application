import pg from "pg";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config.js";
import { currentChain, enabledChains, type Chain } from "./chains.js";

// Return numeric as string (never lose precision), float8 as number.
pg.types.setTypeParser(1700, (v) => v);
pg.types.setTypeParser(20, (v) => v); // bigint as string

/** Connection to the shared (public) schema: environment marker and anything not tied to one chain. */
export const basePool = new pg.Pool({ connectionString: config.databaseUrl, max: 4 });

/** The current chain's own connection (its schema is first on the search_path), so existing queries stay unqualified. */
export const pool = new Proxy({} as pg.Pool, {
  get(_t, key) { const p = currentChain().pool; const v = Reflect.get(p, key); return typeof v === "function" ? v.bind(p) : v; },
});

type Log = { info: (o: any, m?: string) => void };

/** Creates the chain's schema if needed and applies any migrations it has not seen yet. */
export async function migrateChain(chain: Chain, log: Log) {
  await basePool.query(`CREATE SCHEMA IF NOT EXISTS "${chain.schema}"`);
  const p = chain.pool;
  await p.query(`CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  const done = new Set((await p.query(`SELECT name FROM schema_migrations`)).rows.map((r) => r.name));
  const files = readdirSync(config.migrationsDir).filter((f) => f.endsWith(".sql")).sort();
  for (const f of files) {
    if (done.has(f)) continue;
    const sql = readFileSync(join(config.migrationsDir, f), "utf8");
    const c = await p.connect();
    try {
      await c.query("BEGIN");
      await c.query(sql);
      await c.query(`INSERT INTO schema_migrations(name) VALUES($1)`, [f]);
      await c.query("COMMIT");
      log.info({ chain: chain.id, file: f }, "migration applied");
    } catch (e) {
      await c.query("ROLLBACK");
      throw e;
    } finally {
      c.release();
    }
  }
}

export async function migrateAll(log: Log) {
  for (const c of enabledChains()) await migrateChain(c, log);
}
