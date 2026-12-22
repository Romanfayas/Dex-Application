"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { type Token, wrapped } from "@/lib/tokens";

/** Backend token stats (USD prices etc.). Failing backend only hides USD values, never blocks swapping. */
export function useTokenStats() {
  const q = useQuery({ queryKey: ["tokens"], queryFn: api.tokens, refetchInterval: 30_000, retry: 0 });
  const byAddr = new Map((q.data ?? []).map((t) => [t.address.toLowerCase(), t]));
  const priceOf = (t?: Token) => (t ? byAddr.get(wrapped(t).toLowerCase())?.priceUsd ?? 0 : 0);
  const riskOf = (t?: Token) => (t ? byAddr.get(wrapped(t).toLowerCase())?.risk : undefined);
  return { ...q, byAddr, priceOf, riskOf };
}
