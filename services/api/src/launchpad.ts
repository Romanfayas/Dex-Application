import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { tokenLaunchpadAbi } from "@dex/abi";
import { pool } from "./db.js";
import { currentChain, deployment, publicClient } from "./chains.js";
import { isAddress, num } from "./lib/format.js";
import { tokenMap } from "./routes.js";

// Token launches come straight from the launchpad contract's events (the contract is the source of truth for
// the LP lock, so no extra indexer table is needed). Results are cached for a few seconds.
const EVENT = tokenLaunchpadAbi.find((x) => x.type === "event" && x.name === "TokenLaunched")!;

export async function launchLogs() {
  const scratch = currentChain().scratch;
  const cache = scratch.get("launchLogs") as { at: number; logs: any[] } | undefined;
  const address = deployment.contracts.launchpad as `0x${string}` | undefined;
  if (!address) return [];
  if (cache && Date.now() - cache.at < 3000) return cache.logs;
  const latest = await publicClient.getBlockNumber();
  const out: any[] = [];
  const STEP = 40_000n;   // public RPCs cap getLogs ranges; the loop makes this work on testnets too
  for (let from = BigInt(deployment.deployBlock); from <= latest; from += STEP) {
    const to = from + STEP - 1n > latest ? latest : from + STEP - 1n;
    out.push(...await publicClient.getLogs({ address, event: EVENT as any, fromBlock: from, toBlock: to }));
  }
  scratch.set("launchLogs", { at: Date.now(), logs: out });
  return out;
}

export async function registerLaunchRoutes(app: FastifyInstance) {
  app.get("/v1/launches", async (req) => {
    const padAddr = deployment.contracts.launchpad as `0x${string}` | undefined;
    if (!padAddr) return { enabled: false, launches: [] };
    const q = z.object({
      creator: z.string().refine(isAddress).transform((s) => s.toLowerCase()).optional(),
      limit: z.coerce.number().int().min(1).max(100).default(30),
    }).parse(req.query);

    let logs = await launchLogs();
    if (q.creator) logs = logs.filter((l) => String(l.args.creator).toLowerCase() === q.creator);
    logs = [...logs].reverse().slice(0, q.limit);

    const tokens = await tokenMap();
    const times = new Map<bigint, number>();
    for (const b of new Set(logs.map((l) => l.blockNumber as bigint))) times.set(b, Number((await publicClient.getBlock({ blockNumber: b })).timestamp));
    const nowChain = Number((await publicClient.getBlock()).timestamp);
    const poolRows = new Map((await pool.query(`SELECT * FROM pools`)).rows.map((r) => [r.address, r]));

    const launches = await Promise.all(logs.map(async (l) => {
      const a = l.args as any;
      const token = String(a.token).toLowerCase(), pair = String(a.pair).toLowerCase();
      const lock = await publicClient.readContract({ address: padAddr, abi: tokenLaunchpadAbi, functionName: "locks", args: [a.lockId] }) as readonly [string, string, bigint, bigint, boolean];
      const t = tokens.get(token);
      const p = poolRows.get(pair);
      const tvl = p ? num(p.tvl_usd) : 0;
      return {
        lockId: String(a.lockId), creator: String(a.creator).toLowerCase(), token, pair,
        name: a.name as string, symbol: a.symbol as string,
        supply: String(a.supply), tokensToLiquidity: String(a.tokensToLiquidity), ethLiquidity: String(a.ethLiquidity),
        lpLocked: String(a.lpLocked), unlockTime: Number(a.unlockTime), launchedAt: times.get(l.blockNumber) ?? 0,
        txHash: l.transactionHash as string,
        lock: { owner: String(lock[0]).toLowerCase(), amount: String(lock[2]), unlockTime: Number(lock[3]), withdrawn: lock[4], secondsLeft: Math.max(0, Number(lock[3]) - nowChain), locked: !lock[4] },
        indexed: !!t,
        priceUsd: t?.priceUsd ?? 0,
        marketCapUsd: (t?.priceUsd ?? 0) * (Number(a.supply) / 1e18),
        tvlUsd: tvl,
      };
    }));
    return { enabled: true, launchpad: padAddr, launches };
  });
}
