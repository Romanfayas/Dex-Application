// Shared deployment/seed configuration (mock USD prices are for seeding realistic ratios only).
export const TOKENS = [
  { symbol: "tUSDC", name: "Test USD Coin", decimals: 6, priceUsd: 1, color: "#2775CA" },
  { symbol: "tUSDT", name: "Test Tether USD", decimals: 6, priceUsd: 1, color: "#26A17B" },
  { symbol: "tDAI", name: "Test Dai", decimals: 18, priceUsd: 1, color: "#F5AC37" },
  { symbol: "tWBTC", name: "Test Wrapped BTC", decimals: 8, priceUsd: 90000, color: "#F7931A" },
  { symbol: "tLINK", name: "Test Chainlink", decimals: 18, priceUsd: 15, color: "#2A5ADA" },
  { symbol: "NOVA", name: "NovaSwap Reward Token", decimals: 18, priceUsd: 0.5, color: "#8B5CF6" },
] as const;

export const WETH_PRICE_USD = 3000;

// [tokenA, tokenB, usd value to put on EACH side]
export const POOLS: [string, string, number][] = [
  ["WETH", "tUSDC", 600_000],
  ["WETH", "tUSDT", 300_000],
  ["WETH", "tDAI", 300_000],
  ["tWBTC", "tUSDC", 900_000],
  ["tWBTC", "WETH", 450_000],
  ["tLINK", "tUSDC", 450_000],
  ["tLINK", "WETH", 150_000],
  ["tUSDC", "tUSDT", 500_000],
  ["tDAI", "tUSDC", 300_000],
  ["NOVA", "tUSDC", 200_000],
];

// Farming: reward emission and which LP pools earn it. Weights are relative allocation points.
export const FARM_REWARD_PER_DAY = 2_000;         // NOVA emitted per day across all pools
export const FARM_FUNDING = 5_000_000;            // NOVA minted into the farm (covers years at this rate)
export const FARM_POOLS: [string, string, number][] = [
  ["WETH", "tUSDC", 40],
  ["tWBTC", "tUSDC", 25],
  ["tLINK", "tUSDC", 15],
  ["NOVA", "tUSDC", 20],
];
// Single-asset staking of the reward token itself (pid appended after LP pools).
export const FARM_STAKE_NOVA_ALLOC = 10;
