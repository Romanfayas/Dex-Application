import { formatUnits, parseUnits } from "viem";
import { NATIVE_SYMBOL } from "./config";

const nf = (max: number, min = 0) => new Intl.NumberFormat("en-US", { maximumFractionDigits: max, minimumFractionDigits: min });

/** Human readable token amount: keeps useful precision for small values. */
export function formatAmount(value: bigint | undefined, decimals: number, maxDp = 6): string {
  if (value === undefined) return "-";
  const n = Number(formatUnits(value, decimals));
  if (n === 0) return "0";
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return nf(2).format(n);
  if (abs >= 1000) return nf(2).format(n);
  if (abs >= 1) return nf(Math.min(4, maxDp)).format(n);
  if (abs >= 0.0001) return nf(maxDp).format(n);
  return n.toExponential(2);
}

/** For inputs: plain string without grouping, trimmed. */
export function formatInput(value: bigint, decimals: number, maxDp = 8): string {
  const s = formatUnits(value, decimals);
  const [i, f = ""] = s.split(".");
  const frac = f.slice(0, maxDp).replace(/0+$/, "");
  return frac ? `${i}.${frac}` : i;
}

export function parseAmount(input: string, decimals: number): bigint | undefined {
  if (!input || !/^\d*\.?\d*$/.test(input) || input === ".") return undefined;
  const [i, f = ""] = input.split(".");
  try {
    return parseUnits(`${i || "0"}.${f.slice(0, decimals)}`.replace(/\.$/, ""), decimals);
  } catch {
    return undefined;
  }
}

export function fmtUsd(n: number | undefined | null, compact = false): string {
  if (n === undefined || n === null || Number.isNaN(n)) return "-";
  if (compact || Math.abs(n) >= 1_000_000) {
    if (Math.abs(n) >= 1e9) return `$${nf(2).format(n / 1e9)}B`;
    if (Math.abs(n) >= 1e6) return `$${nf(2).format(n / 1e6)}M`;
    if (Math.abs(n) >= 1e4) return `$${nf(1).format(n / 1e3)}K`;
  }
  if (Math.abs(n) >= 1) return `$${nf(2, 2).format(n)}`;
  if (n === 0) return "$0.00";
  if (Math.abs(n) >= 0.01) return `$${nf(4).format(n)}`;
  return `$${n.toPrecision(2)}`;
}

export function fmtPct(n: number | undefined, dp = 2): string {
  if (n === undefined || Number.isNaN(n)) return "-";
  return `${n > 0 ? "+" : ""}${nf(dp).format(n)}%`;
}

export function fmtPrice(n: number): string {
  if (!n) return "0";
  if (n >= 1000) return nf(2).format(n);
  if (n >= 1) return nf(4).format(n);
  if (n >= 0.0001) return nf(6).format(n);
  return n.toPrecision(3);
}

export const shortAddr = (a?: string) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : "");

export function timeAgo(iso: string | number | Date): string {
  const t = typeof iso === "number" ? iso * 1000 : new Date(iso).getTime();
  const s = Math.max(0, Math.floor((Date.now() - t) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export function cn(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(" ");
}

/** Turns wallet/RPC errors into short human messages. */
export function friendlyError(e: unknown): string {
  const err = e as any;
  const msg: string = err?.shortMessage ?? err?.message ?? String(e);
  if (/user rejected|User denied|rejected the request/i.test(msg)) return "Transaction rejected in wallet";
  if (/INSUFFICIENT_OUTPUT_AMOUNT/.test(msg)) return "Price moved beyond your slippage tolerance. Try increasing slippage.";
  if (/EXPIRED/.test(msg)) return "Transaction deadline expired. Please try again.";
  if (/insufficient funds/i.test(msg)) return `Not enough ${NATIVE_SYMBOL} to pay for gas`;
  if (/exceeds balance|transfer amount exceeds/i.test(msg)) return "Insufficient token balance";
  if (/INSUFFICIENT_LIQUIDITY/.test(msg)) return "Not enough liquidity in this pool";
  return msg.length > 140 ? msg.slice(0, 140) + "…" : msg;
}

/** Deterministic icon colour for tokens that have none. */
export const colorFor = (address: string) => `hsl(${parseInt(address.slice(2, 8), 16) % 360} 70% 55%)`;
