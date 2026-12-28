export interface RiskFlag { code: string; level: "info" | "warn" | "high"; label: string; detail: string }
export interface TokenRisk { level: "none" | "info" | "warn" | "high"; flags: RiskFlag[] }
export interface ApiToken {
  address: string; symbol: string; name: string; decimals: number; color: string | null;
  isTest: boolean; isStable: boolean; priceUsd: number; marketPriceUsd?: number | null;
  tvlUsd?: number; volume24hUsd?: number; priceChange24h?: number;
  tx24h?: number; poolCount?: number; firstPoolAt?: string | null; risk?: TokenRisk;
}
export type DiscoverTab = "trending" | "new" | "gainers" | "losers" | "volume";
export interface ApiPool {
  address: string; token0: ApiToken; token1: ApiToken; reserve0: string; reserve1: string; totalSupply: string;
  price0: number; price1: number; tvlUsd: number; volume24hUsd: number; fees24hUsd: number; volumeUsdTotal: number;
  txCount: number; tx24h: number; apr: number; createdAt: string; volume7dUsd?: number; priceChange24h?: number;
}
export interface Candle { time: number; open: number; high: number; low: number; close: number; volumeUsd: number }
export interface PoolTx {
  type: "swap" | "add" | "remove"; txHash: string; account: string; time: string; usd: number;
  amount0: string; amount1: string; direction: "0to1" | "1to0" | null;
}
export interface GlobalStats {
  tvlUsd: number; volume24hUsd: number; fees24hUsd: number; volumeTotalUsd: number; tx24h: number;
  poolCount: number; tokenCount: number; traders: number;
  volumeSeries: { day: string; value: number }[]; tvlSeries: { day: string; value: number }[];
}
export type HistoryItem =
  | { type: "swap"; txHash: string; time: string; usd: number; hops: number; tokenIn: ApiToken; amountIn: string; tokenOut: ApiToken; amountOut: string }
  | { type: "add" | "remove"; txHash: string; time: string; usd: number; pool: string; token0: ApiToken; amount0: string; token1: ApiToken; amount1: string };
export interface Position {
  pool: string; token0: ApiToken; token1: ApiToken; lpBalance: string; share: number; amount0: string; amount1: string; valueUsd: number;
}
export interface Health {
  status: "ok" | "degraded";
  db: { ok: boolean; ms: number };
  rpc: { ok: boolean; blockNumber: number | null; ms: number | null };
  indexer: { lastBlock: number; headBlock: number; lagBlocks: number | null; updatedAt: string; stale: boolean } | null;
}
export interface ApiQuote {
  path: string[]; pools: string[]; symbols: string[]; amounts: string[]; amountOut: string; priceImpactBps: number;
}

export interface ApiOrder {
  id: string; maker: string; tokenIn: ApiToken; tokenOut: ApiToken; amountIn: string; minAmountOut: string;
  limitPrice: number; marketOut: string | null; expiry: string; status: "open" | "filled" | "cancelled" | "expired";
  nativeIn: boolean; nativeOut: boolean; amountOut: string | null; createTx: string; closeTx: string | null;
  createdAt: string; closedAt: string | null;
}

export interface ApiDcaPlan {
  id: string; maker: string; tokenIn: ApiToken; tokenOut: ApiToken; amountPerCycle: string; cyclesTotal: number; cyclesLeft: number; cyclesDone: number;
  intervalSecs: number; minOutPerCycle: string; nextExec: string; status: "active" | "completed" | "cancelled"; nativeIn: boolean; nativeOut: boolean;
  totalIn: string; totalOut: string; refund: string | null; avgPrice: number; createTx: string; createdAt: string; closedAt: string | null;
  executions: { txHash: string; amountIn: string; amountOut: string; time: string }[];
}

export interface ApiFarm {
  pid: number; lpToken: string; kind: "lp" | "single";
  token0: ApiToken | null; token1: ApiToken | null; token: ApiToken | null; pair: string | null;
  allocPoint: string; allocShare: number; totalStaked: string; tvlUsd: number; unitPriceUsd: number;
  rewardPerDay: number; apr: number; aprProjected: boolean; poolApr: number;
  user?: { staked: string; pending: string; wallet: string; allowance: string; stakedUsd: number; pendingUsd: number };
}
export interface ApiFarms {
  enabled: boolean; farm?: string; rewardToken: ApiToken | null; rewardPerDay: number; availableRewards: string; totalTvlUsd: number; farms: ApiFarm[];
}

export interface ApiLaunch {
  lockId: string; creator: string; token: string; pair: string; name: string; symbol: string;
  supply: string; tokensToLiquidity: string; ethLiquidity: string; lpLocked: string; unlockTime: number; launchedAt: number; txHash: string;
  lock: { owner: string; amount: string; unlockTime: number; withdrawn: boolean; secondsLeft: number; locked: boolean };
  indexed: boolean; priceUsd: number; marketCapUsd: number; tvlUsd: number;
}

/** One entry of GET /v1/chains: a chain of this environment, live or not (with the reason). */
export interface ApiChain {
  id: string; chainId: number; name: string; shortName: string; env: string; testnet: boolean;
  native: { symbol: string; name: string; decimals: number }; explorer: string | null; faucetUrl: string | null;
  enabled: boolean; reason: string | null;
}
