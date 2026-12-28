import { API_URL, NETWORK } from "./config";
import type { ApiChain, ApiDcaPlan, ApiFarms, ApiLaunch, ApiOrder, DiscoverTab, ApiPool, ApiQuote, ApiToken, Candle, GlobalStats, Health, HistoryItem, PoolTx, Position } from "./types";

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public data?: any) { super(message); }
}

/** Every request names the chain the visitor is on (the API serves all chains of the environment). */
export const withChain = (path: string) => `${path}${path.includes("?") ? "&" : "?"}chain=${NETWORK}`;

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}${withChain(path)}`, { ...init, headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
  } catch {
    throw new ApiError(0, "network", "Cannot reach the API");
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, body?.error?.code ?? "error", body?.error?.message ?? res.statusText, body?.error);
  return body as T;
}

export const api = {
  health: () => req<Health>("/healthz"),
  chains: () => req<{ env: string; default: string | null; chains: ApiChain[] }>("/v1/chains"),
  tokens: () => req<{ tokens: ApiToken[] }>("/v1/tokens").then((r) => r.tokens),
  discover: (tab: DiscoverTab, limit = 20) => req<{ tab: DiscoverTab; tokens: ApiToken[] }>(`/v1/discover?tab=${tab}&limit=${limit}`).then((r) => r.tokens),
  token: (a: string) => req<{ token: ApiToken; pools: ApiPool[] }>(`/v1/tokens/${a}`),
  tokenPrices: (a: string, days = 7) => req<{ points: { time: number; price: number }[] }>(`/v1/tokens/${a}/prices?days=${days}`).then((r) => r.points),
  pools: (q: { sort?: string; search?: string; limit?: number } = {}) => {
    const p = new URLSearchParams();
    Object.entries(q).forEach(([k, v]) => v !== undefined && v !== "" && p.set(k, String(v)));
    return req<{ total: number; pools: ApiPool[] }>(`/v1/pools?${p}`);
  },
  pool: (a: string) => req<{ pool: ApiPool }>(`/v1/pools/${a}`).then((r) => r.pool),
  candles: (a: string, interval: string, invert: boolean, limit = 500) =>
    req<{ candles: Candle[] }>(`/v1/pools/${a}/candles?interval=${interval}&invert=${invert}&limit=${limit}`).then((r) => r.candles),
  poolTxs: (a: string, limit = 25) => req<{ transactions: PoolTx[] }>(`/v1/pools/${a}/transactions?limit=${limit}`).then((r) => r.transactions),
  stats: () => req<GlobalStats>("/v1/stats/global"),
  history: (acct: string) => req<{ items: HistoryItem[] }>(`/v1/accounts/${acct}/history?limit=60`).then((r) => r.items),
  positions: (acct: string) => req<{ positions: Position[] }>(`/v1/accounts/${acct}/positions`).then((r) => r.positions),
  orders: (acct: string, status: "open" | "closed" | "all" = "all") =>
    req<{ orders: ApiOrder[] }>(`/v1/accounts/${acct}/orders?status=${status}&limit=50`).then((r) => r.orders),
  dcaPlans: (acct: string) => req<{ plans: ApiDcaPlan[] }>(`/v1/accounts/${acct}/dca`).then((r) => r.plans),
  farms: (acct?: string) => req<ApiFarms>(`/v1/farms${acct ? `?account=${acct}` : ""}`),
  launches: (creator?: string) => req<{ enabled: boolean; launches: ApiLaunch[] }>(`/v1/launches${creator ? `?creator=${creator}` : ""}`).then((r) => r.launches),
  quote: (tokenIn: string, tokenOut: string, amountIn: string) =>
    req<ApiQuote>(`/v1/quote?tokenIn=${tokenIn}&tokenOut=${tokenOut}&amountIn=${amountIn}`),
  faucetStatus: (address: string) =>
    req<{
      address: string;
      cooldownSec: number;
      claimed: Record<string, { amount: string; txHash: string | null; claimedAt: string; nextClaimAt: string; retryAfterSec: number }>;
    }>(`/v1/faucet/status?address=${encodeURIComponent(address)}`),
  faucet: (address: string, token: string) =>
    req<{ ok: boolean; txHash: string; symbol: string; amount: string; decimals: number; nextClaimAt?: string; retryAfterSec?: number }>("/v1/faucet", {
      method: "POST", body: JSON.stringify({ address, token }),
    }),
};
