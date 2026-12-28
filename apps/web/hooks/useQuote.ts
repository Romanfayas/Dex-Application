"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { usePublicClient } from "wagmi";
import { routerAbi } from "@dex/abi";
import { api } from "@/lib/api";
import { CONTRACTS, CHAIN_ID } from "@/lib/config";
import { type Token, sameToken, wrapped } from "@/lib/tokens";

export interface Quote {
  path: `0x${string}`[];
  amounts: bigint[];
  amountOut: bigint;
  /** price impact in percent (excludes the 0.3% fee per hop) */
  priceImpact: number;
  kind: "swap" | "wrap" | "unwrap";
}

const withTimeout = <T,>(p: Promise<T>, ms: number) =>
  Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))]);

/**
 * Quote strategy:
 *  1. ask the backend router for the best path (fast, optional),
 *  2. add fallback candidate paths (direct, via WETH),
 *  3. verify every candidate on-chain with Router.getAmountsOut and keep the best.
 * The chain is the source of truth, so quoting works even if the backend is down.
 */
export function useQuote(tokenIn?: Token, tokenOut?: Token, amountIn?: bigint) {
  const client = usePublicClient({ chainId: CHAIN_ID });
  const enabled = !!client && !!tokenIn && !!tokenOut && !!amountIn && amountIn > 0n && !sameToken(tokenIn, tokenOut);
  const wrapOnly = !!tokenIn && !!tokenOut && wrapped(tokenIn) === wrapped(tokenOut);

  return useQuery<Quote | null>({
    queryKey: ["quote", tokenIn?.address, tokenOut?.address, amountIn?.toString()],
    enabled: enabled,
    placeholderData: keepPreviousData,
    refetchInterval: 12_000,
    retry: 0,
    queryFn: async () => {
      if (!client || !tokenIn || !tokenOut || !amountIn) return null;
      const a = wrapped(tokenIn), b = wrapped(tokenOut);
      if (wrapOnly) {
        return { path: [a, b], amounts: [amountIn, amountIn], amountOut: amountIn, priceImpact: 0, kind: tokenIn.isNative ? "wrap" : "unwrap" };
      }

      const candidates: `0x${string}`[][] = [];
      try {
        const q = await withTimeout(api.quote(a, b, amountIn.toString()), 1500);
        candidates.push(q.path as `0x${string}`[]);
      } catch { /* backend unavailable: fall back to on-chain candidates */ }
      candidates.push([a, b]);
      if (a.toLowerCase() !== CONTRACTS.weth.toLowerCase() && b.toLowerCase() !== CONTRACTS.weth.toLowerCase()) {
        candidates.push([a, CONTRACTS.weth, b]);
      }
      const uniq = candidates.filter((p, i) => candidates.findIndex((x) => x.join() === p.join()) === i);

      const results = await Promise.allSettled(
        uniq.map(async (path) => ({
          path,
          amounts: (await client.readContract({ address: CONTRACTS.router, abi: routerAbi, functionName: "getAmountsOut", args: [amountIn, path] })) as bigint[],
        }))
      );
      let best: { path: `0x${string}`[]; amounts: bigint[] } | null = null;
      for (const r of results) {
        if (r.status !== "fulfilled") continue;
        const out = r.value.amounts[r.value.amounts.length - 1];
        if (out > 0n && (!best || out > best.amounts[best.amounts.length - 1])) best = r.value;
      }
      if (!best) return null;
      const amountOut = best.amounts[best.amounts.length - 1];

      // price impact = how much worse than the marginal price (probe with a tiny trade)
      let priceImpact = 0;
      try {
        const small = amountIn / 10_000n > 0n ? amountIn / 10_000n : 1n;
        if (small < amountIn) {
          const probe = (await client.readContract({ address: CONTRACTS.router, abi: routerAbi, functionName: "getAmountsOut", args: [small, best.path] })) as bigint[];
          const smallOut = probe[probe.length - 1];
          if (smallOut > 0n) {
            const ratio6 = (amountOut * small * 1_000_000n) / (smallOut * amountIn);
            priceImpact = Math.max(0, Number(1_000_000n - ratio6) / 10_000);
          }
        }
      } catch { /* ignore */ }

      return { path: best.path, amounts: best.amounts, amountOut, priceImpact, kind: "swap" };
    },
  });
}
