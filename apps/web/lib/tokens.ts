import deployment from "@/config/deployment.json";
import { CONTRACTS } from "./config";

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

export const NATIVE: Token = {
  address: NATIVE_ADDRESS,
  symbol: "ETH",
  name: "Ether",
  decimals: 18,
  color: "#627EEA",
  isNative: true,
};

const deployed: Token[] = deployment.tokens.map((t) => ({
  address: t.address as `0x${string}`,
  symbol: t.symbol,
  name: t.name,
  decimals: t.decimals,
  color: t.color ?? "#7c5cff",
  isTest: t.isTest,
}));

export const TOKENS: Token[] = [NATIVE, ...deployed];

export const POPULAR = ["ETH", "tUSDC", "tWBTC", "tDAI"];

/** Address used on-chain (native ETH is wrapped as WETH inside the router path). */
export const wrapped = (t: Token): `0x${string}` => (t.isNative ? CONTRACTS.weth : t.address);

// ---- dynamic tokens: anything the backend has seen (e.g. tokens created on the launchpad) plus tokens the user imported.
const extra = new Map<string, Token>();
let version = 0;
const subs = new Set<() => void>();
export const tokenListVersion = () => version;
export const subscribeTokenList = (cb: () => void) => { subs.add(cb); return () => { subs.delete(cb); }; };
const IMPORT_KEY = "nova.importedTokens";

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
  try { return (JSON.parse(localStorage.getItem(IMPORT_KEY) ?? "[]") as Token[]).filter((t) => /^0x[0-9a-fA-F]{40}$/.test(t.address)); } catch { return []; }
}
export function importToken(t: Token) {
  const list = loadImportedTokens().filter((x) => x.address.toLowerCase() !== t.address.toLowerCase());
  try { localStorage.setItem(IMPORT_KEY, JSON.stringify([...list, t])); } catch { /* storage unavailable: still usable this session */ }
  registerTokens([t]);
}

export const byAddress = (addr?: string | null) =>
  addr ? allTokens().find((t) => t.address.toLowerCase() === addr.toLowerCase()) : undefined;
export const bySymbol = (sym?: string | null) => allTokens().find((t) => t.symbol.toLowerCase() === sym?.toLowerCase());
export const sameToken = (a?: Token, b?: Token) => !!a && !!b && a.address.toLowerCase() === b.address.toLowerCase();
