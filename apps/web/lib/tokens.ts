import { CHAIN_ID, CONTRACTS, NATIVE_NAME, NATIVE_SYMBOL, deployment, net, subscribeChain } from "./config";

export interface Token {
  address: `0x${string}`;
  symbol: string;
  name: string;
  decimals: number;
  color: string;
  isNative?: boolean;
  isTest?: boolean;
}

export const NATIVE_ADDRESS = "0x0000000000000000000000000000000000000000" as const;

// The token list belongs to the CURRENT chain: it is rebuilt whenever the visitor switches chain (live exports).
export let NATIVE: Token = nativeToken();
export let TOKENS: Token[] = [];
export let POPULAR: string[] = [];

function nativeToken(): Token {
  return {
    address: NATIVE_ADDRESS,
    symbol: NATIVE_SYMBOL,                // ETH on Sepolia, tBNB on BNB testnet
    name: NATIVE_NAME,
    decimals: 18,
    color: net.wrapped.color,
    isNative: true,
  };
}

function rebuild() {
  NATIVE = nativeToken();
  const deployed: Token[] = (deployment.tokens as { symbol: string; name: string; decimals: number; address: string; color?: string; isTest?: boolean }[]).map((t) => ({
    address: t.address as `0x${string}`,
    symbol: t.symbol,
    name: t.name,
    decimals: t.decimals,
    color: t.color ?? "#7c5cff",
    isTest: t.isTest,
  }));
  TOKENS = [NATIVE, ...deployed];
  POPULAR = [NATIVE_SYMBOL, "tUSDC", "tWBTC", "tDAI"];
}
rebuild();
subscribeChain(() => { rebuild(); extra.clear(); version++; subs.forEach((f) => f()); });

/** Address used on-chain (the native coin is wrapped inside the router path). */
export const wrapped = (t: Token): `0x${string}` => (t.isNative ? CONTRACTS.weth : t.address);

// ---- dynamic tokens: anything the backend has seen (e.g. tokens created on the launchpad) plus tokens the user imported.
const extra = new Map<string, Token>();
let version = 0;
const subs = new Set<() => void>();
export const tokenListVersion = () => version;
export const subscribeTokenList = (cb: () => void) => { subs.add(cb); return () => { subs.delete(cb); }; };
const importKey = () => `nova.importedTokens.${CHAIN_ID}`;   // imported tokens are per chain

/** Deterministic icon colour for tokens that have none. */
export const colorFor = (address: string) => `hsl(${parseInt(address.slice(2, 8), 16) % 360} 70% 55%)`;

export function registerTokens(ts: Token[]) {
  let changed = false;
  for (const t of ts) {
    const k = t.address.toLowerCase();
    if (extra.has(k) || TOKENS.some((x) => x.address.toLowerCase() === k)) continue;
    extra.set(k, t); changed = true;
  }
  if (changed) { version++; subs.forEach((f) => f()); }
}
export const allTokens = (): Token[] => [...TOKENS, ...extra.values()];

export function loadImportedTokens(): Token[] {
  if (typeof window === "undefined") return [];
  try { return (JSON.parse(localStorage.getItem(importKey()) ?? "[]") as Token[]).filter((t) => /^0x[0-9a-fA-F]{40}$/.test(t.address)); } catch { return []; }
}
export function importToken(t: Token) {
  const list = loadImportedTokens().filter((x) => x.address.toLowerCase() !== t.address.toLowerCase());
  try { localStorage.setItem(importKey(), JSON.stringify([...list, t])); } catch { /* storage unavailable: still usable this session */ }
  registerTokens([t]);
}

export const byAddress = (addr?: string | null) =>
  addr ? allTokens().find((t) => t.address.toLowerCase() === addr.toLowerCase()) : undefined;
export const bySymbol = (sym?: string | null) => allTokens().find((t) => t.symbol.toLowerCase() === sym?.toLowerCase());
export const sameToken = (a?: Token, b?: Token) => !!a && !!b && a.address.toLowerCase() === b.address.toLowerCase();
