"use client";

import { useCallback } from "react";
import { usePublicClient, useWriteContract } from "wagmi";
import { net, CHAIN_ID } from "@/lib/config";

/**
 * Same as wagmi's `useWriteContract`, but on test networks it sends the transaction with the chain's real
 * (tiny) fee instead of leaving the choice to the wallet. MetaMask otherwise suggests a 1-2 gwei tip, and
 * the launchpad transaction (~15M gas: it deploys a token and a pool) then "costs" ~0.02 test ETH, which
 * a faucet-funded wallet does not have, although the network would only charge a few millionths of it.
 */
export function useWrite() {
  const { writeContractAsync: write, ...rest } = useWriteContract();
  const client = usePublicClient({ chainId: CHAIN_ID });
  const writeContractAsync = useCallback(async (params: unknown) => {
    let fees: { maxFeePerGas?: bigint; maxPriorityFeePerGas?: bigint } = {};
    if (net.testnet && client) {
      try {
        const f = await client.estimateFeesPerGas();
        // only EIP-1559 chains (Sepolia); legacy chains (BNB testnet) already quote a sensible gas price
        if (f.maxFeePerGas && f.maxPriorityFeePerGas !== undefined) fees = { maxFeePerGas: f.maxFeePerGas * 3n, maxPriorityFeePerGas: f.maxPriorityFeePerGas };
      } catch { /* wallet decides */ }
    }
    return (write as (p: unknown) => Promise<`0x${string}`>)({ ...fees, ...(params as object) });
  }, [write, client]) as typeof write;
  return { ...rest, writeContractAsync };
}
