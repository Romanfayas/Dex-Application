import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { lpFarmAbi } from "@dex/abi";
import { pool } from "./db.js";
import { config } from "./config.js";
import { adminAddresses, allSlots, currentChain, deployment, faucet, forEachChain, isAdminWallet, net, publicClient } from "./chains.js";
import { isAddress, num } from "./lib/format.js";
import { GoogleAuthError, PasswordAuthError, checkPassword, isAdminEmail, isGoogleAdmin, issueToken, verifyGoogleIdToken, verifyToken, adminAccountCount } from "./lib/adminAuth.js";
import { keeperStats } from "./keeper.js";
import { launchLogs } from "./launchpad.js";
import { ApiError, tokenMap } from "./routes.js";

const addr = z.string().refine(isAddress, "invalid address").transform((s) => s.toLowerCase());

export interface RevenuePolicy {
  feeSwitchEnabled: boolean;
  swapProtocolBps: number;      // protocol cut taken out of the 30 bps (0.30%) swap fee (0..30)
  limitOrderBps: number;        // bps fee on filled limit orders (0..200)
  dcaBps: number;               // bps fee on executed DCA buys (0..200)
  launchFeeEth: number;         // flat ETH listing fee per token launch (0..10)
  treasurySharePct: number;     // owner treasury split %
  buybackSharePct: number;      // NOVA buyback & burn split %
  lpIncentiveSharePct: number;  // LP / community incentives split %
  treasuryAddress: string;
  dailyGasCostUsd: number;      // estimated keeper gas cost / day
  updatedAt: string;
  updatedBy: string;
  lastSweepAt: string | null;
  sweptTotalUsd: number;
}

const newPolicy = (): RevenuePolicy => ({
  feeSwitchEnabled: true,
  swapProtocolBps: 5,
  limitOrderBps: 10,
  dcaBps: 10,
  launchFeeEth: 0.05,
  treasurySharePct: 50,
  buybackSharePct: 30,
  lpIncentiveSharePct: 20,
  treasuryAddress: adminAddresses()[0] ?? "",
  dailyGasCostUsd: 18,
  updatedAt: new Date().toISOString(),
  updatedBy: "default",
  lastSweepAt: null,
  sweptTotalUsd: 0,
});
/** The revenue policy of the current chain (each chain has its own treasury and fee settings). */
const policy = (): RevenuePolicy => {
  const scratch = currentChain().scratch;
  let p = scratch.get("revenuePolicy") as RevenuePolicy | undefined;
  if (!p) { p = newPolicy(); scratch.set("revenuePolicy", p); }
  return p;
};

async function audit(actor: string, action: string, detail: object = {}, txHash?: string | null) {
  await pool.query(`INSERT INTO admin_log(actor, action, detail, tx_hash) VALUES($1,$2,$3,$4)`, [actor, action, JSON.stringify(detail), txHash ?? null]);
}

/** Throws 401 without a valid session and 403 if the e-mail stopped being an admin. Returns the admin's e-mail. */
function requireAdmin(req: FastifyRequest): string {
  const h = req.headers.authorization ?? "";
  const who = verifyToken(h.startsWith("Bearer ") ? h.slice(7) : undefined);
  if (!who) throw new ApiError(401, "unauthorized", "Sign in as an admin first");
  if (!isAdminEmail(who)) throw new ApiError(403, "not_admin", "This account is not an admin");
  return who;
}

export async function registerAdminRoutes(app: FastifyInstance) {
  // ------------------------------------------------------------------ sign-in (e-mail + password, or Google)
  const LOGIN_LIMIT = { config: { rateLimit: { max: config.adminLoginPerMin, timeWindow: "1 minute" } } };
  const grant = async (email: string, via: string) => {
    const allowed = via === "google" ? isGoogleAdmin(email) : isAdminEmail(email);
    if (!allowed) { await audit(email, "login_denied", { via }); throw new ApiError(403, "not_admin", `${email} is not an admin of this console`); }
    const { token, expiresAt } = issueToken(email);
    await audit(email, "login", { via });
    return { token, email, expiresAt };
  };

  app.post("/v1/admin/login/google", LOGIN_LIMIT, async (req) => {
    const { credential } = z.object({ credential: z.string().min(20).max(4096) }).parse(req.body);
    if (!config.googleClientId) throw new ApiError(503, "google_not_configured", "Google sign-in is not configured (set GOOGLE_CLIENT_ID)");
    let email: string;
    try { ({ email } = await verifyGoogleIdToken(credential, config.googleClientId)); }
    catch (e) {
      if (e instanceof GoogleAuthError) throw new ApiError(e.code === "google_unreachable" ? 502 : 401, e.code, e.message);
      throw e;
    }
    return grant(email, "google");
  });

  app.post("/v1/admin/login/password", LOGIN_LIMIT, async (req) => {
    const { email, password } = z.object({ email: z.string().email().max(200), password: z.string().min(1).max(200) }).parse(req.body);
    try { return await grant(await checkPassword(email, password), "password"); }
    catch (e) {
      if (e instanceof PasswordAuthError) {
        await audit(email.trim().toLowerCase().slice(0, 200), e.code === "locked" ? "login_locked" : "login_failed", { via: "password" });
        throw new ApiError(e.code === "locked" ? 429 : 401, e.code, e.message);
      }
      throw e;
    }
  });

  app.get("/v1/admin/me", async (req) => ({ email: requireAdmin(req), wallets: adminAddresses() }));

  // ------------------------------------------------------------------ overview
  app.get("/v1/admin/overview", async (req) => {
    requireAdmin(req);
    const t0 = Date.now();
    await pool.query("SELECT 1");
    const dbMs = Date.now() - t0;
    const st = (await pool.query(`SELECT last_block, head_block, updated_at, EXTRACT(EPOCH FROM (now() - updated_at)) * 1000 AS age_ms FROM indexer_state WHERE key='main'`)).rows[0];
    let head: number | null = null, rpcMs: number | null = null;
    try { const t1 = Date.now(); head = Number(await publicClient.getBlockNumber()); rpcMs = Date.now() - t1; } catch { /* rpc down */ }

    const s = (await pool.query(`
      SELECT (SELECT COALESCE(SUM(tvl_usd),0) FROM pools) tvl,
             (SELECT COALESCE(SUM(amount_usd),0) FROM swaps WHERE block_time > now() - interval '24 hours') vol24,
             (SELECT COUNT(*) FROM swaps WHERE block_time > now() - interval '24 hours') tx24,
             (SELECT COUNT(*) FROM swaps) swaps, (SELECT COUNT(*) FROM pools) pools, (SELECT COUNT(*) FROM tokens) tokens,
             (SELECT COUNT(DISTINCT account) FROM swaps) traders,
             (SELECT COUNT(*) FROM faucet_claims WHERE claimed_at > now() - interval '24 hours') claims24,
             (SELECT COUNT(*) FROM token_flags) flags`)).rows[0];
    const orders = Object.fromEntries((await pool.query(`SELECT status, COUNT(*)::int n FROM orders GROUP BY status`)).rows.map((r) => [r.status, r.n]));
    const plans = Object.fromEntries((await pool.query(`SELECT status, COUNT(*)::int n FROM dca_plans GROUP BY status`)).rows.map((r) => [r.status, r.n]));

    const bal = async (a?: string | null) => (a ? (await publicClient.getBalance({ address: a as `0x${string}` }).catch(() => null)) : null);
    const [keeperBal, faucetBal] = await Promise.all([bal(keeperStats.address), bal(faucet.address)]);

    // farm health: is it funded, and for how long at the current emission rate?
    let farm: any = null;
    const farmAddr = deployment.contracts.farm as `0x${string}` | undefined;
    if (farmAddr) {
      const rd = <T extends string>(fn: T) => publicClient.readContract({ address: farmAddr, abi: lpFarmAbi, functionName: fn as any }) as Promise<any>;
      const [owner, rps, avail, pools] = await Promise.all([rd("owner"), rd("rewardPerSecond"), rd("availableRewards"), rd("poolLength")]);
      const perDay = Number(rps) * 86400 / 1e18;
      farm = { address: farmAddr, owner: String(owner).toLowerCase(), rewardPerDay: perDay, availableRewards: String(avail), pools: Number(pools), runwayDays: perDay > 0 ? Number(avail) / 1e18 / perDay : null };
    }

    return {
      now: Date.now(), network: deployment.network, chainId: deployment.chainId, admins: adminAddresses(), adminEmails: adminAccountCount(),
      health: {
        db: { ok: true, ms: dbMs }, rpc: { ok: head !== null, blockNumber: head, ms: rpcMs },
        indexer: st ? { lastBlock: Number(st.last_block), lagBlocks: head !== null ? Math.max(0, head - Number(st.last_block)) : null, stale: Number(st.age_ms) > 30_000, updatedAt: st.updated_at } : null,
      },
      stats: { tvlUsd: num(s.tvl), volume24hUsd: num(s.vol24), tx24h: Number(s.tx24), swaps: Number(s.swaps), pools: Number(s.pools), tokens: Number(s.tokens), traders: Number(s.traders), orders, plans, flags: Number(s.flags) },
      keeper: { ...keeperStats, enabled: config.keeperEnabled, intervalMs: config.keeperIntervalMs, balanceWei: keeperBal === null ? null : keeperBal.toString() },
      faucet: { enabled: config.faucetEnabled, address: faucet.address, balanceWei: faucetBal === null ? null : faucetBal.toString(), claims24h: Number(s.claims24), cooldownSec: config.faucetCooldownSec, usdPerClaim: config.faucetUsdPerClaim },
      farm,
      contracts: deployment.contracts,
    };
  });

  // ------------------------------------------------------------------ all chains at a glance
  // One row per chain of the environment plus totals, so an operator sees the whole business without switching chains.
  app.get("/v1/admin/chains", async (req) => {
    requireAdmin(req);
    const rows = await forEachChain(async (c) => {
      const s = (await pool.query(`
        SELECT (SELECT COALESCE(SUM(tvl_usd),0) FROM pools) tvl,
               (SELECT COALESCE(SUM(amount_usd),0) FROM swaps WHERE block_time > now() - interval '24 hours') vol24,
               (SELECT COUNT(*) FROM swaps WHERE block_time > now() - interval '24 hours') tx24,
               (SELECT COALESCE(SUM(amount_usd),0) FROM swaps) vol_all,
               (SELECT COUNT(*) FROM swaps) swaps, (SELECT COUNT(*) FROM pools) pools, (SELECT COUNT(*) FROM tokens) tokens,
               (SELECT COUNT(DISTINCT account) FROM swaps) traders,
               (SELECT COUNT(*) FROM faucet_claims WHERE claimed_at > now() - interval '24 hours') claims24`)).rows[0];
      const st = (await pool.query(`SELECT last_block, EXTRACT(EPOCH FROM (now() - updated_at)) * 1000 AS age_ms FROM indexer_state WHERE key='main'`)).rows[0];
      let head: number | null = null, rpcMs: number | null = null;
      try { const t1 = Date.now(); head = Number(await publicClient.getBlockNumber()); rpcMs = Date.now() - t1; } catch { /* rpc down */ }
      const bal = async (a?: string | null) => (a ? (await publicClient.getBalance({ address: a as `0x${string}` }).catch(() => null)) : null);
      const [keeperBal, faucetBal] = await Promise.all([bal(keeperStats.address), bal(faucet.address)]);
      return {
        id: c.id, name: net.name, shortName: net.shortName, chainId: net.chainId, env: net.env, native: net.native.symbol, explorer: net.explorer,
        tvlUsd: num(s.tvl), volume24hUsd: num(s.vol24), fees24hUsd: num(s.vol24) * 0.003, volumeTotalUsd: num(s.vol_all),
        tx24h: Number(s.tx24), swaps: Number(s.swaps), pools: Number(s.pools), tokens: Number(s.tokens), traders: Number(s.traders), faucetClaims24h: Number(s.claims24),
        rpc: { ok: head !== null, blockNumber: head, ms: rpcMs },
        indexer: st ? { lastBlock: Number(st.last_block), lagBlocks: head !== null ? Math.max(0, head - Number(st.last_block)) : null, stale: Number(st.age_ms) > 30_000 } : null,
        keeper: { running: !!keeperStats.running, paused: !!keeperStats.paused, address: keeperStats.address ?? null, balanceWei: keeperBal === null ? null : keeperBal.toString(), filled: keeperStats.filled ?? 0, errors: keeperStats.errors ?? 0 },
        faucet: { enabled: config.faucetEnabled && !!faucet.address, address: faucet.address, balanceWei: faucetBal === null ? null : faucetBal.toString() },
      };
    });
    const chains = rows.map((r) => r.value ?? { id: r.chain.id, name: r.chain.net.name, error: r.error ?? "unavailable" });
    const ok = rows.flatMap((r) => (r.value ? [r.value] : []));
    const sum = (f: (x: (typeof ok)[number]) => number) => ok.reduce((a, x) => a + f(x), 0);
    return {
      env: config.chainEnv,
      totals: { tvlUsd: sum((x) => x.tvlUsd), volume24hUsd: sum((x) => x.volume24hUsd), fees24hUsd: sum((x) => x.fees24hUsd), volumeTotalUsd: sum((x) => x.volumeTotalUsd), swaps: sum((x) => x.swaps), tx24h: sum((x) => x.tx24h), pools: sum((x) => x.pools), traders: sum((x) => x.traders) },
      chains,
      disabled: allSlots().filter((s) => !s.enabled).map((s) => ({ id: s.id, name: s.net.name, reason: s.reason })),
    };
  });

  // ------------------------------------------------------------------ revenue & platform profit analytics (Option C hybrid)
  app.get("/v1/admin/revenue", async (req) => {
    requireAdmin(req);
    const tokens = await tokenMap();

    const [sumQ, dailyQ, poolsQ, tradersQ, ordersQ, dcaQ, recentSwapsQ, recentOrdersQ, recentDcaQ] = await Promise.all([
      pool.query(`
        SELECT
          (SELECT COALESCE(SUM(tvl_usd),0) FROM pools) AS tvl_usd,
          (SELECT COUNT(*)::int FROM pools) AS pools_count,
          (SELECT COALESCE(SUM(amount_usd),0) FROM swaps) AS vol_all,
          (SELECT COALESCE(SUM(amount_usd),0) FROM swaps WHERE block_time > now() - interval '24 hours') AS vol_24h,
          (SELECT COALESCE(SUM(amount_usd),0) FROM swaps WHERE block_time > now() - interval '7 days') AS vol_7d,
          (SELECT COALESCE(SUM(amount_usd),0) FROM swaps WHERE block_time > now() - interval '30 days') AS vol_30d,
          (SELECT COUNT(*)::int FROM swaps) AS swaps_all,
          (SELECT COUNT(*)::int FROM swaps WHERE block_time > now() - interval '24 hours') AS swaps_24h,
          (SELECT COUNT(DISTINCT account)::int FROM swaps) AS traders_all,
          (SELECT COALESCE(SUM(fees_usd),0) FROM pool_day_data) AS day_fees_all,
          (SELECT MIN(block_time) FROM swaps) AS first_swap_at
      `),
      pool.query(`
        SELECT
          day::text AS day,
          COALESCE(SUM(volume_usd),0) AS volume_usd,
          COALESCE(SUM(fees_usd),0) AS fees_usd,
          COALESCE(SUM(tvl_usd),0) AS tvl_usd,
          COALESCE(SUM(tx_count),0)::int AS tx_count
        FROM pool_day_data
        WHERE day >= CURRENT_DATE - 29
        GROUP BY day
        ORDER BY day ASC
      `),
      pool.query(`
        SELECT
          p.address, p.token0, p.token1, p.tvl_usd, p.volume_usd, p.tx_count,
          COALESCE(v24.vol_24h, 0) AS vol_24h,
          COALESCE(v24.tx_24h, 0)::int AS tx_24h,
          COALESCE(pf.fees_all, p.volume_usd * 0.003) AS fees_all
        FROM pools p
        LEFT JOIN (
          SELECT pool, SUM(amount_usd) AS vol_24h, COUNT(*) AS tx_24h
          FROM swaps WHERE block_time > now() - interval '24 hours'
          GROUP BY pool
        ) v24 ON v24.pool = p.address
        LEFT JOIN (
          SELECT pool, SUM(fees_usd) AS fees_all
          FROM pool_day_data
          GROUP BY pool
        ) pf ON pf.pool = p.address
        ORDER BY p.volume_usd DESC
        LIMIT 12
      `),
      pool.query(`
        SELECT
          account,
          COUNT(*)::int AS swaps,
          COALESCE(SUM(amount_usd),0) AS volume_usd,
          MAX(block_time) AS last_swap_at
        FROM swaps
        GROUP BY account
        ORDER BY volume_usd DESC
        LIMIT 10
      `),
      pool.query(`
        SELECT
          COUNT(*) FILTER (WHERE o.status = 'filled')::int AS filled_count,
          COUNT(*) FILTER (WHERE o.status = 'open')::int AS open_count,
          COALESCE(SUM(
            CASE WHEN o.status = 'filled' THEN
              (o.amount_in / NULLIF(POWER(10::numeric, COALESCE(t.decimals, 18)), 0))::double precision * COALESCE(t.price_usd, 0)
            ELSE 0 END
          ), 0) AS filled_vol_usd
        FROM orders o
        LEFT JOIN tokens t ON t.address = o.token_in
      `),
      pool.query(`
        SELECT
          COUNT(*)::int AS exec_count,
          COALESCE(SUM(
            (e.amount_in / NULLIF(POWER(10::numeric, COALESCE(t.decimals, 18)), 0))::double precision * COALESCE(t.price_usd, 0)
          ), 0) AS exec_vol_usd
        FROM dca_executions e
        JOIN dca_plans p ON p.id = e.plan
        LEFT JOIN tokens t ON t.address = p.token_in
      `),
      pool.query(`
        SELECT s.tx_hash, s.pool, s.account, s.amount_usd, s.block_time, p.token0, p.token1
        FROM swaps s
        JOIN pools p ON p.address = s.pool
        ORDER BY s.block_time DESC, s.id DESC
        LIMIT 20
      `),
      pool.query(`
        SELECT o.id, o.maker, o.token_in, o.token_out, o.amount_in, o.close_tx, o.closed_at,
               t.decimals, t.price_usd, t.symbol AS sym_in, t2.symbol AS sym_out
        FROM orders o
        LEFT JOIN tokens t ON t.address = o.token_in
        LEFT JOIN tokens t2 ON t2.address = o.token_out
        WHERE o.status = 'filled'
        ORDER BY o.closed_at DESC NULLS LAST, o.id DESC
        LIMIT 8
      `),
      pool.query(`
        SELECT e.id, e.tx_hash, e.keeper, e.amount_in, e.executed_at, p.token_in, p.token_out,
               t.decimals, t.price_usd, t.symbol AS sym_in, t2.symbol AS sym_out
        FROM dca_executions e
        JOIN dca_plans p ON p.id = e.plan
        LEFT JOIN tokens t ON t.address = p.token_in
        LEFT JOIN tokens t2 ON t2.address = p.token_out
        ORDER BY e.executed_at DESC, e.id DESC
        LIMIT 8
      `),
    ]);

    const s = sumQ.rows[0];
    const volAll = num(s.vol_all);
    const totalSwapFeesUsd = Math.max(num(s.day_fees_all), volAll * 0.003);

    // Token reference prices (WETH & NOVA if indexed)
    const tokenList = [...tokens.values()];
    const wethToken = tokenList.find((t) => t.address === deployment.contracts.weth.toLowerCase());   // the wrapped native coin (WETH / WBNB)
    const novaToken = tokenList.find((t) => t.symbol.toUpperCase().includes("NOVA"));
    const ethPriceUsd = wethToken?.priceUsd && wethToken.priceUsd > 0 ? wethToken.priceUsd : 3200;
    const novaPriceUsd = novaToken?.priceUsd && novaToken.priceUsd > 0 ? novaToken.priceUsd : 0;

    // Farm emission cost estimate
    let farmRewardPerDayNova = 0;
    const farmAddr = deployment.contracts.farm as `0x${string}` | undefined;
    if (farmAddr) {
      try {
        const rps = await publicClient.readContract({ address: farmAddr, abi: lpFarmAbi, functionName: "rewardPerSecond" }) as bigint;
        farmRewardPerDayNova = (Number(rps) * 86400) / 1e18;
      } catch { /* ignore rpc failure */ }
    }

    // Launchpad events (best effort, cached in launchpad.ts)
    let launchCount = 0;
    let launchLiquidityEth = 0;
    let recentLaunches: Array<{ kind: "launch"; title: string; subtitle: string; amountUsd: number; txHash: string; ts: string; symbol: string }> = [];
    try {
      const logs = await launchLogs();
      launchCount = logs.length;
      launchLiquidityEth = logs.reduce((acc, l) => acc + Number((l.args as any)?.ethLiquidity ?? 0n) / 1e18, 0);
      const latestLogs = [...logs].reverse().slice(0, 6);
      recentLaunches = await Promise.all(latestLogs.map(async (l) => {
        const a = l.args as any;
        const blk = await publicClient.getBlock({ blockNumber: l.blockNumber as bigint }).catch(() => null);
        const ethAmt = Number(a.ethLiquidity ?? 0n) / 1e18;
        return {
          kind: "launch" as const,
          title: `Launched ${String(a.symbol)}`,
          subtitle: `${ethAmt.toFixed(3)} ${net.native.symbol} initial LP`,
          amountUsd: ethAmt * ethPriceUsd,
          txHash: String(l.transactionHash),
          ts: blk ? new Date(Number(blk.timestamp) * 1000).toISOString() : new Date().toISOString(),
          symbol: String(a.symbol),
        };
      }));
    } catch { /* rpc cap or unavailable */ }

    const ordRow = ordersQ.rows[0];
    const dcaRow = dcaQ.rows[0];

    // Active days spanned by swaps (for realistic daily avg)
    const firstSwapMs = s.first_swap_at ? new Date(s.first_swap_at).getTime() : Date.now();
    const activeDays = Math.max(1, Math.ceil((Date.now() - firstSwapMs) / 86_400_000));

    // Merge recent revenue events newest-first
    const swapEvents = recentSwapsQ.rows.map((r) => {
      const t0 = tokens.get(r.token0);
      const t1 = tokens.get(r.token1);
      const amtUsd = num(r.amount_usd);
      return {
        kind: "swap" as const,
        id: `swap-${r.tx_hash}-${r.block_time}`,
        title: `${t0?.symbol ?? "?"} / ${t1?.symbol ?? "?"} swap`,
        subtitle: `Trader ${String(r.account).slice(0, 6)}…${String(r.account).slice(-4)}`,
        amountUsd: amtUsd,
        totalFeeUsd: amtUsd * 0.003,
        txHash: String(r.tx_hash),
        ts: new Date(r.block_time).toISOString(),
      };
    });
    const orderEvents = recentOrdersQ.rows.map((r) => {
      const dec = Number(r.decimals ?? 18);
      const amtUsd = (Number(r.amount_in) / 10 ** dec) * num(r.price_usd);
      return {
        kind: "order" as const,
        id: `order-${r.id}`,
        title: `Limit order #${r.id} filled`,
        subtitle: `${r.sym_in ?? "?"} → ${r.sym_out ?? "?"}`,
        amountUsd: amtUsd,
        totalFeeUsd: 0,
        txHash: String(r.close_tx ?? ""),
        ts: new Date(r.closed_at ?? Date.now()).toISOString(),
      };
    });
    const dcaEvents = recentDcaQ.rows.map((r) => {
      const dec = Number(r.decimals ?? 18);
      const amtUsd = (Number(r.amount_in) / 10 ** dec) * num(r.price_usd);
      return {
        kind: "dca" as const,
        id: `dca-${r.id}`,
        title: `DCA buy executed`,
        subtitle: `${r.sym_in ?? "?"} → ${r.sym_out ?? "?"}`,
        amountUsd: amtUsd,
        totalFeeUsd: 0,
        txHash: String(r.tx_hash ?? ""),
        ts: new Date(r.executed_at ?? Date.now()).toISOString(),
      };
    });
    const launchEvents = recentLaunches.map((l, i) => ({
      ...l,
      id: `launch-${l.txHash}-${i}`,
      totalFeeUsd: 0,
    }));

    const recentEvents = [...swapEvents, ...orderEvents, ...dcaEvents, ...launchEvents]
      .sort((a, b) => new Date(b.ts).getTime() - new Date(a.ts).getTime())
      .slice(0, 24);

    return {
      now: Date.now(),
      mode: "hybrid_preview" as const,
      network: deployment.network,
      chainId: deployment.chainId,
      contractsFeeToSupported: false,
      summary: {
        tvlUsd: num(s.tvl_usd),
        poolsCount: Number(s.pools_count),
        volumeAllTimeUsd: volAll,
        volume24hUsd: num(s.vol_24h),
        volume7dUsd: num(s.vol_7d),
        volume30dUsd: num(s.vol_30d),
        totalSwapFeesUsd,
        swapsAllTime: Number(s.swaps_all),
        swaps24h: Number(s.swaps_24h),
        tradersAllTime: Number(s.traders_all),
        activeDays,
        filledOrdersCount: Number(ordRow.filled_count),
        openOrdersCount: Number(ordRow.open_count),
        filledOrdersVolumeUsd: num(ordRow.filled_vol_usd),
        dcaExecutionsCount: Number(dcaRow.exec_count),
        dcaVolumeUsd: num(dcaRow.exec_vol_usd),
        launchCount,
        launchLiquidityEth,
        ethPriceUsd,
        novaPriceUsd,
        farmRewardPerDayNova,
      },
      series: dailyQ.rows.map((r) => ({
        day: String(r.day),
        volumeUsd: num(r.volume_usd),
        feesUsd: Math.max(num(r.fees_usd), num(r.volume_usd) * 0.003),
        tvlUsd: num(r.tvl_usd),
        txCount: Number(r.tx_count),
      })),
      topPools: poolsQ.rows.map((r) => {
        const t0 = tokens.get(r.token0);
        const t1 = tokens.get(r.token1);
        const tvl = num(r.tvl_usd);
        const vol24 = num(r.vol_24h);
        const fees24 = vol24 * 0.003;
        return {
          address: String(r.address),
          symbol0: t0?.symbol ?? "?",
          symbol1: t1?.symbol ?? "?",
          color0: t0?.color ?? "#7c5cff",
          color1: t1?.color ?? "#22d3ee",
          tvlUsd: tvl,
          volumeUsd: num(r.volume_usd),
          volume24hUsd: vol24,
          feesUsd: Math.max(num(r.fees_all), num(r.volume_usd) * 0.003),
          fees24hUsd: fees24,
          txCount: Number(r.tx_count),
          tx24h: Number(r.tx_24h),
          feeApr: tvl > 0 ? ((fees24 * 365) / tvl) * 100 : 0,
        };
      }),
      topTraders: tradersQ.rows.map((r) => {
        const vol = num(r.volume_usd);
        return {
          account: String(r.account),
          swaps: Number(r.swaps),
          volumeUsd: vol,
          feesGeneratedUsd: vol * 0.003,
          lastSwapAt: new Date(r.last_swap_at).toISOString(),
        };
      }),
      recentEvents,
      policy: policy(),
    };
  });

  app.post("/v1/admin/revenue/policy", async (req) => {
    const who = requireAdmin(req);
    const body = z.object({
      feeSwitchEnabled: z.boolean(),
      swapProtocolBps: z.number().min(0).max(30),
      limitOrderBps: z.number().min(0).max(200),
      dcaBps: z.number().min(0).max(200),
      launchFeeEth: z.number().min(0).max(10),
      treasurySharePct: z.number().min(0).max(100),
      buybackSharePct: z.number().min(0).max(100),
      lpIncentiveSharePct: z.number().min(0).max(100),
      treasuryAddress: addr.or(z.literal("")),
      dailyGasCostUsd: z.number().min(0).max(100_000),
    }).parse(req.body);
    const totalPct = Math.round(body.treasurySharePct + body.buybackSharePct + body.lpIncentiveSharePct);
    if (totalPct !== 100) throw new ApiError(400, "invalid_split", "Revenue split percentages must add up to 100%");
    Object.assign(policy(), body, { updatedAt: new Date().toISOString(), updatedBy: who });
    await audit(who, "revenue_policy_update", {
      feeSwitchEnabled: body.feeSwitchEnabled,
      swapProtocolBps: body.swapProtocolBps,
      limitOrderBps: body.limitOrderBps,
      dcaBps: body.dcaBps,
      launchFeeEth: body.launchFeeEth,
      treasurySharePct: body.treasurySharePct,
      buybackSharePct: body.buybackSharePct,
      lpIncentiveSharePct: body.lpIncentiveSharePct,
    });
    return { ok: true, policy: policy() };
  });

  app.post("/v1/admin/revenue/sweep", async (req) => {
    const who = requireAdmin(req);
    const { amountUsd, treasuryAddress } = z.object({
      amountUsd: z.number().min(0).max(1_000_000_000),
      treasuryAddress: addr.or(z.literal("")),
    }).parse(req.body);
    policy().lastSweepAt = new Date().toISOString();
    policy().sweptTotalUsd += amountUsd;
    await audit(who, "revenue_sweep_preview", { amountUsd, treasuryAddress, mode: "preview" });
    return { ok: true, lastSweepAt: policy().lastSweepAt, sweptTotalUsd: policy().sweptTotalUsd };
  });

  // ------------------------------------------------------------------ service controls
  app.post("/v1/admin/keeper", async (req) => {
    const who = requireAdmin(req);
    const { paused } = z.object({ paused: z.boolean() }).parse(req.body);
    keeperStats.paused = paused;
    await audit(who, paused ? "keeper_pause" : "keeper_resume");
    return { paused };
  });

  app.post("/v1/admin/faucet", async (req) => {
    const who = requireAdmin(req);
    const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body);
    config.faucetEnabled = enabled;
    await audit(who, enabled ? "faucet_enable" : "faucet_disable");
    return { enabled };
  });

  // ------------------------------------------------------------------ monitoring: every maker's orders and plans
  app.get("/v1/admin/orders", async (req) => {
    requireAdmin(req);
    const { status, limit } = z.object({ status: z.enum(["open", "filled", "cancelled", "expired", "all"]).default("all"), limit: z.coerce.number().int().min(1).max(200).default(50) }).parse(req.query);
    const { rows } = await pool.query(`SELECT * FROM orders ${status === "all" ? "" : "WHERE status=$2"} ORDER BY created_at DESC, id DESC LIMIT $1`, status === "all" ? [limit] : [limit, status]);
    const tokens = await tokenMap();
    return { orders: rows.map((r) => ({
      id: String(r.id), maker: r.maker, status: r.status, tokenIn: tokens.get(r.token_in), tokenOut: tokens.get(r.token_out),
      amountIn: String(r.amount_in).split(".")[0], minAmountOut: String(r.min_amount_out).split(".")[0], amountOut: r.amount_out === null ? null : String(r.amount_out).split(".")[0],
      expiry: r.expiry, createdAt: r.created_at, closedAt: r.closed_at, createTx: r.create_tx, closeTx: r.close_tx,
    })) };
  });

  app.get("/v1/admin/dca", async (req) => {
    requireAdmin(req);
    const { status, limit } = z.object({ status: z.enum(["active", "completed", "cancelled", "all"]).default("all"), limit: z.coerce.number().int().min(1).max(200).default(50) }).parse(req.query);
    const { rows } = await pool.query(`SELECT * FROM dca_plans ${status === "all" ? "" : "WHERE status=$2"} ORDER BY created_at DESC, id DESC LIMIT $1`, status === "all" ? [limit] : [limit, status]);
    const tokens = await tokenMap();
    return { plans: rows.map((r) => ({
      id: String(r.id), maker: r.maker, status: r.status, tokenIn: tokens.get(r.token_in), tokenOut: tokens.get(r.token_out),
      amountPerCycle: String(r.amount_per_cycle).split(".")[0], cyclesTotal: r.cycles_total, cyclesLeft: r.cycles_left, intervalSecs: r.interval_secs,
      nextExec: r.next_exec, totalIn: String(r.total_in).split(".")[0], totalOut: String(r.total_out).split(".")[0], createdAt: r.created_at,
    })) };
  });

  // ------------------------------------------------------------------ token moderation
  app.get("/v1/admin/flags", async (req) => {
    requireAdmin(req);
    const { rows } = await pool.query(`SELECT * FROM token_flags ORDER BY created_at DESC`);
    const tokens = await tokenMap();
    return { flags: rows.map((r) => ({ token: r.token, status: r.status, reason: r.reason, createdBy: r.created_by, createdAt: r.created_at, symbol: tokens.get(r.token)?.symbol ?? "?", name: tokens.get(r.token)?.name ?? "" })) };
  });

  app.post("/v1/admin/flags", async (req) => {
    const who = requireAdmin(req);
    const b = z.object({ token: addr, status: z.enum(["flagged", "hidden"]), reason: z.string().trim().max(200).default("") }).parse(req.body);
    const t = (await tokenMap()).get(b.token);
    if (!t) throw new ApiError(404, "unknown_token", "The indexer has not seen this token");
    if (t.address === deployment.contracts.weth.toLowerCase() || t.isStable) throw new ApiError(400, "protected_token", `${t.symbol} cannot be flagged: it is core to the exchange`);
    await pool.query(
      `INSERT INTO token_flags(token,status,reason,created_by) VALUES($1,$2,$3,$4)
       ON CONFLICT (token) DO UPDATE SET status=EXCLUDED.status, reason=EXCLUDED.reason, created_by=EXCLUDED.created_by, created_at=now()`, [b.token, b.status, b.reason, who]);
    await audit(who, `token_${b.status}`, { token: b.token, symbol: t.symbol, reason: b.reason });
    return { ok: true };
  });

  app.delete("/v1/admin/flags/:address", async (req) => {
    const who = requireAdmin(req);
    const { address } = z.object({ address: addr }).parse(req.params);
    const r = await pool.query(`DELETE FROM token_flags WHERE token=$1`, [address]);
    if (r.rowCount === 0) throw new ApiError(404, "not_flagged", "This token has no flag");
    await audit(who, "token_unflag", { token: address });
    return { ok: true };
  });

  // ------------------------------------------------------------------ audit trail
  app.get("/v1/admin/audit", async (req) => {
    requireAdmin(req);
    const { limit } = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) }).parse(req.query);
    const { rows } = await pool.query(`SELECT id, actor, action, detail, tx_hash, created_at FROM admin_log ORDER BY id DESC LIMIT $1`, [limit]);
    return { entries: rows.map((r) => ({ id: String(r.id), actor: r.actor, action: r.action, detail: r.detail, txHash: r.tx_hash, createdAt: r.created_at })) };
  });

  /** On-chain admin actions are signed in the browser by the connected owner wallet; the UI reports them here once mined. */
  app.post("/v1/admin/audit", async (req) => {
    const who = requireAdmin(req);
    const b = z.object({ action: z.string().regex(/^[a-z_]{3,40}$/), detail: z.record(z.any()).default({}), txHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/) }).parse(req.body);
    // only accept it if that transaction really exists and was sent by one of the owner wallets
    const tx = await publicClient.getTransaction({ hash: b.txHash as `0x${string}` }).catch(() => null);
    if (!tx || !isAdminWallet(tx.from)) throw new ApiError(400, "bad_tx", "Transaction not found or not sent by an admin wallet");
    await audit(who, b.action, { ...b.detail, wallet: tx.from.toLowerCase() }, b.txHash);
    return { ok: true };
  });
}


