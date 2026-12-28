import { defineChain, type Chain as ViemChain } from "viem";
import { bsc, bscTestnet, mainnet, sepolia } from "viem/chains";
import { APP_PORTS, chainsForEnv, isChainEnv, networkInfo, type ChainEnv, type NetworkId, type NetworkInfo } from "@dex/networks";

// The admin console is its own app but, like the customer app, ONE console manages every chain of the environment
// (NEXT_PUBLIC_CHAIN_ENV, the same switch as the API). The operator picks the chain in the header; the names below that
// describe "the current chain" (NETWORK, net, NATIVE_SYMBOL, ...) are live bindings and the console remounts on a change.
export const APP_NAME = "NovaSwap Admin";
const rawEnv = (process.env.NEXT_PUBLIC_CHAIN_ENV ?? "testnet").toLowerCase();
export const CHAIN_ENV: ChainEnv = isChainEnv(rawEnv) ? rawEnv : "testnet";
export const IS_LOCAL = CHAIN_ENV === "local";
export const IS_MAINNET = CHAIN_ENV === "mainnet";
export const CHAINS: NetworkInfo[] = chainsForEnv(CHAIN_ENV);

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? `http://127.0.0.1:${APP_PORTS.api}`;
export const USER_APP_URL = process.env.NEXT_PUBLIC_USER_APP_URL ?? `http://localhost:${APP_PORTS.web}`;
export const WALLETCONNECT_PROJECT_ID = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID ?? "";
/** Local-only convenience wallets (Hardhat accounts). Never enabled outside the local environment. */
export const ENABLE_DEMO_WALLET = (process.env.NEXT_PUBLIC_ENABLE_DEMO_WALLET ?? (IS_LOCAL ? "true" : "false")) === "true";

export const localChain = defineChain({
  id: 31337,
  name: "Hardhat Local",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [networkInfo("local").rpcUrls[0]] } },
  testnet: true,
});
const VIEM: Record<NetworkId, ViemChain> = { local: localChain, sepolia, "bsc-testnet": bscTestnet, ethereum: mainnet, bsc } as Record<NetworkId, ViemChain>;
export const VIEM_CHAINS: ViemChain[] = CHAINS.map((c) => VIEM[c.id]);

// ---- current chain (live bindings, reassigned by applyChain only)
export let NETWORK: NetworkId = CHAINS[0].id;
export let net: NetworkInfo = CHAINS[0];
export let NATIVE_SYMBOL = net.native.symbol;
export let RPC_URL: string = net.rpcUrls[0];
export let EXPLORER_URL: string | null = net.explorer;
export let activeChain: ViemChain = VIEM[NETWORK];

const listeners = new Set<() => void>();
export function applyChain(id: string): boolean {
  const n = CHAINS.find((c) => c.id === id);
  if (!n) return false;
  NETWORK = n.id; net = n; NATIVE_SYMBOL = n.native.symbol; RPC_URL = n.rpcUrls[0]; EXPLORER_URL = n.explorer; activeChain = VIEM[n.id];
  listeners.forEach((l) => l());
  return true;
}
export const subscribeChain = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };
export const currentChainId = (): NetworkId => NETWORK;

const STORE_KEY = "nova.admin.chain";
export function storedChainId(): NetworkId | null {
  try { const v = sessionStorage.getItem(STORE_KEY); return CHAINS.find((c) => c.id === v)?.id ?? null; } catch { return null; }
}
export function rememberChain(id: NetworkId) { try { sessionStorage.setItem(STORE_KEY, id); } catch { /* not remembered */ } }

export const txUrl = (hash: string) => (EXPLORER_URL ? `${EXPLORER_URL}/tx/${hash}` : null);
export const addressUrl = (a: string) => (EXPLORER_URL ? `${EXPLORER_URL}/address/${a}` : null);

/** Hardhat #0 = the deployer = contract owner. */
export const DEMO_ADMIN_ACCOUNT = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266" as const;
/** Hardhat #9: an ordinary account, so the "not an admin" screen can be seen locally. */
export const DEMO_USER_ACCOUNT = "0xa0Ee7A142d267C1f36714E4a8F75612F20a79720" as const;
