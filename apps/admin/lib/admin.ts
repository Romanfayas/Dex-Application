import { API_URL } from "./config";
import { ApiError, withChain } from "./api";
import type { ApiToken } from "./types";

export interface AdminOverview {
  now: number; network: string; chainId: number; admins: string[]; adminEmails: number;
  health: { db: { ok: boolean; ms: number }; rpc: { ok: boolean; blockNumber: number | null; ms: number | null }; indexer: { lastBlock: number; lagBlocks: number | null; stale: boolean; updatedAt: string } | null };
  stats: { tvlUsd: number; volume24hUsd: number; tx24h: number; swaps: number; pools: number; tokens: number; traders: number; orders: Record<string, number>; plans: Record<string, number>; flags: number };
  keeper: { running: boolean; paused: boolean; enabled: boolean; address: string | null; filled: number; refunded: number; dcaExecuted: number; errors: number; lastTick: number; lastError: string; intervalMs: number; balanceWei: string | null };
  faucet: { enabled: boolean; address: string | null; balanceWei: string | null; claims24h: number; cooldownSec: number; usdPerClaim: number };
  farm: { address: string; owner: string; rewardPerDay: number; availableRewards: string; pools: number; runwayDays: number | null } | null;
  contracts: Record<string, string>;
}
export interface AdminOrder {
  id: string; maker: string; status: string; tokenIn: ApiToken; tokenOut: ApiToken; amountIn: string; minAmountOut: string; amountOut: string | null;
  expiry: string; createdAt: string; closedAt: string | null; createTx: string; closeTx: string | null;
}
export interface AdminPlan {
  id: string; maker: string; status: string; tokenIn: ApiToken; tokenOut: ApiToken; amountPerCycle: string; cyclesTotal: number; cyclesLeft: number;
  intervalSecs: number; nextExec: string; totalIn: string; totalOut: string; createdAt: string;
}
export interface AdminFlag { token: string; status: "flagged" | "hidden"; reason: string; createdBy: string; createdAt: string; symbol: string; name: string }
export interface AdminChainRow {
  id: string; name: string; shortName: string; chainId: number; env: string; native: string; explorer: string | null;
  tvlUsd: number; volume24hUsd: number; fees24hUsd: number; volumeTotalUsd: number; tx24h: number; swaps: number; pools: number; tokens: number; traders: number; faucetClaims24h: number;
  rpc: { ok: boolean; blockNumber: number | null; ms: number | null };
  indexer: { lastBlock: number; lagBlocks: number | null; stale: boolean } | null;
  keeper: { running: boolean; paused: boolean; address: string | null; balanceWei: string | null; filled: number; errors: number };
  faucet: { enabled: boolean; address: string | null; balanceWei: string | null };
}
export interface AdminAllChains {
  env: string;
  totals: { tvlUsd: number; volume24hUsd: number; fees24hUsd: number; volumeTotalUsd: number; swaps: number; tx24h: number; pools: number; traders: number };
  chains: (AdminChainRow | { id: string; name: string; error: string })[];
  disabled: { id: string; name: string; reason?: string }[];
}
export interface AuditEntry { id: string; actor: string; action: string; detail: Record<string, unknown>; txHash: string | null; createdAt: string }

export interface RevenuePolicy {
  feeSwitchEnabled: boolean;
  swapProtocolBps: number;
  limitOrderBps: number;
  dcaBps: number;
  launchFeeEth: number;
  treasurySharePct: number;
  buybackSharePct: number;
  lpIncentiveSharePct: number;
  treasuryAddress: string;
  dailyGasCostUsd: number;
  updatedAt: string;
  updatedBy: string;
  lastSweepAt: string | null;
  sweptTotalUsd: number;
}
export interface RevenueEvent {
  kind: "swap" | "order" | "dca" | "launch";
  id: string;
  title: string;
  subtitle: string;
  amountUsd: number;
  totalFeeUsd: number;
  txHash: string;
  ts: string;
  symbol?: string;
}
export interface AdminRevenue {
  now: number;
  mode: "hybrid_preview";
  network: string;
  chainId: number;
  contractsFeeToSupported: boolean;
  summary: {
    tvlUsd: number;
    poolsCount: number;
    volumeAllTimeUsd: number;
    volume24hUsd: number;
    volume7dUsd: number;
    volume30dUsd: number;
    totalSwapFeesUsd: number;
    swapsAllTime: number;
    swaps24h: number;
    tradersAllTime: number;
    activeDays: number;
    filledOrdersCount: number;
    openOrdersCount: number;
    filledOrdersVolumeUsd: number;
    dcaExecutionsCount: number;
    dcaVolumeUsd: number;
    launchCount: number;
    launchLiquidityEth: number;
    ethPriceUsd: number;
    novaPriceUsd: number;
    farmRewardPerDayNova: number;
  };
  series: Array<{ day: string; volumeUsd: number; feesUsd: number; tvlUsd: number; txCount: number }>;
  topPools: Array<{
    address: string; symbol0: string; symbol1: string; color0: string; color1: string;
    tvlUsd: number; volumeUsd: number; volume24hUsd: number; feesUsd: number; fees24hUsd: number;
    txCount: number; tx24h: number; feeApr: number;
  }>;
  topTraders: Array<{ account: string; swaps: number; volumeUsd: number; feesGeneratedUsd: number; lastSwapAt: string }>;
  recentEvents: RevenueEvent[];
  policy: RevenuePolicy;
}

const SESSION_KEY = "nova.adminSession";
export interface AdminSession { token: string; email: string; expiresAt: number }
export const loadSession = (): AdminSession | null => {
  try { const s = JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? "null") as AdminSession | null; return s && s.expiresAt > Date.now() ? s : null; } catch { return null; }
};
export const saveSession = (s: AdminSession | null) => { if (s) sessionStorage.setItem(SESSION_KEY, JSON.stringify(s)); else sessionStorage.removeItem(SESSION_KEY); };

export async function adminReq<T>(path: string, token: string | null, init: { method?: string; body?: unknown } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}${withChain(path)}`, {
      method: init.method ?? "GET",
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: init.method && init.method !== "GET" ? JSON.stringify(init.body ?? {}) : undefined,
    });
  } catch { throw new ApiError(0, "network", "Cannot reach the API"); }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, body?.error?.code ?? "error", body?.error?.message ?? res.statusText, body?.error);
  return body as T;
}
