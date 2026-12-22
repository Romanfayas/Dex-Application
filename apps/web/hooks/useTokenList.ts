"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { api } from "@/lib/api";
import { TOKENS, type Token, allTokens, colorFor, loadImportedTokens, registerTokens, subscribeTokenList, tokenListVersion } from "@/lib/tokens";

/** Static deployment tokens + every token the backend knows about + tokens the user imported. */
export function useTokenList(): Token[] {
  const q = useQuery({ queryKey: ["tokens"], queryFn: api.tokens, refetchInterval: 30_000, retry: 0 });
  const version = useSyncExternalStore(subscribeTokenList, tokenListVersion, () => 0);

  const fromApi = useMemo<Token[]>(
    () => (q.data ?? []).map((t) => ({ address: t.address as `0x${string}`, symbol: t.symbol, name: t.name, decimals: t.decimals, color: t.color ?? colorFor(t.address), isTest: t.isTest })),
    [q.data],
  );
  useEffect(() => { registerTokens(loadImportedTokens()); }, []);
  useEffect(() => { registerTokens(fromApi); }, [fromApi]);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => {
    const seen = new Set(allTokens().map((t) => t.address.toLowerCase()));
    return [...allTokens(), ...fromApi.filter((t) => !seen.has(t.address.toLowerCase()))];
  }, [version, fromApi]);
}

export { TOKENS };
