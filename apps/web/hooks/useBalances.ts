"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import { erc20Abi } from "viem";
import { useAccount, useBalance, useReadContracts } from "wagmi";
import { useTokenList } from "@/hooks/useTokenList";
import { type Token } from "@/lib/tokens";
import { CHAIN_ID } from "@/lib/config";

/** Balances (raw bigint) keyed by lowercase token address. Native ETH uses the zero address key. */
export function useBalances(tokensArg?: Token[]) {
  const list = useTokenList();
  const tokens = tokensArg ?? list;
  const { address } = useAccount();
  const qc = useQueryClient();
  const erc20 = useMemo(() => tokens.filter((t) => !t.isNative), [tokens]);

  const reads = useReadContracts({
    contracts: erc20.map((t) => ({ chainId: CHAIN_ID, address: t.address, abi: erc20Abi, functionName: "balanceOf" as const, args: [address!] })),
    query: { enabled: !!address, refetchInterval: 15_000 },
  });
  const eth = useBalance({ chainId: CHAIN_ID, address, query: { enabled: !!address, refetchInterval: 15_000 } });

  const balances = useMemo(() => {
    const m: Record<string, bigint> = {};
    if (!address) return m;
    if (eth.data) m["0x0000000000000000000000000000000000000000"] = eth.data.value;
    erc20.forEach((t, i) => {
      const r = reads.data?.[i];
      if (r && r.status === "success") m[t.address.toLowerCase()] = r.result as bigint;
    });
    return m;
  }, [address, eth.data, reads.data, erc20]);

  const refresh = useCallback(() => {
    qc.invalidateQueries({ queryKey: ["readContracts"] });
    qc.invalidateQueries({ queryKey: ["readContract"] });
    qc.invalidateQueries({ queryKey: ["balance"] });
  }, [qc]);

  return { balances, balanceOf: (t?: Token) => (t ? balances[t.address.toLowerCase()] : undefined), isLoading: reads.isLoading || eth.isLoading, refresh };
}
