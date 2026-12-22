import { defineChain } from "viem";
import { sepolia } from "viem/chains";
import deployment from "@/config/deployment.json";

export const NETWORK = (process.env.NEXT_PUBLIC_NETWORK ?? "local") as "local" | "sepolia";
export const IS_LOCAL = NETWORK === "local";
export const APP_NAME = process.env.NEXT_PUBLIC_APP_NAME ?? "NovaSwap";
export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://127.0.0.1:4110";
export const RPC_URL =
  process.env.NEXT_PUBLIC_RPC_URL ?? (IS_LOCAL ? "http://127.0.0.1:8545" : "https://ethereum-sepolia-rpc.publicnode.com");
export const WALLETCONNECT_PROJECT_ID = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID ?? "";
export const ENABLE_DEMO_WALLET = (process.env.NEXT_PUBLIC_ENABLE_DEMO_WALLET ?? (IS_LOCAL ? "true" : "false")) === "true";
export const EXPLORER_URL = IS_LOCAL ? null : "https://sepolia.etherscan.io";

export const localChain = defineChain({
  id: 31337,
  name: "Hardhat Local",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [RPC_URL] } },
  testnet: true,
});

export const activeChain = IS_LOCAL ? localChain : sepolia;
export const CHAIN_ID = deployment.chainId;

export const CONTRACTS = {
  router: deployment.contracts.router as `0x${string}`,
  factory: deployment.contracts.factory as `0x${string}`,
  weth: deployment.contracts.weth as `0x${string}`,
  limitOrderBook: ((deployment.contracts as Record<string, string>).limitOrderBook ?? "") as `0x${string}`,
  dcaVault: ((deployment.contracts as Record<string, string>).dcaVault ?? "") as `0x${string}`,
  farm: ((deployment.contracts as Record<string, string>).farm ?? "") as `0x${string}`,
  launchpad: ((deployment.contracts as Record<string, string>).launchpad ?? "") as `0x${string}`,
};
export const LAUNCHPAD_ENABLED = !!CONTRACTS.launchpad;
export const FARMS_ENABLED = !!CONTRACTS.farm;
export const LIMIT_ORDERS_ENABLED = !!CONTRACTS.limitOrderBook;
export const DCA_ENABLED = !!CONTRACTS.dcaVault;

export const txUrl = (hash: string) => (EXPLORER_URL ? `${EXPLORER_URL}/tx/${hash}` : null);
export const addressUrl = (a: string) => (EXPLORER_URL ? `${EXPLORER_URL}/address/${a}` : null);

// Hardhat accounts #9 and #10 (never used by the seed script): fresh wallets for the demo.
export const DEMO_ACCOUNTS = [
  "0xa0Ee7A142d267C1f36714E4a8F75612F20a79720",
  "0xBcd4042DE499D14e55001CcbB24a551F3b954096",
] as const;

