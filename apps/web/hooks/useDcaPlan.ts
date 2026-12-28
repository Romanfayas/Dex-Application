"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { erc20Abi, maxUint256 } from "viem";
import { useAccount, usePublicClient } from "wagmi";
import { useWrite } from "@/hooks/useWrite";
import { dcaVaultAbi } from "@dex/abi";
import { useToast } from "@/components/ui/Toast";
import { CONTRACTS, CHAIN_ID } from "@/lib/config";
import { friendlyError } from "@/lib/format";
import { type Token, wrapped } from "@/lib/tokens";

export function useDcaPlan() {
  const { address } = useAccount();
  const client = usePublicClient({ chainId: CHAIN_ID });
  const { writeContractAsync } = useWrite();
  const toast = useToast();
  const qc = useQueryClient();
  const [step, setStep] = useState<"idle" | "approving" | "creating">("idle");
  const [cancelling, setCancelling] = useState<string | null>(null);

  const refreshAll = useCallback(() => {
    for (const k of ["readContracts", "readContract", "balance", "dca"]) qc.invalidateQueries({ queryKey: [k] });
  }, [qc]);

  const create = useCallback(async (p: { tokenIn: Token; tokenOut: Token; amountPerCycle: bigint; cycles: number; intervalSecs: number; minOutPerCycle: bigint; allowance?: bigint }) => {
    if (!address || !client) return false;
    const { tokenIn, tokenOut, amountPerCycle, cycles } = p;
    const total = amountPerCycle * BigInt(cycles);
    let toastId = 0;
    try {
      if (!tokenIn.isNative && (p.allowance ?? 0n) < total) {
        setStep("approving");
        toastId = toast.push({ kind: "pending", title: `Approve ${tokenIn.symbol}`, description: "Allow the vault to hold your tokens for the plan" });
        const h = await writeContractAsync({ address: tokenIn.address, abi: erc20Abi, functionName: "approve", args: [CONTRACTS.dcaVault, maxUint256] });
        toast.update(toastId, { description: "Waiting for confirmation…", txHash: h });
        const r = await client.waitForTransactionReceipt({ hash: h });
        if (r.status !== "success") throw new Error("Approval transaction failed");
        toast.update(toastId, { kind: "success", title: `${tokenIn.symbol} approved` });
      }
      setStep("creating");
      toastId = toast.push({ kind: "pending", title: "Starting recurring buy", description: "Confirm in your wallet" });
      const hash = tokenIn.isNative
        ? await writeContractAsync({ address: CONTRACTS.dcaVault, abi: dcaVaultAbi, functionName: "createPlanETH", args: [wrapped(tokenOut), cycles, p.intervalSecs, p.minOutPerCycle, !!tokenOut.isNative], value: total })
        : await writeContractAsync({ address: CONTRACTS.dcaVault, abi: dcaVaultAbi, functionName: "createPlan", args: [tokenIn.address, wrapped(tokenOut), amountPerCycle, cycles, p.intervalSecs, p.minOutPerCycle, !!tokenOut.isNative] });
      toast.update(toastId, { description: "Waiting for confirmation…", txHash: hash });
      const receipt = await client.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") throw new Error("Transaction reverted on-chain");
      toast.update(toastId, { kind: "success", title: "Recurring buy started", description: "The first purchase runs within seconds", txHash: hash });
      refreshAll();
      return true;
    } catch (e) {
      const msg = friendlyError(e);
      if (toastId) toast.update(toastId, { kind: "error", title: "Plan failed", description: msg });
      else toast.push({ kind: "error", title: "Plan failed", description: msg });
      return false;
    } finally { setStep("idle"); }
  }, [address, client, refreshAll, toast, writeContractAsync]);

  const cancel = useCallback(async (id: string) => {
    if (!client) return false;
    setCancelling(id);
    const toastId = toast.push({ kind: "pending", title: `Cancelling plan #${id}`, description: "Confirm in your wallet" });
    try {
      const hash = await writeContractAsync({ address: CONTRACTS.dcaVault, abi: dcaVaultAbi, functionName: "cancel", args: [BigInt(id)] });
      toast.update(toastId, { description: "Waiting for confirmation…", txHash: hash });
      const r = await client.waitForTransactionReceipt({ hash });
      if (r.status !== "success") throw new Error("Transaction reverted on-chain");
      toast.update(toastId, { kind: "success", title: "Plan cancelled", description: "The unspent balance was returned", txHash: hash });
      refreshAll();
      return true;
    } catch (e) {
      toast.update(toastId, { kind: "error", title: "Cancel failed", description: friendlyError(e) });
      return false;
    } finally { setCancelling(null); }
  }, [client, refreshAll, toast, writeContractAsync]);

  return { step, create, cancel, cancelling };
}
