import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { pool } from "./db.js";
import { config } from "./config.js";
import { adminAddresses, allSlots, defaultChain, deployment, faucet, forEachChain, net, publicClient } from "./chains.js";
import { isAddress, num, tokenJson } from "./lib/format.js";
import { bestRoute, type PoolEdge } from "./lib/router.js";
import { assessRisk } from "./lib/risk.js";
import { marketCache } from "./lib/market.js";
import { claimAmountFor, dripPriceUsd } from "./lib/faucet.js";

class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public extra?: object) { super(message); }
}

export const addrParam = z.object({ address: z.string().refine(isAddress, "invalid address").transform((s) => s.toLowerCase()) });

export async function tokenMap() {
  const { rows } = await pool.query(`SELECT * FROM tokens`);
  return new Map<string, ReturnType<typeof tokenJson>>(rows.map((r) => [r.address, tokenJson(r)]));
}

const POOL_SELECT = `
  SELECT p.*, COALESCE(v.vol24,0) AS vol24, COALESCE(v.n24,0) AS tx24
  FROM pools p
  LEFT JOIN (SELECT pool, SUM(amount_usd) vol24, COUNT(*) n24 FROM swaps
             WHERE block_time > now() - interval '24 hours' GROUP BY pool) v ON v.pool = p.address`;

function poolJson(r: any, tokens: Map<string, any>) {
  const vol24 = num(r.vol24), tvl = num(r.tvl_usd), fees24 = vol24 * 0.003;
  const price0 = num(r.price0);
  return {
    address: r.address as string,
    token0: tokens.get(r.token0),
    token1: tokens.get(r.token1),
    reserve0: String(r.reserve0),
    reserve1: String(r.reserve1),
    totalSupply: String(r.total_supply),
    price0,                       // token1 per token0
    price1: price0 > 0 ? 1 / price0 : 0, // token0 per token1
    tvlUsd: tvl,
    volume24hUsd: vol24,
    fees24hUsd: fees24,
    volumeUsdTotal: num(r.volume_usd),
    txCount: Number(r.tx_count),
    tx24h: Number(r.tx24),
    apr: tvl > 0 ? (fees24 * 365 / tvl) * 100 : 0,
    createdAt: r.created_at,
  };
}

export async function registerRoutes(app: FastifyInstance) {
  // ------------------------------------------------------------------ health / config
  // Health of the chain this request is about (db, rpc, indexer). Used for the top-level fields of /healthz and per chain below.
  const chainHealth = async () => {
    const t0 = Date.now();
    await pool.query("SELECT 1");
    const dbMs = Date.now() - t0;
    const st = (await pool.query(`SELECT last_block, head_block, updated_at, EXTRACT(EPOCH FROM (now() - updated_at)) * 1000 AS age_ms FROM indexer_state WHERE key='main'`)).rows[0];
    let chainBlock: number | null = null, rpcMs: number | null = null;
    try {
      const t1 = Date.now();
      chainBlock = Number(await publicClient.getBlockNumber());
      rpcMs = Date.now() - t1;
    } catch { /* rpc down */ }
    const lag = st && chainBlock !== null ? Math.max(0, chainBlock - Number(st.last_block)) : null;
    const stale = st ? Number(st.age_ms) > 30_000 : true;
    return {
      status: chainBlock === null ? "degraded" : lag !== null && lag > 20 ? "degraded" : "ok",
      db: { ok: true, ms: dbMs },
      rpc: { ok: chainBlock !== null, blockNumber: chainBlock, ms: rpcMs },
      indexer: st ? { lastBlock: Number(st.last_block), headBlock: Number(st.head_block), lagBlocks: lag, updatedAt: st.updated_at, stale } : null,
    };
  };

  // The top-level fields describe the requested chain (?chain=, default chain otherwise); `chains` summarises all of them.
  app.get("/healthz", async () => {
    const own = await chainHealth();
    const all = await forEachChain(async () => { const h = await chainHealth(); return { status: h.status, blockNumber: h.rpc.blockNumber, lagBlocks: h.indexer?.lagBlocks ?? null, stale: h.indexer?.stale ?? true }; });
    const chains = [
      ...all.map((r) => ({ id: r.chain.id, enabled: true, ...(r.value ?? { status: "down", error: r.error }) })),
      ...allSlots().filter((s) => !s.enabled).map((s) => ({ id: s.id, enabled: false, status: "disabled", reason: s.reason })),
    ];
    const status = own.status === "ok" && chains.every((c) => !c.enabled || c.status === "ok") ? "ok" : "degraded";
    return { ...own, status, env: config.chainEnv, chain: net.id, chains };
  });

  // Every chain of this environment, enabled or not (with the reason), for the network menus and the admin console.
  app.get("/v1/chains", async () => ({
    env: config.chainEnv,
    default: defaultChain()?.id ?? null,
    chains: allSlots().map((s) => ({
      id: s.id, chainId: s.net.chainId, name: s.net.name, shortName: s.net.shortName, native: s.net.native, wrapped: s.net.wrapped,
      explorer: s.net.explorer, faucetUrl: s.net.faucetUrl, testnet: s.net.testnet, env: s.net.env,
      enabled: s.enabled, reason: s.reason ?? null,
      contracts: s.chain?.deployment.contracts ?? null,
    })),
  }));

  // what one faucet claim pays for each test token (exact amounts, so the page can show "0.021 tWBTC", not just a dollar value)
  const faucetDrips = async () => {
    const rows = (await pool.query(`SELECT address, symbol, decimals, price_usd, is_stable FROM tokens WHERE is_test ORDER BY symbol`)).rows;
    return rows.map((r: any) => {
      const price = dripPriceUsd(marketCache.get(String(r.symbol))?.price, num(r.price_usd));
      const amount = claimAmountFor(price, Number(r.decimals), r.symbol, !!r.is_stable);
      return { address: String(r.address), symbol: String(r.symbol), amount: amount.toString(), decimals: Number(r.decimals), usd: (Number(amount) / 10 ** Number(r.decimals)) * (r.is_stable ? 1 : price) };
    });
  };

  app.get("/v1/config", async () => ({
    env: config.chainEnv,
    network: deployment.network,
    networkInfo: { id: net.id, name: net.name, shortName: net.shortName, chainId: net.chainId, native: net.native, wrapped: net.wrapped, explorer: net.explorer, faucetUrl: net.faucetUrl, testnet: net.testnet },
    chainId: deployment.chainId,
    contracts: deployment.contracts,
    deployBlock: deployment.deployBlock,
    limitOrderBook: deployment.contracts.limitOrderBook ?? null,
    dcaVault: deployment.contracts.dcaVault ?? null,
    farm: deployment.contracts.farm ?? null,
    admins: adminAddresses(),
    adminAuth: { password: Object.keys(config.adminUsers).length > 0, googleClientId: config.googleClientId || null },
    launchpad: deployment.contracts.launchpad ?? null,
    keeper: { enabled: config.keeperEnabled && !!config.keeperKey && !!(deployment.contracts.limitOrderBook || deployment.contracts.dcaVault), intervalMs: config.keeperIntervalMs },
    faucet: { enabled: config.faucetEnabled && !!faucet.address, usdPerClaim: config.faucetUsdPerClaim, cooldownSec: config.faucetCooldownSec, ethAmount: faucet.ethAmount, drips: await faucetDrips() },
  }));

  // ------------------------------------------------------------------ tokens
  const TOKEN_SQL = `
    SELECT t.*,
      COALESCE((SELECT SUM(CASE WHEN p.token0=t.address THEN p.reserve0 ELSE p.reserve1 END / power(10::numeric, t.decimals))::float8 * t.price_usd
                FROM pools p WHERE p.token0=t.address OR p.token1=t.address),0) AS tvl,
      COALESCE((SELECT SUM(s.amount_usd) FROM swaps s JOIN pools p ON p.address=s.pool
                WHERE (p.token0=t.address OR p.token1=t.address) AND s.block_time > now() - interval '24 hours'),0) AS vol24,
      COALESCE((SELECT price_usd FROM token_prices WHERE token=t.address AND bucket_start <= now() - interval '24 hours' ORDER BY bucket_start DESC LIMIT 1),
               (SELECT price_usd FROM token_prices WHERE token=t.address ORDER BY bucket_start ASC LIMIT 1)) AS price24,
      COALESCE((SELECT COUNT(*) FROM swaps s JOIN pools p ON p.address=s.pool
                WHERE (p.token0=t.address OR p.token1=t.address) AND s.block_time > now() - interval '24 hours'),0) AS tx24,
      (SELECT COUNT(*) FROM pools p WHERE p.token0=t.address OR p.token1=t.address) AS pool_count,
      (SELECT MIN(p.created_at) FROM pools p WHERE p.token0=t.address OR p.token1=t.address) AS first_pool_at,
      (SELECT status FROM token_flags f WHERE f.token=t.address) AS flag_status,
      (SELECT reason FROM token_flags f WHERE f.token=t.address) AS flag_reason
    FROM tokens t`;

  const tokenWithStats = (r: any) => {
    const price = num(r.price_usd), p24 = r.price24 === null ? null : num(r.price24);
    const base = { ...tokenJson(r), tvlUsd: num(r.tvl), volume24hUsd: num(r.vol24), tx24h: Number(r.tx24), priceChange24h: p24 && p24 > 0 ? ((price - p24) / p24) * 100 : 0 };
    const firstPoolAt = r.first_pool_at ?? null;
    const flag = r.flag_status ? { status: r.flag_status as string, reason: (r.flag_reason as string) ?? "" } : null;
    const mk = marketCache.get(String(r.symbol));
    const marketPriceUsd = mk ? mk.price : null;      // live price of the real asset this token follows (null if none)
    return { ...base, marketPriceUsd, poolCount: Number(r.pool_count), firstPoolAt, flag, risk: assessRisk({ ...base, isTest: base.isTest || (net.testnet && String(r.address).toLowerCase() === deployment.contracts.weth.toLowerCase()), poolCount: Number(r.pool_count), firstPoolAt, adminFlag: flag }) };
  };

  app.get("/v1/tokens", async () => {
    const { rows } = await pool.query(`${TOKEN_SQL} ORDER BY tvl DESC`);
    return { tokens: rows.map(tokenWithStats).filter((t) => t.flag?.status !== "hidden") };   // hidden tokens are delisted
  });

  // Live market prices next to what the pools say, so a client can see the exchange follows the real market.
  app.get("/v1/market", async () => {
    const tk = new Map((await pool.query(`SELECT symbol, price_usd FROM tokens`)).rows.map((r) => [r.symbol as string, num(r.price_usd)]));
    const { rows } = await pool.query(`SELECT symbol, label, price_usd, source, updated_at FROM market_prices ORDER BY symbol`);
    return {
      enabled: config.marketPrices,
      prices: rows.filter((r) => tk.has(r.symbol)).map((r) => {
        const market = Number(r.price_usd), poolPrice = tk.get(r.symbol) ?? null;
        return { symbol: r.symbol, asset: r.label, marketUsd: market, poolUsd: poolPrice, deviationPct: poolPrice && market > 0 ? ((poolPrice - market) / market) * 100 : null, source: r.source, updatedAt: r.updated_at };
      }),
    };
  });

  // Discovery tabs (Jupiter/1inch style). Stablecoins never "trend" or "gain": their price is pinned.
  app.get("/v1/discover", async (req) => {
    const { tab, limit } = z.object({
      tab: z.enum(["trending", "new", "gainers", "losers", "volume"]).default("trending"),
      limit: z.coerce.number().int().min(1).max(50).default(20),
    }).parse(req.query);
    const all = (await pool.query(TOKEN_SQL)).rows.map(tokenWithStats).filter((t) => t.flag?.status !== "hidden");
    const nonStable = all.filter((t) => !t.isStable);
    const byDesc = <T,>(f: (t: any) => number) => (a: T, b: T) => f(b) - f(a);
    const lists: Record<string, any[]> = {
      trending: [...nonStable].sort((a, b) => b.tx24h - a.tx24h || b.volume24hUsd - a.volume24hUsd),
      new: [...all].sort((a, b) => new Date(b.firstPoolAt ?? 0).getTime() - new Date(a.firstPoolAt ?? 0).getTime()),
      gainers: [...nonStable].sort(byDesc((t) => t.priceChange24h)),
      losers: [...nonStable].sort((a, b) => a.priceChange24h - b.priceChange24h),
      volume: [...all].sort(byDesc((t) => t.volume24hUsd)),
    };
    return { tab, tokens: lists[tab].slice(0, limit) };
  });

  app.get("/v1/tokens/:address", async (req) => {
    const { address } = addrParam.parse(req.params);
    const { rows } = await pool.query(`${TOKEN_SQL} WHERE t.address=$1`, [address]);
    if (!rows[0]) throw new ApiError(404, "not_found", "Token not found");
    const tokens = await tokenMap();
    const pools = (await pool.query(`${POOL_SELECT} WHERE p.token0=$1 OR p.token1=$1 ORDER BY p.tvl_usd DESC`, [address])).rows.map((r) => poolJson(r, tokens));
    return { token: tokenWithStats(rows[0]), pools };
  });

  app.get("/v1/tokens/:address/prices", async (req) => {
    const { address } = addrParam.parse(req.params);
    const { days } = z.object({ days: z.coerce.number().int().min(1).max(90).default(7) }).parse(req.query);
    const { rows } = await pool.query(
      `SELECT extract(epoch from bucket_start)::bigint AS t, price_usd FROM token_prices
       WHERE token=$1 AND bucket_start > now() - ($2 || ' days')::interval ORDER BY bucket_start`, [address, days]);
    const tk = (await pool.query(`SELECT is_stable, price_usd FROM tokens WHERE address=$1`, [address])).rows[0];
    if (!tk) throw new ApiError(404, "not_found", "Token not found");
    const points = rows.map((r) => ({ time: Number(r.t), price: num(r.price_usd) }));
    if (tk.is_stable && points.length === 0) points.push({ time: Math.floor(Date.now() / 1000), price: 1 });
    return { points };
  });

  // ------------------------------------------------------------------ pools
  app.get("/v1/pools", async (req) => {
    const q = z.object({
      sort: z.enum(["tvl", "volume", "apr", "created"]).default("tvl"),
      search: z.string().max(40).optional(),
      limit: z.coerce.number().int().min(1).max(200).default(50),
      offset: z.coerce.number().int().min(0).default(0),
    }).parse(req.query);
    const tokens = await tokenMap();
    let rows = (await pool.query(`${POOL_SELECT}`)).rows.map((r) => poolJson(r, tokens));
    if (q.search) {
      const s = q.search.toLowerCase();
      rows = rows.filter((p) => `${p.token0.symbol}${p.token1.symbol}${p.token0.name}${p.token1.name}${p.address}`.toLowerCase().includes(s));
    }
    const key = { tvl: "tvlUsd", volume: "volume24hUsd", apr: "apr", created: "createdAt" }[q.sort] as keyof (typeof rows)[number];
    rows.sort((a, b) => (a[key] < b[key] ? 1 : a[key] > b[key] ? -1 : 0));
    return { total: rows.length, pools: rows.slice(q.offset, q.offset + q.limit) };
  });

  app.get("/v1/pools/:address", async (req) => {
    const { address } = addrParam.parse(req.params);
    const r = (await pool.query(`${POOL_SELECT} WHERE p.address=$1`, [address])).rows[0];
    if (!r) throw new ApiError(404, "not_found", "Pool not found");
    const w = (await pool.query(`SELECT COALESCE(SUM(amount_usd),0) v FROM swaps WHERE pool=$1 AND block_time > now() - interval '7 days'`, [address])).rows[0];
    // 24h price change from candles
    const c = (await pool.query(
      `SELECT close FROM candles WHERE pool=$1 AND interval='1h' AND bucket_start <= now() - interval '24 hours' ORDER BY bucket_start DESC LIMIT 1`, [address])).rows[0];
    const j = poolJson(r, await tokenMap());
    const change = c && num(c.close) > 0 ? ((j.price0 - num(c.close)) / num(c.close)) * 100 : 0;
    return { pool: { ...j, volume7dUsd: num(w.v), priceChange24h: change } };
  });

  app.get("/v1/pools/:address/candles", async (req) => {
    const { address } = addrParam.parse(req.params);
    const q = z.object({
      interval: z.enum(["15m", "1h", "1d"]).default("1h"),
      limit: z.coerce.number().int().min(1).max(2000).default(500),
      invert: z.enum(["true", "false"]).default("false"),
    }).parse(req.query);
    const step = { "15m": 900, "1h": 3600, "1d": 86400 }[q.interval];
    const { rows } = await pool.query(
      `SELECT extract(epoch from bucket_start)::bigint t, open, high, low, close, volume_usd
       FROM candles WHERE pool=$1 AND interval=$2 ORDER BY bucket_start DESC LIMIT $3`, [address, q.interval, q.limit]);
    rows.reverse();
    const inv = q.invert === "true";
    const f = (v: number) => (inv ? (v > 0 ? 1 / v : 0) : v);
    const out: any[] = [];
    for (const r of rows) {
      const t = Number(r.t);
      const last = out[out.length - 1];
      // forward-fill empty buckets so the chart is continuous
      if (last) for (let gt = last.time + step; gt < t && out.length < q.limit * 2; gt += step) {
        out.push({ time: gt, open: last.close, high: last.close, low: last.close, close: last.close, volumeUsd: 0 });
      }
      const [o, h, l, c] = [f(num(r.open)), f(num(r.high)), f(num(r.low)), f(num(r.close))];
      out.push({ time: t, open: o, high: inv ? l : h, low: inv ? h : l, close: c, volumeUsd: num(r.volume_usd) });
    }
    return { interval: q.interval, candles: out };
  });

  app.get("/v1/pools/:address/transactions", async (req) => {
    const { address } = addrParam.parse(req.params);
    const { limit } = z.object({ limit: z.coerce.number().int().min(1).max(100).default(25) }).parse(req.query);
    const tokens = await tokenMap();
    const p = (await pool.query(`SELECT token0, token1 FROM pools WHERE address=$1`, [address])).rows[0];
    if (!p) throw new ApiError(404, "not_found", "Pool not found");
    const { rows } = await pool.query(
      `(SELECT 'swap' AS type, tx_hash, log_index, account, amount0_in, amount1_in, amount0_out, amount1_out, NULL::numeric a0, NULL::numeric a1, amount_usd, block_time FROM swaps WHERE pool=$1 ORDER BY block_time DESC, log_index DESC LIMIT $2)
       UNION ALL
       (SELECT kind, tx_hash, log_index, account, NULL, NULL, NULL, NULL, amount0, amount1, amount_usd, block_time FROM liquidity_events WHERE pool=$1 ORDER BY block_time DESC, log_index DESC LIMIT $2)
       ORDER BY block_time DESC, log_index DESC LIMIT $2`, [address, limit]);
    return {
      token0: tokens.get(p.token0), token1: tokens.get(p.token1),
      transactions: rows.map((r) => ({
        type: r.type === "swap" ? "swap" : r.type === "mint" ? "add" : "remove",
        txHash: r.tx_hash, account: r.account, time: r.block_time, usd: num(r.amount_usd),
        amount0: r.type === "swap" ? (r.amount0_in !== "0" ? r.amount0_in : r.amount0_out) : r.a0,
        amount1: r.type === "swap" ? (r.amount1_in !== "0" ? r.amount1_in : r.amount1_out) : r.a1,
        direction: r.type === "swap" ? (r.amount0_in !== "0" ? "0to1" : "1to0") : null,
      })),
    };
  });

  // ------------------------------------------------------------------ global stats
  app.get("/v1/stats/global", async () => {
    const s = (await pool.query(`
      SELECT (SELECT COALESCE(SUM(tvl_usd),0) FROM pools) tvl,
             (SELECT COALESCE(SUM(amount_usd),0) FROM swaps WHERE block_time > now() - interval '24 hours') vol24,
             (SELECT COUNT(*) FROM swaps WHERE block_time > now() - interval '24 hours') tx24,
             (SELECT COALESCE(SUM(amount_usd),0) FROM swaps) vol_total,
             (SELECT COUNT(*) FROM pools) pools, (SELECT COUNT(*) FROM tokens) tokens,
             (SELECT COUNT(DISTINCT account) FROM swaps) traders`)).rows[0];
    const vol = (await pool.query(`
      SELECT to_char(d,'YYYY-MM-DD') AS day, COALESCE(SUM(s.amount_usd),0) v
      FROM generate_series(current_date - 13, current_date, interval '1 day') d
      LEFT JOIN swaps s ON s.block_time >= d AND s.block_time < d + interval '1 day'
      GROUP BY d ORDER BY d`)).rows;
    const tvl = (await pool.query(`
      SELECT to_char(d,'YYYY-MM-DD') AS day, COALESCE(SUM(l.tvl_usd),0) v
      FROM generate_series(current_date - 13, current_date, interval '1 day') d
      CROSS JOIN pools p
      LEFT JOIN LATERAL (SELECT tvl_usd FROM pool_day_data WHERE pool=p.address AND day <= d::date ORDER BY day DESC LIMIT 1) l ON true
      GROUP BY d ORDER BY d`)).rows;
    return {
      tvlUsd: num(s.tvl), volume24hUsd: num(s.vol24), fees24hUsd: num(s.vol24) * 0.003, volumeTotalUsd: num(s.vol_total),
      tx24h: Number(s.tx24), poolCount: Number(s.pools), tokenCount: Number(s.tokens), traders: Number(s.traders),
      volumeSeries: vol.map((r) => ({ day: String(r.day), value: num(r.v) })),
      tvlSeries: tvl.map((r) => ({ day: String(r.day), value: num(r.v) })),
    };
  });

  // ------------------------------------------------------------------ accounts
  app.get("/v1/accounts/:address/history", async (req) => {
    const { address } = addrParam.parse(req.params);
    const { limit } = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) }).parse(req.query);
    const tokens = await tokenMap();
    const pools = new Map((await pool.query(`SELECT address, token0, token1 FROM pools`)).rows.map((r) => [r.address, r]));
    const swaps = (await pool.query(`SELECT * FROM swaps WHERE account=$1 ORDER BY block_time DESC, log_index DESC LIMIT $2`, [address, limit * 4])).rows;
    const liq = (await pool.query(`SELECT * FROM liquidity_events WHERE account=$1 ORDER BY block_time DESC, log_index DESC LIMIT $2`, [address, limit])).rows;

    // Group multi-hop legs by tx: first leg gives tokenIn, last leg gives tokenOut.
    const byTx = new Map<string, any[]>();
    for (const s of swaps) (byTx.get(s.tx_hash) ?? byTx.set(s.tx_hash, []).get(s.tx_hash)!).push(s);
    const items: any[] = [];
    for (const [tx, legs] of byTx) {
      legs.sort((a, b) => a.log_index - b.log_index);
      const first = legs[0], last = legs[legs.length - 1];
      const fp = pools.get(first.pool), lp = pools.get(last.pool);
      const inIs0 = first.amount0_in !== "0";
      const outIs0 = last.amount0_out !== "0";
      items.push({
        type: "swap", txHash: tx, time: first.block_time, usd: num(first.amount_usd), hops: legs.length,
        tokenIn: tokens.get(inIs0 ? fp.token0 : fp.token1), amountIn: inIs0 ? first.amount0_in : first.amount1_in,
        tokenOut: tokens.get(outIs0 ? lp.token0 : lp.token1), amountOut: outIs0 ? last.amount0_out : last.amount1_out,
      });
    }
    for (const l of liq) {
      const p = pools.get(l.pool);
      items.push({
        type: l.kind === "mint" ? "add" : "remove", txHash: l.tx_hash, time: l.block_time, usd: num(l.amount_usd),
        token0: tokens.get(p.token0), amount0: l.amount0, token1: tokens.get(p.token1), amount1: l.amount1, pool: l.pool,
      });
    }
    items.sort((a, b) => +new Date(b.time) - +new Date(a.time));
    return { items: items.slice(0, limit) };
  });

  app.get("/v1/accounts/:address/positions", async (req) => {
    const { address } = addrParam.parse(req.params);
    const tokens = await tokenMap();
    const { rows } = await pool.query(
      `SELECT l.lp_balance, p.* FROM lp_positions l JOIN pools p ON p.address=l.pool
       WHERE l.owner=$1 AND l.lp_balance > 0`, [address]);
    return {
      positions: rows.map((r) => {
        const supply = BigInt(String(r.total_supply).split(".")[0]);
        const bal = BigInt(String(r.lp_balance).split(".")[0]);
        const share = supply > 0n ? Number((bal * 1_000_000n) / supply) / 1_000_000 : 0;
        const amt = (x: string) => ((BigInt(x.split(".")[0]) * bal) / (supply || 1n)).toString();
        return {
          pool: r.address, token0: tokens.get(r.token0), token1: tokens.get(r.token1),
          lpBalance: bal.toString(), share, amount0: amt(String(r.reserve0)), amount1: amt(String(r.reserve1)),
          valueUsd: share * num(r.tvl_usd),
        };
      }),
    };
  });

  // ------------------------------------------------------------------ quote (router seam)
  app.get("/v1/quote", async (req) => {
    const q = z.object({
      tokenIn: z.string().refine(isAddress).transform((s) => s.toLowerCase()),
      tokenOut: z.string().refine(isAddress).transform((s) => s.toLowerCase()),
      amountIn: z.string().regex(/^\d+$/),
      maxHops: z.coerce.number().int().min(1).max(4).default(3),
    }).parse(req.query);
    if (q.tokenIn === q.tokenOut) throw new ApiError(400, "same_token", "tokenIn and tokenOut must differ");
    const { rows } = await pool.query(`SELECT address, token0, token1, reserve0, reserve1 FROM pools`);
    const edges: PoolEdge[] = rows.map((r) => ({ address: r.address, token0: r.token0, token1: r.token1, reserve0: BigInt(r.reserve0), reserve1: BigInt(r.reserve1) }));
    const route = bestRoute(edges, q.tokenIn, q.tokenOut, BigInt(q.amountIn), q.maxHops);
    if (!route) throw new ApiError(404, "no_route", "No route found between these tokens");
    const tokens = await tokenMap();
    return {
      tokenIn: q.tokenIn, tokenOut: q.tokenOut, amountIn: q.amountIn,
      amountOut: route.amounts[route.amounts.length - 1].toString(),
      path: route.path, pools: route.pools, symbols: route.path.map((a) => tokens.get(a)?.symbol ?? "?"),
      amounts: route.amounts.map(String), priceImpactBps: Math.round(route.priceImpactBps),
    };
  });

  // ------------------------------------------------------------------ faucet (testnet only)
  app.get("/v1/faucet/status", async (req) => {
    const { address } = addrParam.parse(req.query);
    const cd = config.faucetCooldownSec;
    const { rows } = await pool.query(
      `SELECT DISTINCT ON (token)
         token,
         amount::text AS amount,
         tx_hash,
         claimed_at,
         claimed_at + ($2 || ' seconds')::interval AS next_claim_at,
         GREATEST(0, CEIL(EXTRACT(EPOCH FROM (claimed_at + ($2 || ' seconds')::interval - now()))))::int AS retry_after_sec
       FROM faucet_claims
       WHERE address=$1 AND claimed_at > now() - ($2 || ' seconds')::interval
       ORDER BY token, claimed_at DESC`,
      [address, cd]
    );
    const claimed: Record<string, { amount: string; txHash: string | null; claimedAt: string; nextClaimAt: string; retryAfterSec: number }> = {};
    for (const r of rows) {
      claimed[String(r.token).toLowerCase()] = {
        amount: String(r.amount),
        txHash: r.tx_hash ?? null,
        claimedAt: new Date(r.claimed_at).toISOString(),
        nextClaimAt: new Date(r.next_claim_at).toISOString(),
        retryAfterSec: Number(r.retry_after_sec),
      };
    }
    return { address, cooldownSec: cd, claimed };
  });

  app.post("/v1/faucet", { config: { rateLimit: { max: config.faucetPerMin, timeWindow: "1 minute" } } }, async (req) => {
    if (!config.faucetEnabled || !faucet.address) throw new ApiError(503, "faucet_disabled", "Faucet is disabled on this network");
    const body = z.object({ address: z.string().refine(isAddress, "invalid address"), token: z.string().min(1).max(64) }).parse(req.body);
    const to = body.address.toLowerCase() as `0x${string}`;
    // the chain's own coin can be asked for by its symbol (ETH, tBNB) or as NATIVE
    const wantsNative = [net.native.symbol.toUpperCase(), "ETH", "NATIVE"].includes(body.token.toUpperCase());
    const key = wantsNative ? "ETH" : body.token.toLowerCase();

    let tokenRow: any = null;
    if (key !== "ETH") {
      tokenRow = (await pool.query(`SELECT * FROM tokens WHERE address=$1 OR lower(symbol)=$1`, [key])).rows[0];
      if (!tokenRow) throw new ApiError(404, "unknown_token", "Unknown token");
      if (!tokenRow.is_test) throw new ApiError(400, "not_mintable", `${tokenRow.symbol} cannot be minted - wrap ${net.native.symbol} instead`);
    }
    const claimKey = key === "ETH" ? "ETH" : tokenRow.address;

    const recent = (await pool.query(
      `SELECT
         claimed_at + ($3 || ' seconds')::interval AS next_claim_at,
         GREATEST(1, CEIL(EXTRACT(EPOCH FROM (claimed_at + ($3 || ' seconds')::interval - now()))))::int AS wait
       FROM faucet_claims
       WHERE address=$1 AND token=$2 AND claimed_at > now() - ($3 || ' seconds')::interval
       ORDER BY claimed_at DESC LIMIT 1`, [to, claimKey, config.faucetCooldownSec])).rows[0];
    if (recent) {
      const wait = Number(recent.wait);
      const nextClaimAt = new Date(recent.next_claim_at).toISOString();
      throw new ApiError(429, "cooldown", `Already claimed. Next claim available in ${wait}s`, { retryAfterSec: wait, nextClaimAt });
    }

    const claimId = (await pool.query(`INSERT INTO faucet_claims(address, token, amount, ip) VALUES($1,$2,0,$3) RETURNING id`, [to, claimKey, req.ip])).rows[0].id;
    try {
      let hash: string, amount: bigint, symbol: string, decimals = 18;
      if (key === "ETH") {
        hash = await faucet.sendEth(to); amount = BigInt(Math.round(Number(faucet.ethAmount) * 1e18)); symbol = net.native.symbol;
      } else {
        decimals = Number(tokenRow.decimals); symbol = tokenRow.symbol;
        amount = claimAmountFor(dripPriceUsd(marketCache.get(String(tokenRow.symbol))?.price, num(tokenRow.price_usd)), decimals, tokenRow.symbol, !!tokenRow.is_stable);
        hash = await faucet.mint(tokenRow.address, to, amount);
      }
      await pool.query(`UPDATE faucet_claims SET amount=$2::numeric, tx_hash=$3 WHERE id=$1`, [claimId, amount.toString(), hash]);
      const nextClaimAt = new Date(Date.now() + config.faucetCooldownSec * 1000).toISOString();
      return { ok: true, txHash: hash, symbol, amount: amount.toString(), decimals, nextClaimAt, retryAfterSec: config.faucetCooldownSec };
    } catch (e: any) {
      await pool.query(`DELETE FROM faucet_claims WHERE id=$1`, [claimId]);
      throw new ApiError(502, "faucet_failed", e?.shortMessage ?? e?.message ?? "Faucet transaction failed");
    }
  });
}

export { ApiError };
