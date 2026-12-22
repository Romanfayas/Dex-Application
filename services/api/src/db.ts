import pg from "pg";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config.js";

// Return numeric as string (never lose precision), float8 as number.
pg.types.setTypeParser(1700, (v) => v);
pg.types.setTypeParser(20, (v) => v); // bigint as string

export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10 });

export async function migrate(log: { info: (o: any, m?: string) => void }) {
  await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  const done = new Set((await pool.query(`SELECT name FROM schema_migrations`)).rows.map((r) => r.name));
  const files = readdirSync(config.migrationsDir).filter((f) => f.endsWith(".sql")).sort();
  for (const f of files) {
    if (done.has(f)) continue;
    const sql = readFileSync(join(config.migrationsDir, f), "utf8");
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      await c.query(sql);
      await c.query(`INSERT INTO schema_migrations(name) VALUES($1)`, [f]);
      await c.query("COMMIT");
      log.info({ file: f }, "migration applied");
    } catch (e) {
      await c.query("ROLLBACK");
      throw e;
    } finally {
      c.release();
    }
  }
}
