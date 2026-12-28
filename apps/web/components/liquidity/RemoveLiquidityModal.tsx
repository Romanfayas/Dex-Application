"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { erc20Abi } from "viem";
import { useAccount, usePublicClient, useReadContract } from "wagmi";
import { useWrite } from "@/hooks/useWrite";
import { routerAbi } from "@dex/abi";
import { Modal, PairIcons, Spinner } from "@/components/ui";
import { useToast } from "@/components/ui/Toast";
import { useSettings } from "@/hooks/useSettings";
import { chainDeadline } from "@/hooks/useSwap";
import { CONTRACTS, NATIVE_SYMBOL, CHAIN_ID } from "@/lib/config";
import { cn, formatAmount, friendlyError } from "@/lib/format";
import type { Position } from "@/lib/types";
import { refreshWhenIndexed } from "@/lib/refreshIndexed";

export function RemoveLiquidityModal({ position, onClose }: { position: Position | null; onClose: () => void }) {
  const { address } = useAccount();
  const client = usePublicClient({ chainId: CHAIN_ID });
  const { writeContractAsync } = useWrite();
  const { settings } = useSettings();
  const toast = useToast();
  const qc = useQueryClient();
  const [pct, setPct] = useState(50);
  const [asEth, setAsEth] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  const pool = position?.pool as `0x${string}` | undefined;
  const lpBal = useReadContract({ chainId: CHAIN_ID, address: pool, abi: erc20Abi, functionName: "balanceOf", args: address ? [address] : undefined, query: { enabled: !!pool && !!address } });
  const allowance = useReadContract({ chainId: CHAIN_ID, address: pool, abi: erc20Abi, functionName: "allowance", args: address ? [address, CONTRACTS.router] : undefined, query: { enabled: !!pool && !!address } });

  if (!position) return null;
  const p = position;
  const lp = ((lpBal.data ?? BigInt(p.lpBalance)) * BigInt(pct)) / 100n;
  const a0 = (BigInt(p.amount0) * BigInt(pct)) / 100n, a1 = (BigInt(p.amount1) * BigInt(pct)) / 100n;
  const weth = CONTRACTS.weth.toLowerCase();
  const ethSide = p.token0.address === weth ? 0 : p.token1.address === weth ? 1 : -1;
  const useEth = ethSide >= 0 && asEth;
  const slip = BigInt(10_000 - settings.slippageBps);

  const remove = async () => {
    if (!address || !client || lp === 0n) return;
    try {
      if ((allowance.data ?? 0n) < lp) {
        setBusy("Approving LP tokens…");
        const id = toast.push({ kind: "pending", title: "Approve LP tokens", description: "Confirm in your wallet" });
        const h = await writeContractAsync({ address: pool!, abi: erc20Abi, functionName: "approve", args: [CONTRACTS.router, lp] });
        toast.update(id, { description: "Waiting for confirmation…", txHash: h });
        const r = await client.waitForTransactionReceipt({ hash: h });
        if (r.status !== "success") throw new Error("Approval failed");
        toast.update(id, { kind: "success", title: "LP tokens approved" });
      }
      setBusy("Removing liquidity…");
      const id = toast.push({ kind: "pending", title: `Removing ${p.token0.symbol}/${p.token1.symbol} liquidity`, description: "Confirm in your wallet" });
      const deadline = await chainDeadline(client, settings.deadlineMin);
      const m0 = (a0 * slip) / 10_000n, m1 = (a1 * slip) / 10_000n;
      const hash = useEth
        ? await writeContractAsync({
            address: CONTRACTS.router, abi: routerAbi, functionName: "removeLiquidityETH",
            args: [(ethSide === 0 ? p.token1.address : p.token0.address) as `0x${string}`, lp, ethSide === 0 ? m1 : m0, ethSide === 0 ? m0 : m1, address, deadline],
          })
        : await writeContractAsync({
            address: CONTRACTS.router, abi: routerAbi, functionName: "removeLiquidity",
            args: [p.token0.address as `0x${string}`, p.token1.address as `0x${string}`, lp, m0, m1, address, deadline],
          });
      toast.update(id, { description: "Waiting for confirmation…", txHash: hash });
      const rc = await client.waitForTransactionReceipt({ hash });
      if (rc.status !== "success") throw new Error("Transaction reverted on-chain");
      toast.update(id, { kind: "success", title: "Liquidity removed", description: `${p.token0.symbol}/${p.token1.symbol}`, txHash: hash });
      for (const k of ["readContract", "readContracts", "balance"]) qc.invalidateQueries({ queryKey: [k] });
      refreshWhenIndexed(qc);
      onClose();
    } catch (e) {
      toast.push({ kind: "error", title: "Could not remove liquidity", description: friendlyError(e) });
    } finally { setBusy(null); }
  };

  return (
    <Modal open onClose={() => !busy && onClose()} title="Remove liquidity">
      <div className="space-y-5 p-5" data-testid="remove-modal">
        <div className="flex items-center gap-3"><PairIcons a={p.token0} b={p.token1} size={34} /><span className="text-lg font-semibold">{p.token0.symbol} / {p.token1.symbol}</span></div>
        <div className="card-flat p-4">
          <p className="tabular text-4xl font-bold" data-testid="remove-pct">{pct}%</p>
          <input type="range" min={1} max={100} value={pct} onChange={(e) => setPct(Number(e.target.value))} className="mt-3 w-full accent-[#e8c99b]" aria-label="Amount to remove" data-testid="remove-slider" />
          <div className="mt-2 flex gap-2">{[25, 50, 75, 100].map((v) => <button key={v} onClick={() => setPct(v)} className={cn("btn-secondary flex-1 !py-1.5 text-xs", pct === v && "!border-brand !bg-brand/15")}>{v === 100 ? "Max" : `${v}%`}</button>)}</div>
        </div>
        <div className="card-flat space-y-2 p-4 text-sm">
          <p className="label">You will receive (min. {(settings.slippageBps / 100).toFixed(2)}% slippage)</p>
          <div className="flex items-center justify-between"><span>{useEth && ethSide === 0 ? NATIVE_SYMBOL : p.token0.symbol}</span><span className="tabular font-medium" data-testid="remove-out0">{formatAmount(a0, p.token0.decimals)}</span></div>
          <div className="flex items-center justify-between"><span>{useEth && ethSide === 1 ? NATIVE_SYMBOL : p.token1.symbol}</span><span className="tabular font-medium" data-testid="remove-out1">{formatAmount(a1, p.token1.decimals)}</span></div>
          {ethSide >= 0 && <label className="mt-2 flex cursor-pointer items-center gap-2 text-xs text-muted"><input type="checkbox" checked={asEth} onChange={(e) => setAsEth(e.target.checked)} className="accent-[#e8c99b]" /> Receive as native {NATIVE_SYMBOL}</label>}
        </div>
        <button className="btn-primary w-full !rounded-2xl !py-4" disabled={!!busy || lp === 0n} onClick={remove} data-testid="remove-confirm">{busy ? <><Spinner /> {busy}</> : (allowance.data ?? 0n) < lp ? "Approve & remove" : "Remove liquidity"}</button>
      </div>
    </Modal>
  );
}
