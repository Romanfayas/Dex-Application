"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { erc20Abi, maxUint256 } from "viem";
import { useAccount, usePublicClient } from "wagmi";
import { useWrite } from "@/hooks/useWrite";
import { limitOrderBookAbi } from "@dex/abi";
import { useToast } from "@/components/ui/Toast";
import { CONTRACTS, CHAIN_ID } from "@/lib/config";
import { friendlyError } from "@/lib/format";
import { type Token, wrapped } from "@/lib/tokens";
import { chainDeadline } from "./useSwap";

export type LimitStep = "idle" | "approving" | "placing" | "success" | "error";

export function useLimitOrder() {
  const { address } = useAccount();
  const client = usePublicClient({ chainId: CHAIN_ID });
  const { writeContractAsync } = useWrite();
  const toast = useToast();
  const qc = useQueryClient();
  const [step, setStep] = useState<LimitStep>("idle");
  const [error, setError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<string | null>(null);

  const refreshAll = useCallback(() => {
    for (const k of ["readContracts", "readContract", "balance", "orders"]) qc.invalidateQueries({ queryKey: [k] });
  }, [qc]);

  const place = useCallback(async (p: { tokenIn: Token; tokenOut: Token; amountIn: bigint; minOut: bigint; expirySec: number; allowance?: bigint }) => {
    if (!address || !client) return false;
    const { tokenIn, tokenOut, amountIn, minOut } = p;
    let toastId = 0;
    setError(null);
    try {
      if (!tokenIn.isNative && (p.allowance ?? 0n) < amountIn) {
        setStep("approving");
        toastId = toast.push({ kind: "pending", title: `Approve ${tokenIn.symbol}`, description: "Allow the order book to hold your tokens in escrow" });
        const h = await writeContractAsync({ address: tokenIn.address, abi: erc20Abi, functionName: "approve", args: [CONTRACTS.limitOrderBook, maxUint256] });
        toast.update(toastId, { description: "Waiting for confirmation…", txHash: h });
        const r = await client.waitForTransactionReceipt({ hash: h });
        if (r.status !== "success") throw new Error("Approval transaction failed");
        toast.update(toastId, { kind: "success", title: `${tokenIn.symbol} approved` });
      }
      setStep("placing");
      toastId = toast.push({ kind: "pending", title: "Placing limit order", description: "Confirm in your wallet" });
      const expiry = await chainDeadline(client, p.expirySec / 60);
      const args = tokenIn.isNative
        ? ({ functionName: "createOrderETH", args: [wrapped(tokenOut), minOut, expiry, !!tokenOut.isNative], value: amountIn } as const)
        : ({ functionName: "createOrder", args: [tokenIn.address, wrapped(tokenOut), amountIn, minOut, expiry, !!tokenOut.isNative] } as const);
      const hash = await writeContractAsync({ address: CONTRACTS.limitOrderBook, abi: limitOrderBookAbi, ...args } as any);
      toast.update(toastId, { description: "Waiting for confirmation…", txHash: hash });
      const receipt = await client.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") throw new Error("Transaction reverted on-chain");
      toast.update(toastId, { kind: "success", title: "Limit order placed", description: "It fills automatically when the price is reached", txHash: hash });
      setStep("success");
      refreshAll();
      return true;
    } catch (e) {
      const msg = friendlyError(e);
      setError(msg); setStep("error");
      if (toastId) toast.update(toastId, { kind: "error", title: "Order failed", description: msg });
      else toast.push({ kind: "error", title: "Order failed", description: msg });
      return false;
    }
  }, [address, client, refreshAll, toast, writeContractAsync]);

  const cancel = useCallback(async (id: string) => {
    if (!client) return false;
    setCancelling(id);
    const toastId = toast.push({ kind: "pending", title: `Cancelling order #${id}`, description: "Confirm in your wallet" });
    try {
      const hash = await writeContractAsync({ address: CONTRACTS.limitOrderBook, abi: limitOrderBookAbi, functionName: "cancel", args: [BigInt(id)] });
      toast.update(toastId, { description: "Waiting for confirmation…", txHash: hash });
      const r = await client.waitForTransactionReceipt({ hash });
      if (r.status !== "success") throw new Error("Transaction reverted on-chain");
      toast.update(toastId, { kind: "success", title: "Order cancelled", description: "Your tokens were returned", txHash: hash });
      refreshAll();
      return true;
    } catch (e) {
      toast.update(toastId, { kind: "error", title: "Cancel failed", description: friendlyError(e) });
      return false;
    } finally { setCancelling(null); }
  }, [client, refreshAll, toast, writeContractAsync]);

  return { step, error, place, cancel, cancelling, reset: () => { setStep("idle"); setError(null); } };
}
