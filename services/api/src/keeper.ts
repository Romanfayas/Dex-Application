// Keeper: watches open limit orders and fills them when the AMM can pay the maker's minimum; returns the
// escrow of expired orders. It only pays gas: the contract sends the whole swap output to the maker.
// One keeper per chain (own wallet queue, own counters), created by createKeeper(chain).
import { createWalletClient, fallback, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { dcaVaultAbi, limitOrderBookAbi } from "@dex/abi";
import { config } from "./config.js";
import { currentChain, type Chain } from "./chains.js";
import { bestRoute, type PoolEdge } from "./lib/router.js";

export interface KeeperLog { info: (o: object, m: string) => void; warn: (o: object, m: string) => void }
export interface KeeperStats { running: boolean; paused: boolean; address: string | null; filled: number; refunded: number; dcaExecuted: number; errors: number; lastTick: number; lastError: string }
export interface Keeper {
  stats: KeeperStats;
  /** One pass over all open orders and due DCA plans. Exported so tests can drive it deterministically. */
  tick(log: KeeperLog): Promise<void>;
  start(log: KeeperLog): (() => void) | null;
}

/** Counters of the keeper of the current chain (admin panel and /v1/orders/stats read this). */
export const keeperStats = new Proxy({} as KeeperStats, {
  get(_t, key) { return (currentChain().keeper?.stats as any)?.[key]; },
  set(_t, key, value) { const k = currentChain().keeper; if (!k) return false; (k.stats as any)[key] = value; return true; },
  ownKeys() { return Reflect.ownKeys(currentChain().keeper?.stats ?? {}); },
  getOwnPropertyDescriptor(_t, key) { const d = Reflect.getOwnPropertyDescriptor(currentChain().keeper?.stats ?? {}, key); return d ? { ...d, configurable: true } : undefined; },
});

export function createKeeper(chain: Chain): Keeper {
  const { deployment, pool, publicClient } = chain;
  const serial = chain.serial;
  const book = deployment.contracts.limitOrderBook as `0x${string}` | undefined;
  const dca = deployment.contracts.dcaVault as `0x${string}` | undefined;
  // never load a signing key for a real-money chain unless a dedicated KEEPER_PRIVATE_KEY was given (config handles the fallbacks)
  const account = config.keeperKey ? privateKeyToAccount(config.keeperKey as Hex) : null;
  const wallet = account
    ? createWalletClient({ account, chain: chain.viemChain, transport: chain.rpcUrls.length > 1 ? fallback(chain.rpcUrls.map((u) => http(u)), { rank: false }) : http(chain.rpcUrls[0]) })
    : null;
  const stats: KeeperStats = { running: false, paused: false, address: account?.address ?? null, filled: 0, refunded: 0, dcaExecuted: 0, errors: 0, lastTick: 0, lastError: "" };
  const inflight = new Map<string, number>(); // order id -> ms, avoids double submits before the indexer catches up
  async function loadEdges(): Promise<PoolEdge[]> {
    return (await pool.query(`SELECT address, token0, token1, reserve0, reserve1 FROM pools`)).rows
      .map((r) => ({ address: r.address, token0: r.token0, token1: r.token1, reserve0: BigInt(r.reserve0), reserve1: BigInt(r.reserve1) }));
  }

  /** Runs every DCA cycle that is due and whose price floor the market currently meets. */
  async function dcaTick(log: KeeperLog) {
    if (!dca || !wallet) return;
    const chainNow = new Date(Number((await publicClient.getBlock()).timestamp) * 1000);
    const { rows } = await pool.query(
      `SELECT id, token_in, token_out, amount_per_cycle, min_out FROM dca_plans WHERE status='active' AND next_exec <= $1 ORDER BY next_exec, id`, [chainNow]);
    if (rows.length === 0) return;
    const edges = await loadEdges();
    for (const p of rows) {
      const id = `dca-${p.id}`;
      if ((inflight.get(id) ?? 0) > Date.now() - 20_000) continue;
      try {
        const route = bestRoute(edges, p.token_in, p.token_out, BigInt(String(p.amount_per_cycle).split(".")[0]), 3);
        if (!route || route.amounts[route.amounts.length - 1] < BigInt(String(p.min_out).split(".")[0])) continue; // floor not met: wait
        const path = route.path as `0x${string}`[];
        await publicClient.simulateContract({ account, address: dca, abi: dcaVaultAbi, functionName: "execute", args: [BigInt(p.id), path] });
        inflight.set(id, Date.now());
        const hash = await serial(async () => {
          const h = await wallet.writeContract({ address: dca, abi: dcaVaultAbi, functionName: "execute", args: [BigInt(p.id), path] });
          await publicClient.waitForTransactionReceipt({ hash: h });
          return h;
        });
        stats.dcaExecuted++;
        log.info({ plan: String(p.id), hash }, "keeper: executed DCA cycle");
      } catch (e: any) {
        stats.errors++; stats.lastError = String(e?.shortMessage ?? e?.message ?? e).slice(0, 200);
        log.warn({ plan: String(p.id), err: stats.lastError }, "keeper: skip DCA cycle");
      }
    }
}

  async function keeperTick(log: KeeperLog) {
    if (!wallet || stats.paused) return;   // paused from the admin panel
    stats.lastTick = Date.now();
    await dcaTick(log);
    if (!book) return;
    const { rows } = await pool.query(`SELECT id, token_in, token_out, amount_in, min_amount_out, expiry FROM orders WHERE status='open' ORDER BY id`);
    if (rows.length === 0) return;
    const chainNow = Number((await publicClient.getBlock()).timestamp);
    const edges = await loadEdges();

    for (const o of rows) {
      const id = String(o.id);
      if ((inflight.get(id) ?? 0) > Date.now() - 30_000) continue;
      const expiry = Math.floor(new Date(o.expiry).getTime() / 1000);
      try {
        if (chainNow > expiry) {
          inflight.set(id, Date.now());
          const hash = await serial(async () => {
            const h = await wallet.writeContract({ address: book, abi: limitOrderBookAbi, functionName: "refundExpired", args: [BigInt(id)] });
            await publicClient.waitForTransactionReceipt({ hash: h });
            return h;
          });
          stats.refunded++;
          log.info({ id, hash }, "keeper: refunded expired order");
          continue;
        }
        const amountIn = BigInt(String(o.amount_in).split(".")[0]);
        const minOut = BigInt(String(o.min_amount_out).split(".")[0]);
        const route = bestRoute(edges, o.token_in, o.token_out, amountIn, 3);
        if (!route || route.amounts[route.amounts.length - 1] < minOut) continue; // price not reached (per indexed reserves)
        const path = route.path as `0x${string}`[];
        // authoritative check against the chain before spending gas
        await publicClient.simulateContract({ account, address: book, abi: limitOrderBookAbi, functionName: "execute", args: [BigInt(id), path] });
        inflight.set(id, Date.now());
        const hash = await serial(async () => {
          const h = await wallet.writeContract({ address: book, abi: limitOrderBookAbi, functionName: "execute", args: [BigInt(id), path] });
          await publicClient.waitForTransactionReceipt({ hash: h });
          return h;
        });
        stats.filled++;
        log.info({ id, hash, hops: path.length - 1 }, "keeper: filled limit order");
      } catch (e: any) {
        // simulation reverts are expected when the on-chain price differs slightly from the indexed one
        stats.errors++; stats.lastError = String(e?.shortMessage ?? e?.message ?? e).slice(0, 200);
        log.warn({ id, err: stats.lastError }, "keeper: skip order");
      }
    }
  }

  function startKeeper(log: KeeperLog): (() => void) | null {
    if (!config.keeperEnabled || (!book && !dca) || !wallet) return null;
    stats.running = true;
    let busy = false;
    const timer = setInterval(async () => {
      if (busy) return;
      busy = true;
      try { await keeperTick(log); } catch (e: any) { stats.errors++; stats.lastError = String(e?.message ?? e).slice(0, 200); }
      finally { busy = false; }
    }, config.keeperIntervalMs);
    log.info({ chain: chain.id, keeper: account?.address, book, everyMs: config.keeperIntervalMs }, "keeper started");
    return () => { clearInterval(timer); stats.running = false; };
  }

  return { stats, tick: keeperTick, start: startKeeper };
}
