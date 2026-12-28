"use client";

import { zeroAddress } from "viem";
import { useReadContract, useReadContracts } from "wagmi";
import { factoryAbi, pairAbi } from "@dex/abi";
import { CONTRACTS, CHAIN_ID } from "@/lib/config";
import { type Token, sameToken, wrapped } from "@/lib/tokens";

/** On-chain pool data for a token pair, oriented as (tokenA, tokenB). */
export function usePair(a?: Token, b?: Token) {
  const enabled = !!a && !!b && !sameToken(a, b) && wrapped(a) !== wrapped(b);
  const pair = useReadContract({
    chainId: CHAIN_ID,
    address: CONTRACTS.factory, abi: factoryAbi, functionName: "getPair",
    args: enabled ? [wrapped(a!), wrapped(b!)] : undefined, query: { enabled, refetchInterval: 15_000 },
  });
  const pairAddr = pair.data && pair.data !== zeroAddress ? (pair.data as `0x${string}`) : undefined;
  const info = useReadContracts({
    contracts: pairAddr ? [
      { chainId: CHAIN_ID, address: pairAddr, abi: pairAbi, functionName: "getReserves" },
      { chainId: CHAIN_ID, address: pairAddr, abi: pairAbi, functionName: "token0" },
      { chainId: CHAIN_ID, address: pairAddr, abi: pairAbi, functionName: "totalSupply" },
    ] : [],
    query: { enabled: !!pairAddr, refetchInterval: 10_000 },
  });
  let reserveA = 0n, reserveB = 0n, totalSupply = 0n;
  if (pairAddr && info.data?.[0]?.status === "success" && info.data[1]?.status === "success") {
    const [r0, r1] = info.data[0].result as readonly [bigint, bigint, number];
    const t0 = (info.data[1].result as string).toLowerCase();
    [reserveA, reserveB] = t0 === wrapped(a!).toLowerCase() ? [r0, r1] : [r1, r0];
    totalSupply = (info.data[2]?.result as bigint) ?? 0n;
  }
  return { enabled, pairAddr, exists: !!pairAddr && reserveA > 0n && reserveB > 0n, reserveA, reserveB, totalSupply, loading: pair.isLoading || info.isLoading, refetch: () => { pair.refetch(); info.refetch(); } };
}
