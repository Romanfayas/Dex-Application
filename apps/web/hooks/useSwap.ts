"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { erc20Abi, maxUint256, parseEventLogs } from "viem";
import { useAccount, usePublicClient, useReadContract } from "wagmi";
import { useWrite } from "@/hooks/useWrite";
import { routerAbi, wethAbi } from "@dex/abi";
import { CONTRACTS, CHAIN_ID } from "@/lib/config";
import { friendlyError } from "@/lib/format";
import type { Token } from "@/lib/tokens";
import type { Quote } from "./useQuote";
import { useSettings } from "./useSettings";
import { useToast } from "@/components/ui/Toast";
import { refreshWhenIndexed } from "@/lib/refreshIndexed";

export type SwapStep = "idle" | "approving" | "swapping" | "success" | "error";

export function useAllowance(token?: Token, spender: `0x${string}` = CONTRACTS.router) {
  const { address } = useAccount();
  return useReadContract({
    chainId: CHAIN_ID,
    address: token?.address,
    abi: erc20Abi,
    functionName: "allowance",
    args: address ? [address, spender] : undefined,
    query: { enabled: !!address && !!token && !token.isNative, refetchInterval: 15_000 },
  });
}

/** Chain time based deadline (the local devnet clock can differ from wall time). */
export async function chainDeadline(client: ReturnType<typeof usePublicClient>, minutes: number) {
  const block = await client!.getBlock();
  return block.timestamp + BigInt(Math.round(minutes * 60));
}

export function useSwap() {
  const { address } = useAccount();
  const client = usePublicClient({ chainId: CHAIN_ID });
  const { writeContractAsync } = useWrite();
  const { settings } = useSettings();
  const toast = useToast();
  const qc = useQueryClient();
  const [step, setStep] = useState<SwapStep>("idle");
  const [error, setError] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);
  const [approveHash, setApproveHash] = useState<string | null>(null);
  const [received, setReceived] = useState<bigint | null>(null);

  const reset = useCallback(() => { setStep("idle"); setError(null); setTxHash(null); setApproveHash(null); setReceived(null); }, []);

  const execute = useCallback(
    async (p: { tokenIn: Token; tokenOut: Token; amountIn: bigint; quote: Quote; allowance?: bigint }) => {
      if (!address || !client) return false;
      const { tokenIn, tokenOut, amountIn, quote } = p;
      setError(null); setTxHash(null);
      let toastId = 0;
      try {
        // 1) approve when the router cannot yet pull the input token
        if (quote.kind === "swap" && !tokenIn.isNative && (p.allowance ?? 0n) < amountIn) {
          setStep("approving");
          toastId = toast.push({ kind: "pending", title: `Approve ${tokenIn.symbol}`, description: "Confirm the approval in your wallet" });
          const h = await writeContractAsync({ address: tokenIn.address, abi: erc20Abi, functionName: "approve", args: [CONTRACTS.router, maxUint256] });
          setApproveHash(h);
          toast.update(toastId, { description: "Waiting for confirmation…", txHash: h });
          const r = await client.waitForTransactionReceipt({ hash: h });
          if (r.status !== "success") throw new Error("Approval transaction failed");
          toast.update(toastId, { kind: "success", title: `${tokenIn.symbol} approved`, description: "You can now swap" });
          qc.invalidateQueries({ queryKey: ["readContract"] });
        }

        // 2) swap
        setStep("swapping");
        toastId = toast.push({ kind: "pending", title: `Swapping ${tokenIn.symbol} → ${tokenOut.symbol}`, description: "Confirm the swap in your wallet" });
        const minOut = (quote.amountOut * BigInt(10_000 - settings.slippageBps)) / 10_000n;
        let hash: `0x${string}`;
        if (quote.kind === "wrap") {
          hash = await writeContractAsync({ address: CONTRACTS.weth, abi: wethAbi, functionName: "deposit", value: amountIn });
        } else if (quote.kind === "unwrap") {
          hash = await writeContractAsync({ address: CONTRACTS.weth, abi: wethAbi, functionName: "withdraw", args: [amountIn] });
        } else {
          const deadline = await chainDeadline(client, settings.deadlineMin);
          if (tokenIn.isNative) {
            hash = await writeContractAsync({ address: CONTRACTS.router, abi: routerAbi, functionName: "swapExactETHForTokens", args: [minOut, quote.path, address, deadline], value: amountIn });
          } else if (tokenOut.isNative) {
            hash = await writeContractAsync({ address: CONTRACTS.router, abi: routerAbi, functionName: "swapExactTokensForETH", args: [amountIn, minOut, quote.path, address, deadline] });
          } else {
            hash = await writeContractAsync({ address: CONTRACTS.router, abi: routerAbi, functionName: "swapExactTokensForTokens", args: [amountIn, minOut, quote.path, address, deadline] });
          }
        }
        setTxHash(hash);
        toast.update(toastId, { description: "Waiting for confirmation…", txHash: hash });
        const receipt = await client.waitForTransactionReceipt({ hash });
        if (receipt.status !== "success") throw new Error("Transaction reverted on-chain");
        // actual amount received (from logs), not the pre-trade estimate
        let got: bigint | null = null;
        try {
          if (tokenOut.isNative) {
            const w = parseEventLogs({ abi: wethAbi, logs: receipt.logs, eventName: "Withdrawal" }).filter((l) => l.address.toLowerCase() === CONTRACTS.weth.toLowerCase());
            if (w.length) got = w[w.length - 1].args.wad as bigint;
          } else {
            const t = parseEventLogs({ abi: erc20Abi, logs: receipt.logs, eventName: "Transfer" })
              .filter((l) => l.address.toLowerCase() === tokenOut.address.toLowerCase() && l.args.to.toLowerCase() === address.toLowerCase());
            if (t.length) got = t.reduce((a, l) => a + l.args.value, 0n);
          }
        } catch { /* fall back to estimate */ }
        setReceived(got);
        toast.update(toastId, { kind: "success", title: "Swap confirmed", description: `${tokenIn.symbol} → ${tokenOut.symbol}`, txHash: hash });
        setStep("success");
        qc.invalidateQueries({ queryKey: ["readContracts"] });
        qc.invalidateQueries({ queryKey: ["readContract"] });
        qc.invalidateQueries({ queryKey: ["balance"] });
        qc.invalidateQueries({ queryKey: ["quote"] });
        refreshWhenIndexed(qc);   // History/Portfolio update as soon as the indexer has the swap
        return true;
      } catch (e) {
        const msg = friendlyError(e);
        setError(msg);
        setStep("error");
        if (toastId) toast.update(toastId, { kind: "error", title: "Transaction failed", description: msg });
        else toast.push({ kind: "error", title: "Transaction failed", description: msg });
        return false;
      }
    },
    [address, client, qc, settings.deadlineMin, settings.slippageBps, toast, writeContractAsync]
  );

  return { step, error, txHash, approveHash, received, execute, reset };
}
