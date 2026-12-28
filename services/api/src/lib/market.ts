import { MARKET_REFS, fetchMarketPrices } from "@dex/networks";
import { pool } from "../db.js";
import { marketCache } from "../chains.js";

/** Latest live market price per token symbol (USD) of the current chain. Filled from the database at startup, then by the refresher. */
export { marketCache };

export async function loadMarketCache() {
  const { rows } = await pool.query(`SELECT symbol, price_usd, source, updated_at FROM market_prices`);
  for (const r of rows) marketCache.set(r.symbol, { price: Number(r.price_usd), source: r.source, updatedAt: new Date(r.updated_at).getTime() });
}

/** Fetches live prices and stores them (latest + hourly history). Returns how many symbols were stored. */
export async function refreshMarketPrices(): Promise<number> {
  const m = await fetchMarketPrices();
  let n = 0;
  for (const [symbol, ref] of Object.entries(MARKET_REFS)) {
    const price = m.prices[symbol];
    if (!(price > 0)) continue;
    await pool.query(
      `INSERT INTO market_prices(symbol,label,price_usd,source,updated_at) VALUES($1,$2,$3,$4,now())
       ON CONFLICT (symbol) DO UPDATE SET label=$2, price_usd=$3, source=$4, updated_at=now()`, [symbol, ref.label, price, m.source]);
    await pool.query(
      `INSERT INTO market_price_history(symbol,bucket_start,price_usd) VALUES($1,date_trunc('hour',now()),$2)
       ON CONFLICT (symbol,bucket_start) DO UPDATE SET price_usd=$2`, [symbol, price]);
    marketCache.set(symbol, { price, source: m.source, updatedAt: Date.now() });
    n++;
  }
  await pool.query(`DELETE FROM market_price_history WHERE bucket_start < now() - interval '30 days'`);
  return n;
}

/** Polls the market every `everyMs`; a failed poll keeps the last stored prices. Returns a stop function. */
export function startMarketPrices(log: { info: (o: any, m?: string) => void; warn: (o: any, m?: string) => void }, everyMs = 60_000) {
  let stopped = false;
  const tick = async () => {
    try { const n = await refreshMarketPrices(); log.info({ symbols: n }, "market prices refreshed"); }
    catch (e: any) { log.warn({ err: String(e.message ?? e) }, "market price refresh failed (keeping last values)"); }
  };
  loadMarketCache().catch(() => {}).finally(() => { if (!stopped) void tick(); });
  const h = setInterval(() => void tick(), everyMs);
  return () => { stopped = true; clearInterval(h); };
}
