// One place that describes every chain the exchange can run on. The contracts scripts, API, indexer, customer app
// and admin console all read this, so adding a chain means adding one entry here.
//
// ONE app serves every chain of the active environment. CHAIN_ENV (an environment variable, like in the CEX app)
// decides which group is live:
//   local    a throw-away Hardhat chain used only by developers and the automated tests (it can fast-forward time)
//   testnet  Sepolia and BNB Smart Chain testnet (free test coins; faucet and stand-in pools are on)
//   mainnet  real networks. Refused at startup unless ALLOW_MAINNET=true and the database is marked "mainnet".

export type ChainEnv = "local" | "testnet" | "mainnet";
export type NetworkId = "local" | "sepolia" | "bsc-testnet" | "ethereum" | "bsc";

export const CHAIN_ENVS: ChainEnv[] = ["local", "testnet", "mainnet"];
export const isChainEnv = (v: unknown): v is ChainEnv => CHAIN_ENVS.includes(v as ChainEnv);

export interface NetworkInfo {
  id: NetworkId;
  /** Which environment this chain belongs to. */
  env: ChainEnv;
  chainId: number;
  name: string;                              // shown in the UI
  shortName: string;                         // badge text
  /** The coin that pays gas on this chain. */
  native: { symbol: string; name: string; decimals: 18 };
  /** What the wrapped native token is called on this chain (the router wraps native into it). `address` is set where the canonical contract already exists (mainnets). */
  wrapped: { symbol: string; name: string; color: string; address?: string };
  /**
   * A mintable test token that stands in for the native coin in the DEEP pools. The wrapped coin is backed 1:1 by the
   * scarce testnet coin, so pools made of it stay tiny; pools made of this stand-in can be as deep as a demo needs.
   * (Pools of the real wrapped coin still exist, so native-coin swaps and wrapping work.)
   */
  standIn?: { symbol: string; name: string; color: string };
  /** Seed price of the native coin in USD. Test networks have no market, so this only shapes the initial pools. */
  nativePriceUsd: number;
  rpcUrls: string[];                         // first = primary, the rest = fallbacks
  explorer: string | null;
  faucetUrl: string | null;                  // where a user gets free native coin for gas
  testnet: boolean;
  /** Native coin wrapped into each native-paired pool when seeding a public testnet (it is the scarce resource there). */
  seedNativePerPool: string;
  /** Native coin the in-app faucet sends with each claim, for gas. */
  faucetNativeDrip: string;
  confirmations: number;                     // indexer confirmations (public chains can re-org)
  pollMs: number;                            // indexer polling interval
}

export const NETWORKS: Record<NetworkId, NetworkInfo> = {
  local: {
    id: "local", env: "local", chainId: 31337, name: "Hardhat Local", shortName: "LOCAL DEVNET",
    native: { symbol: "ETH", name: "Ether", decimals: 18 },
    wrapped: { symbol: "WETH", name: "Wrapped Ether", color: "#627EEA" },
    nativePriceUsd: 3000,
    rpcUrls: ["http://127.0.0.1:8545"], explorer: null, faucetUrl: null, testnet: true,
    seedNativePerPool: "0", faucetNativeDrip: "1", confirmations: 0, pollMs: 1500,
  },
  sepolia: {
    id: "sepolia", env: "testnet", chainId: 11155111, name: "Sepolia", shortName: "SEPOLIA TESTNET",
    native: { symbol: "ETH", name: "Sepolia Ether", decimals: 18 },
    wrapped: { symbol: "WETH", name: "Wrapped Ether", color: "#627EEA" },
    standIn: { symbol: "mETH", name: "Mock Ether (test)", color: "#627EEA" },
    nativePriceUsd: 3000,
    rpcUrls: ["https://ethereum-sepolia-rpc.publicnode.com", "https://11155111.rpc.thirdweb.com"],
    explorer: "https://sepolia.etherscan.io", faucetUrl: "https://cloud.google.com/application/web3/faucet/ethereum/sepolia",
    testnet: true, seedNativePerPool: "0.006", faucetNativeDrip: "0.002", confirmations: 2, pollMs: 6000,
  },
  "bsc-testnet": {
    id: "bsc-testnet", env: "testnet", chainId: 97, name: "BNB Smart Chain Testnet", shortName: "BNB TESTNET",
    native: { symbol: "tBNB", name: "Test BNB", decimals: 18 },
    wrapped: { symbol: "WBNB", name: "Wrapped BNB", color: "#F3BA2F" },
    standIn: { symbol: "mBNB", name: "Mock BNB (test)", color: "#F3BA2F" },
    nativePriceUsd: 600,
    // publicnode first: Binance's own seed nodes reject eth_getLogs ("limit exceeded"), which the indexer needs
    rpcUrls: ["https://bsc-testnet-rpc.publicnode.com", "https://data-seed-prebsc-1-s1.bnbchain.org:8545", "https://data-seed-prebsc-2-s1.bnbchain.org:8545"],
    explorer: "https://testnet.bscscan.com", faucetUrl: "https://www.bnbchain.org/en/testnet-faucet",
    // the official faucet pays out well under 1 tBNB a day, so the seed stays small
    testnet: true, seedNativePerPool: "0.01", faucetNativeDrip: "0.002", confirmations: 3, pollMs: 4000,
  },
  // ---- mainnets: listed so CHAIN_ENV=mainnet works, but a chain only goes live once deployments/<id>.json exists.
  // Nothing is deployed on any mainnet. They have no faucet, no stand-in token and no seeded prices.
  ethereum: {
    id: "ethereum", env: "mainnet", chainId: 1, name: "Ethereum", shortName: "ETHEREUM",
    native: { symbol: "ETH", name: "Ether", decimals: 18 },
    wrapped: { symbol: "WETH", name: "Wrapped Ether", color: "#627EEA", address: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2" },
    nativePriceUsd: 0,
    rpcUrls: ["https://ethereum-rpc.publicnode.com"],
    explorer: "https://etherscan.io", faucetUrl: null, testnet: false,
    seedNativePerPool: "0", faucetNativeDrip: "0", confirmations: 12, pollMs: 6000,
  },
  bsc: {
    id: "bsc", env: "mainnet", chainId: 56, name: "BNB Smart Chain", shortName: "BNB CHAIN",
    native: { symbol: "BNB", name: "BNB", decimals: 18 },
    wrapped: { symbol: "WBNB", name: "Wrapped BNB", color: "#F3BA2F", address: "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c" },
    nativePriceUsd: 0,
    rpcUrls: ["https://bsc-rpc.publicnode.com", "https://bsc-dataseed.bnbchain.org"],
    explorer: "https://bscscan.com", faucetUrl: null, testnet: false,
    seedNativePerPool: "0", faucetNativeDrip: "0", confirmations: 15, pollMs: 3000,
  },
};

export const NETWORK_IDS = Object.keys(NETWORKS) as NetworkId[];

/** Ports of the one app (every environment uses the same ones; a CHAIN_ENV runs at a time). */
export const APP_PORTS = { web: 3110, admin: 3120, api: 4110 } as const;
/** Default database per environment: a testnet app can never touch mainnet data. */
export const DEFAULT_DB: Record<ChainEnv, string> = { local: "dex_local", testnet: "dex_testnet", mainnet: "dex_mainnet" };

/** Every chain of an environment, in display order. */
export const chainsForEnv = (env: ChainEnv): NetworkInfo[] => NETWORK_IDS.map((id) => NETWORKS[id]).filter((n) => n.env === env);
/** The user-facing chains of an environment (the same list; kept as a name the apps read). */
export const PUBLIC_NETWORK_IDS = NETWORK_IDS.filter((n) => NETWORKS[n].env === "testnet");

export function networkInfo(id: string | undefined): NetworkInfo {
  const n = NETWORKS[(id ?? "local") as NetworkId];
  if (!n) throw new Error(`Unknown network "${id}". Known: ${NETWORK_IDS.join(", ")}`);
  return n;
}
export const networkByChainId = (chainId: number): NetworkInfo | undefined => Object.values(NETWORKS).find((n) => n.chainId === chainId);

/** "bsc-testnet" -> "BSC_TESTNET": the prefix of that chain's environment variables (BSC_TESTNET_RPC_URL, ...). */
export const envPrefix = (id: NetworkId) => id.toUpperCase().replace(/-/g, "_");
/** "bsc-testnet" -> "bsc_testnet": the Postgres schema that holds that chain's data. */
export const schemaName = (id: NetworkId) => id.replace(/-/g, "_");

type Env = Record<string, string | undefined>;
/** RPC endpoints for a chain: <PREFIX>_RPC_URL (and _RPC_URL_FALLBACK) win over the built-in public ones. */
export function rpcUrlsFor(id: NetworkId, env: Env = {}): string[] {
  const p = envPrefix(id);
  const own = [env[`${p}_RPC_URL`], env[`${p}_RPC_URL_FALLBACK`]].filter((u): u is string => !!u && u.trim() !== "").map((u) => u.trim());
  return own.length ? own : NETWORKS[id].rpcUrls;
}
/** A chain can be switched off with <PREFIX>_ENABLED=false without touching code. */
export const chainEnabledByEnv = (id: NetworkId, env: Env = {}) => env[`${envPrefix(id)}_ENABLED`] !== "false";

// ---------------------------------------------------------------------------------------------- live market prices
// Live market prices for the assets the test tokens imitate (BNB, ETH, BTC, LINK). Test networks have no market, so
// the pools are sized from these real prices and the API keeps them in the database for the app to show.
// Sources, in order: Binance public ticker, its market-data mirror, then CoinGecko. No API key is needed.

/** Which real asset each token symbol follows. Stablecoins follow $1 and NOVA is the app's own token ($0.50). */
export const MARKET_REFS: Record<string, { binance: string; coingecko: string; label: string }> = {
  WETH: { binance: "ETHUSDT", coingecko: "ethereum", label: "ETH" },
  mETH: { binance: "ETHUSDT", coingecko: "ethereum", label: "ETH" },
  WBNB: { binance: "BNBUSDT", coingecko: "binancecoin", label: "BNB" },
  mBNB: { binance: "BNBUSDT", coingecko: "binancecoin", label: "BNB" },
  tWBTC: { binance: "BTCUSDT", coingecko: "bitcoin", label: "BTC" },
  tLINK: { binance: "LINKUSDT", coingecko: "chainlink", label: "LINK" },
};
export const FIXED_PRICES: Record<string, number> = { tUSDC: 1, tUSDT: 1, tDAI: 1, NOVA: 0.5 };

export interface MarketPrices { prices: Record<string, number>; source: string; fetchedAt: number }

async function getJson(url: string, ms = 8000): Promise<any> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) throw new Error(`${url} -> HTTP ${r.status}`);
    return await r.json();
  } finally { clearTimeout(t); }
}

/** One price per symbol in MARKET_REFS (plus the fixed ones). Throws if no source answers. */
export async function fetchMarketPrices(): Promise<MarketPrices> {
  const pairs = [...new Set(Object.values(MARKET_REFS).map((r) => r.binance))];
  const q = encodeURIComponent(JSON.stringify(pairs));
  const errors: string[] = [];
  const byPair = async (base: string, source: string) => {
    const rows: { symbol: string; price: string }[] = await getJson(`${base}/api/v3/ticker/price?symbols=${q}`);
    const m = Object.fromEntries(rows.map((r) => [r.symbol, Number(r.price)]));
    const prices: Record<string, number> = { ...FIXED_PRICES };
    for (const [sym, ref] of Object.entries(MARKET_REFS)) {
      const p = m[ref.binance];
      if (!(p > 0)) throw new Error(`no ${ref.binance} price`);
      prices[sym] = p;
    }
    return { prices, source, fetchedAt: Date.now() };
  };
  for (const [base, name] of [["https://api.binance.com", "Binance"], ["https://data-api.binance.vision", "Binance (mirror)"]] as const) {
    try { return await byPair(base, name); } catch (e: any) { errors.push(String(e.message ?? e)); }
  }
  try {
    const ids = [...new Set(Object.values(MARKET_REFS).map((r) => r.coingecko))].join(",");
    const j = await getJson(`https://api.coingecko.com/api/v3/simple/price?ids=${ids}&vs_currencies=usd`);
    const prices: Record<string, number> = { ...FIXED_PRICES };
    for (const [sym, ref] of Object.entries(MARKET_REFS)) {
      const p = j?.[ref.coingecko]?.usd;
      if (!(p > 0)) throw new Error(`no ${ref.coingecko} price`);
      prices[sym] = p;
    }
    return { prices, source: "CoinGecko", fetchedAt: Date.now() };
  } catch (e: any) { errors.push(String(e.message ?? e)); }
  throw new Error(`could not fetch market prices: ${errors.join("; ")}`);
}
