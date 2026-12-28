// Every chain the app serves, for the active CHAIN_ENV. ONE API process holds all of them:
//
//   registry (@dex/networks)  +  deployments/<id>.json  +  <PREFIX>_RPC_URL / <PREFIX>_ENABLED  ->  a Chain
//
// A chain that is switched off, not deployed yet or pointed at the wrong RPC stays in the list as *disabled* with the
// reason, so the apps can say why instead of the whole API failing. Each Chain owns its Postgres schema (own tables),
// its RPC clients, its faucet/keeper wallet queue and its caches, so chains can never mix data or nonces.
//
// Request handlers do not pass the chain around: the server resolves it from `?chain=` / `x-chain` once per request
// and runs the handler inside it (AsyncLocalStorage). `pool`, `net`, `deployment` and `publicClient` below always
// mean "the chain of the current request" (or of the background job being run with runOnChain).
import { AsyncLocalStorage } from "node:async_hooks";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import pg from "pg";
import { createPublicClient, defineChain, fallback, http, type Chain as ViemChain, type PublicClient } from "viem";
import { chainEnabledByEnv, chainsForEnv, envPrefix, rpcUrlsFor, schemaName, type NetworkId, type NetworkInfo } from "@dex/networks";
import { config } from "./config.js";
import { createFaucet, type Faucet } from "./lib/faucet.js";
import type { Keeper } from "./keeper.js";

export interface DeployedToken {
  symbol: string; name: string; decimals: number; address: string; color?: string; isTest: boolean;
}
export interface Deployment {
  network: string; chainId: number; deployBlock: number; deployer: string; notDeployed?: boolean;
  contracts: { weth: string; factory: string; router: string; limitOrderBook?: string; dcaVault?: string; farm?: string; rewardToken?: string; launchpad?: string };
  tokens: DeployedToken[];
}

export interface Chain {
  id: NetworkId;
  net: NetworkInfo;
  schema: string;
  deployment: Deployment;
  rpcUrls: string[];
  pool: pg.Pool;
  viemChain: ViemChain;
  publicClient: PublicClient;
  faucet: Faucet;
  keeper: Keeper | null;
  /** Latest live market price per token symbol (USD), filled by lib/market.ts. */
  marketCache: Map<string, { price: number; source: string; updatedAt: number }>;
  /** Per-chain scratch space for small caches that live next to the route that uses them. */
  scratch: Map<string, unknown>;
  /** Wallet transactions on this chain are sent one at a time so nonces never collide. */
  serial<T>(fn: () => Promise<T>): Promise<T>;
}

/** One entry per chain of the environment: usable (chain set) or disabled (reason set). */
export interface ChainSlot {
  id: NetworkId;
  net: NetworkInfo;
  enabled: boolean;
  reason?: string;
  chain?: Chain;
}

export class ChainError extends Error {
  constructor(public code: "unknown_chain" | "chain_disabled", message: string, public status = 400) { super(message); }
}

const slots = new Map<NetworkId, ChainSlot>();
const als = new AsyncLocalStorage<Chain>();

const readDeployment = (id: NetworkId): { deployment?: Deployment; reason?: string } => {
  const file = resolve(config.deploymentsDir, `${id}.json`);
  if (!existsSync(file)) return { reason: `contracts are not deployed yet (deployments/${id}.json is missing)` };
  let d: Deployment;
  try { d = JSON.parse(readFileSync(file, "utf8")); } catch { return { reason: `deployments/${id}.json is not valid JSON` }; }
  if (d.notDeployed || !d.contracts?.factory || !d.contracts?.router) return { reason: "contracts are not deployed yet" };
  return { deployment: d };
};

function buildChain(net: NetworkInfo, deployment: Deployment, rpcUrls: string[]): Chain {
  const schema = schemaName(net.id);
  const viemChain = defineChain({ id: net.chainId, name: net.name, nativeCurrency: net.native, rpcUrls: { default: { http: rpcUrls } } });
  const publicClient = createPublicClient({
    chain: viemChain,
    transport: rpcUrls.length > 1 ? fallback(rpcUrls.map((u) => http(u)), { rank: false }) : http(rpcUrls[0]),
  }) as PublicClient;
  // search_path puts every unqualified table name of this app into the chain's own schema
  const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 8, options: `-c search_path=${schema},public` });
  let queue: Promise<unknown> = Promise.resolve();
  const chain: Chain = {
    id: net.id, net, schema, deployment, rpcUrls, pool, viemChain, publicClient,
    faucet: undefined as unknown as Faucet, keeper: null,
    marketCache: new Map(), scratch: new Map(),
    serial: <T,>(fn: () => Promise<T>) => { const run = queue.then(fn, fn); queue = run.catch(() => undefined); return run; },
  };
  chain.faucet = createFaucet(chain);
  return chain;
}

/** Builds the list of chains for CHAIN_ENV. Safe to call once at startup. */
export async function initChains(log: { info: (o: any, m?: string) => void; warn: (o: any, m?: string) => void }): Promise<ChainSlot[]> {
  for (const net of chainsForEnv(config.chainEnv)) {
    const p = envPrefix(net.id);
    if (!chainEnabledByEnv(net.id, process.env)) { slots.set(net.id, { id: net.id, net, enabled: false, reason: `switched off (${p}_ENABLED=false)` }); continue; }
    const { deployment, reason } = readDeployment(net.id);
    if (!deployment) { slots.set(net.id, { id: net.id, net, enabled: false, reason }); continue; }
    if (deployment.chainId !== net.chainId) {
      slots.set(net.id, { id: net.id, net, enabled: false, reason: `deployment file is for chain ${deployment.chainId}, expected ${net.chainId}` }); continue;
    }
    const rpcUrls = rpcUrlsFor(net.id, process.env);
    const chain = buildChain(net, deployment, rpcUrls);
    // the RPC must really be this chain (a mis-pasted URL must never sign or index on the wrong network)
    try {
      const reported = await Promise.race([chain.publicClient.getChainId(), new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), 8000))]);
      if (reported !== net.chainId) {
        await chain.pool.end().catch(() => {});
        slots.set(net.id, { id: net.id, net, enabled: false, reason: `RPC reports chain ${reported}, expected ${net.chainId} - check ${p}_RPC_URL` });
        continue;
      }
    } catch (e: any) {
      log.warn({ chain: net.id, err: String(e?.message ?? e) }, "RPC not reachable at startup (chain stays enabled; health shows it as degraded)");
    }
    slots.set(net.id, { id: net.id, net, enabled: true, chain });
  }
  const all = [...slots.values()];
  log.info({ env: config.chainEnv, enabled: all.filter((s) => s.enabled).map((s) => s.id), disabled: all.filter((s) => !s.enabled).map((s) => `${s.id}: ${s.reason}`) }, "chains");
  return all;
}

export const allSlots = (): ChainSlot[] => [...slots.values()];
export const enabledChains = (): Chain[] => allSlots().flatMap((s) => (s.enabled && s.chain ? [s.chain] : []));
export function defaultChain(): Chain | null {
  const list = enabledChains();
  return list.find((c) => c.id === config.defaultChain) ?? list[0] ?? null;
}

/** The chain a request asks for: by id ("sepolia") or by chain id (11155111); none = the default chain. */
export function resolveChain(ref?: string | null): Chain {
  const want = (ref ?? "").trim().toLowerCase();
  if (!want) {
    const d = defaultChain();
    if (!d) throw new ChainError("chain_disabled", "No chain is enabled", 503);
    return d;
  }
  const slot = [...slots.values()].find((s) => s.id === want || String(s.net.chainId) === want);
  if (!slot) throw new ChainError("unknown_chain", `Unknown chain "${ref}". Available: ${[...slots.keys()].join(", ")}`);
  if (!slot.enabled || !slot.chain) throw new ChainError("chain_disabled", `${slot.net.name} is not available: ${slot.reason}`, 503);
  return slot.chain;
}

// ---------------------------------------------------------------------------------------------- current chain
export const runOnChain = <T,>(chain: Chain, fn: () => T): T => als.run(chain, fn);
export function currentChain(): Chain {
  const c = als.getStore();
  if (!c) throw new Error("No chain selected: this code must run inside a request or runOnChain()");
  return c;
}

/** An object whose members are looked up on the current chain every time they are used. */
function viaChain<T extends object>(pick: (c: Chain) => T): T {
  return new Proxy({} as T, {
    get(_t, key) { const target = pick(currentChain()); const v = Reflect.get(target, key); return typeof v === "function" ? v.bind(target) : v; },
    has(_t, key) { return Reflect.has(pick(currentChain()), key); },
    ownKeys() { return Reflect.ownKeys(pick(currentChain())); },
    getOwnPropertyDescriptor(_t, key) { const d = Reflect.getOwnPropertyDescriptor(pick(currentChain()), key); return d ? { ...d, configurable: true } : undefined; },
  });
}

/** The current chain's registry entry, deployment, RPC client and live-price cache. */
export const net = viaChain((c) => c.net);
export const deployment = viaChain((c) => c.deployment);
export const publicClient = viaChain((c) => c.publicClient as object) as PublicClient;
export const marketCache = viaChain((c) => c.marketCache) as Chain["marketCache"];
export const faucet = viaChain((c) => c.faucet as object) as Faucet;

/** Wallets that may send on-chain admin transactions on the current chain: its deployer (owns the contracts) plus ADMIN_ADDRESSES. */
export const adminAddressesFor = (c: Chain): string[] => [...new Set([c.deployment.deployer.toLowerCase(), ...config.adminAddresses])];
export const adminAddresses = (): string[] => adminAddressesFor(currentChain());
export const isAdminWallet = (a: string): boolean => adminAddresses().includes(a.toLowerCase());

/** Run `fn` once for every enabled chain (each inside its own context); errors on one chain do not stop the others. */
export async function forEachChain<T>(fn: (c: Chain) => Promise<T>): Promise<{ chain: Chain; value?: T; error?: string }[]> {
  return Promise.all(enabledChains().map((chain) => runOnChain(chain, async () => {
    try { return { chain, value: await fn(chain) }; } catch (e: any) { return { chain, error: String(e?.shortMessage ?? e?.message ?? e) }; }
  })));
}

export async function closeChains() {
  await Promise.all(enabledChains().map((c) => c.pool.end().catch(() => {})));
}
