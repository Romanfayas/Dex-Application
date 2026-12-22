"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { erc20Abi, maxUint256 } from "viem";
import { useAccount, usePublicClient, useWriteContract } from "wagmi";
import { lpFarmAbi } from "@dex/abi";
import { useToast } from "@/components/ui/Toast";
import { CONTRACTS } from "@/lib/config";
import { friendlyError } from "@/lib/format";

type Action = "approve" | "deposit" | "withdraw" | "harvest";

export function useFarm() {
  const { address } = useAccount();
  const client = usePublicClient();
  const { writeContractAsync } = useWriteContract();
  const toast = useToast();
  const qc = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null); // `${pid}:${action}`

  const refresh = useCallback(() => {
    for (const k of ["readContracts", "readContract", "balance", "farms", "positions"]) qc.invalidateQueries({ queryKey: [k] });
  }, [qc]);

  const run = useCallback(async (pid: number, action: Action, title: string, done: string, send: () => Promise<`0x${string}`>) => {
    if (!address || !client) return false;
    setBusy(`${pid}:${action}`);
    const id = toast.push({ kind: "pending", title, description: "Confirm in your wallet" });
    try {
      const hash = await send();
      toast.update(id, { description: "Waiting for confirmation…", txHash: hash });
      const r = await client.waitForTransactionReceipt({ hash });
      if (r.status !== "success") throw new Error("Transaction reverted on-chain");
      toast.update(id, { kind: "success", title: done, description: undefined, txHash: hash });
      refresh();
      return true;
    } catch (e) {
      toast.update(id, { kind: "error", title: `${title} failed`, description: friendlyError(e) });
      return false;
    } finally { setBusy(null); }
  }, [address, client, refresh, toast]);

  const approve = useCallback((pid: number, lp: `0x${string}`, symbol: string) =>
    run(pid, "approve", `Approve ${symbol}`, `${symbol} approved`, () => writeContractAsync({ address: lp, abi: erc20Abi, functionName: "approve", args: [CONTRACTS.farm, maxUint256] })), [run, writeContractAsync]);
  const deposit = useCallback((pid: number, amount: bigint) =>
    run(pid, "deposit", "Staking", "Staked", () => writeContractAsync({ address: CONTRACTS.farm, abi: lpFarmAbi, functionName: "deposit", args: [BigInt(pid), amount] })), [run, writeContractAsync]);
  const withdraw = useCallback((pid: number, amount: bigint) =>
    run(pid, "withdraw", "Unstaking", "Unstaked (rewards harvested)", () => writeContractAsync({ address: CONTRACTS.farm, abi: lpFarmAbi, functionName: "withdraw", args: [BigInt(pid), amount] })), [run, writeContractAsync]);
  const harvest = useCallback((pid: number) =>
    run(pid, "harvest", "Harvesting", "Rewards harvested", () => writeContractAsync({ address: CONTRACTS.farm, abi: lpFarmAbi, functionName: "harvest", args: [BigInt(pid)] })), [run, writeContractAsync]);

  return { busy, approve, deposit, withdraw, harvest };
}
