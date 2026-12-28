import { defineChain, type Chain as ViemChain } from "viem";
import { bsc, bscTestnet, mainnet, sepolia } from "viem/chains";
import { APP_PORTS, chainsForEnv, isChainEnv, networkInfo, type ChainEnv, type NetworkId, type NetworkInfo } from "@dex/networks";
import local from "@/config/deployments/local.json";
import sepoliaDeployment from "@/config/deployments/sepolia.json";
import bscTestnetDeployment from "@/config/deployments/bsc-testnet.json";
import ethereumDeployment from "@/config/deployments/ethereum.json";
import bscDeployment from "@/config/deployments/bsc.json";

// ONE app serves every chain of its environment (NEXT_PUBLIC_CHAIN_ENV, same switch as the API). The visitor picks the
// chain inside the app; the choice is remembered. The names below that describe "the current chain" (NETWORK, net,
// CONTRACTS, CHAIN_ID, NATIVE_SYMBOL, ...) are live bindings: they change when the visitor switches, and the app
// remounts (see components/layout/ChainProvider) so every component reads the new values.

const rawEnv = (process.env.NEXT_PUBLIC_CHAIN_ENV ?? "testnet").toLowerCase();
export const CHAIN_ENV: ChainEnv = isChainEnv(rawEnv) ? rawEnv : "testnet";
export const IS_LOCAL = CHAIN_ENV === "local";
export const IS_MAINNET = CHAIN_ENV === "mainnet";

type Deployment = typeof local & { notDeployed?: boolean };
const DEPLOYMENTS = {
  local, sepolia: sepoliaDeployment, "bsc-testnet": bscTestnetDeployment, ethereum: ethereumDeployment, bsc: bscDeployment,
} as unknown as Record<NetworkId, Deployment>;

/** Every chain of this environment (live or not), in display order. */
export const CHAINS: NetworkInfo[] = chainsForEnv(CHAIN_ENV);
export const isDeployed = (id: NetworkId) => !DEPLOYMENTS[id].notDeployed;
export const deploymentOf = (id: NetworkId) => DEPLOYMENTS[id];
const FALLBACK: NetworkInfo = CHAINS.find((c) => isDeployed(c.id)) ?? CHAINS[0];

export const APP_NAME = process.env.NEXT_PUBLIC_APP_NAME ?? "NovaSwap";
export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? `http://127.0.0.1:${APP_PORTS.api}`;
export const WALLETCONNECT_PROJECT_ID = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID ?? "";
export const ENABLE_DEMO_WALLET = (process.env.NEXT_PUBLIC_ENABLE_DEMO_WALLET ?? (IS_LOCAL ? "true" : "false")) === "true";

export const localChain = defineChain({
  id: 31337,
  name: "Hardhat Local",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [networkInfo("local").rpcUrls[0]] } },
  testnet: true,
});
const VIEM: Record<NetworkId, ViemChain> = { local: localChain, sepolia, "bsc-testnet": bscTestnet, ethereum: mainnet, bsc } as Record<NetworkId, ViemChain>;
/** viem chain definitions of every chain in this environment (wagmi is configured with all of them). */
export const VIEM_CHAINS: ViemChain[] = CHAINS.map((c) => VIEM[c.id]);

// ---------------------------------------------------------------------------------------------------- current chain
// Live bindings: reassigned by applyChain() only.
export let NETWORK: NetworkId = FALLBACK.id;
export let net: NetworkInfo = FALLBACK;
export let deployment: Deployment = DEPLOYMENTS[FALLBACK.id];
/** True until contracts have been deployed to the current chain (the UI says so instead of failing). */
export let NOT_DEPLOYED = !!deployment.notDeployed;
export let EXPLORER_URL: string | null = net.explorer;
export let RPC_URL: string = net.rpcUrls[0];
/** The chain's own coin (ETH on Sepolia, tBNB on BNB testnet) and what it is wrapped into. */
export let NATIVE_SYMBOL = net.native.symbol;
export let NATIVE_NAME = net.native.name;
export let WRAPPED_SYMBOL = wrappedSymbol(deployment, net);
export let activeChain: ViemChain = VIEM[FALLBACK.id];
export let CHAIN_ID: number = deployment.chainId;
export let CONTRACTS = contractsOf(deployment);
export let LAUNCHPAD_ENABLED = !!CONTRACTS.launchpad;
export let FARMS_ENABLED = !!CONTRACTS.farm;
export let LIMIT_ORDERS_ENABLED = !!CONTRACTS.limitOrderBook;
export let DCA_ENABLED = !!CONTRACTS.dcaVault;

function wrappedSymbol(d: Deployment, n: NetworkInfo) {
  return (d.tokens as { symbol: string; address: string }[]).find((t) => t.address.toLowerCase() === d.contracts.weth.toLowerCase())?.symbol ?? n.wrapped.symbol;
}
function contractsOf(d: Deployment) {
  const c = d.contracts as Record<string, string>;
  return {
    router: c.router as `0x${string}`, factory: c.factory as `0x${string}`, weth: c.weth as `0x${string}`,
    limitOrderBook: (c.limitOrderBook ?? "") as `0x${string}`, dcaVault: (c.dcaVault ?? "") as `0x${string}`,
    farm: (c.farm ?? "") as `0x${string}`, launchpad: (c.launchpad ?? "") as `0x${string}`,
  };
}

const listeners = new Set<() => void>();
/** Makes `id` the current chain. Returns false if it is not a chain of this environment. */
export function applyChain(id: string): boolean {
  const n = CHAINS.find((c) => c.id === id);
  if (!n) return false;
  NETWORK = n.id; net = n; deployment = DEPLOYMENTS[n.id];
  NOT_DEPLOYED = !!deployment.notDeployed; EXPLORER_URL = n.explorer; RPC_URL = n.rpcUrls[0];
  NATIVE_SYMBOL = n.native.symbol; NATIVE_NAME = n.native.name; WRAPPED_SYMBOL = wrappedSymbol(deployment, n);
  activeChain = VIEM[n.id]; CHAIN_ID = deployment.chainId; CONTRACTS = contractsOf(deployment);
  LAUNCHPAD_ENABLED = !!CONTRACTS.launchpad; FARMS_ENABLED = !!CONTRACTS.farm; LIMIT_ORDERS_ENABLED = !!CONTRACTS.limitOrderBook; DCA_ENABLED = !!CONTRACTS.dcaVault;
  listeners.forEach((l) => l());
  return true;
}
export const subscribeChain = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };
export const currentChainId = (): NetworkId => NETWORK;

const STORE_KEY = "dex:chain";
/** The chain the visitor chose last time (this browser), if it is still a deployed chain of this environment. */
export function storedChainId(): NetworkId | null {
  try {
    const v = localStorage.getItem(STORE_KEY);
    const n = CHAINS.find((c) => c.id === v);
    return n && isDeployed(n.id) ? n.id : null;
  } catch { return null; }
}
export function rememberChain(id: NetworkId) { try { localStorage.setItem(STORE_KEY, id); } catch { /* private mode: not remembered */ } }

export const txUrl = (hash: string) => (EXPLORER_URL ? `${EXPLORER_URL}/tx/${hash}` : null);
export const addressUrl = (a: string) => (EXPLORER_URL ? `${EXPLORER_URL}/address/${a}` : null);

// Hardhat accounts #9 and #10 (never used by the seed script): fresh wallets for the local demo.
export const DEMO_ACCOUNTS = [
  "0xa0Ee7A142d267C1f36714E4a8F75612F20a79720",
  "0xBcd4042DE499D14e55001CcbB24a551F3b954096",
] as const;
