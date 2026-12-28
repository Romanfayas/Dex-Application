import { config } from "./config.js";
import { basePool } from "./db.js";

/**
 * Refuses to start when the environment and the database do not belong together, so a testnet build can never
 * write into a mainnet database (or the other way round):
 *   - CHAIN_ENV=mainnet needs ALLOW_MAINNET=true, an explicit opt-in.
 *   - The database carries a `chain_env` marker the first time the app runs; after that it must match CHAIN_ENV.
 */
export async function envGuard() {
  if (config.chainEnv === "mainnet" && !config.allowMainnet) {
    throw new Error("CHAIN_ENV=mainnet requires ALLOW_MAINNET=true. Use a separate database, a KEEPER_PRIVATE_KEY from your key manager and audited contracts.");
  }
  await basePool.query(`CREATE TABLE IF NOT EXISTS public.app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  const r = await basePool.query(`SELECT value FROM public.app_meta WHERE key='chain_env'`);
  if (r.rowCount === 0) {
    await basePool.query(`INSERT INTO public.app_meta(key,value) VALUES ('chain_env',$1) ON CONFLICT DO NOTHING`, [config.chainEnv]);
    return;
  }
  if (r.rows[0].value !== config.chainEnv) {
    throw new Error(`Environment mismatch: this database is marked '${r.rows[0].value}' but CHAIN_ENV='${config.chainEnv}'. Use a separate database per environment.`);
  }
}
