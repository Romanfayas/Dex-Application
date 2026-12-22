import { defineChain } from "viem";
import { sepolia } from "viem/chains";

// The admin console is its own app: it shares nothing with the user app except the API and the chain.
export const APP_NAME = "NovaSwap Admin";
export const NETWORK = (process.env.NEXT_PUBLIC_NETWORK ?? "local") as "local" | "sepolia";
export const IS_LOCAL = NETWORK === "local";
export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://127.0.0.1:4110";
export const USER_APP_URL = process.env.NEXT_PUBLIC_USER_APP_URL ?? "http://localhost:3110";
export const RPC_URL = process.env.NEXT_PUBLIC_RPC_URL ?? (IS_LOCAL ? "http://127.0.0.1:8545" : "https://ethereum-sepolia-rpc.publicnode.com");
export const WALLETCONNECT_PROJECT_ID = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID ?? "";
/** Local-only convenience wallets (Hardhat accounts). Never enabled outside the local build. */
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

export const txUrl = (hash: string) => (EXPLORER_URL ? `${EXPLORER_URL}/tx/${hash}` : null);
export const addressUrl = (a: string) => (EXPLORER_URL ? `${EXPLORER_URL}/address/${a}` : null);

/** Hardhat #0 = the deployer = contract owner. */
export const DEMO_ADMIN_ACCOUNT = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266" as const;
/** Hardhat #9: an ordinary account, so the "not an admin" screen can be seen locally. */
export const DEMO_USER_ACCOUNT = "0xa0Ee7A142d267C1f36714E4a8F75612F20a79720" as const;
