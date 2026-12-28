"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { decodeEventLog } from "viem";
import { useAccount, usePublicClient } from "wagmi";
import { useWrite } from "@/hooks/useWrite";
import { tokenLaunchpadAbi } from "@dex/abi";
import { useToast } from "@/components/ui/Toast";
import { CONTRACTS, CHAIN_ID } from "@/lib/config";
import { friendlyError } from "@/lib/format";
import { refreshWhenIndexed } from "@/lib/refreshIndexed";

export interface LaunchResult { token: `0x${string}`; pair: `0x${string}`; lockId: bigint; txHash: `0x${string}`; symbol: string }

export function useLaunch() {
  const { address } = useAccount();
  const client = usePublicClient({ chainId: CHAIN_ID });
  const { writeContractAsync } = useWrite();
  const toast = useToast();
  const qc = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);

  const refresh = useCallback(() => {
    for (const k of ["launches", "tokens", "pools", "stats", "readContracts", "balance", "positions"]) qc.invalidateQueries({ queryKey: [k] });
  }, [qc]);

  const launch = useCallback(async (p: { name: string; symbol: string; supply: bigint; liquidityBps: number; lockSeconds: number; eth: bigint }): Promise<LaunchResult | null> => {
    if (!address || !client) return null;
    setBusy("launch");
    const id = toast.push({ kind: "pending", title: `Launching ${p.symbol}`, description: "Confirm in your wallet" });
    try {
      const hash = await writeContractAsync({
        address: CONTRACTS.launchpad, abi: tokenLaunchpadAbi, functionName: "launch",
        args: [p.name, p.symbol, p.supply, p.liquidityBps, p.lockSeconds], value: p.eth,
      });
      toast.update(id, { description: "Waiting for confirmation…", txHash: hash });
      const r = await client.waitForTransactionReceipt({ hash });
      if (r.status !== "success") throw new Error("Transaction reverted on-chain");
      let out: LaunchResult | null = null;
      for (const l of r.logs) {
        if (l.address.toLowerCase() !== CONTRACTS.launchpad.toLowerCase()) continue;
        try {
          const ev = decodeEventLog({ abi: tokenLaunchpadAbi, data: l.data, topics: l.topics });
          if (ev.eventName === "TokenLaunched") out = { token: ev.args.token, pair: ev.args.pair, lockId: ev.args.lockId, txHash: hash, symbol: p.symbol };
        } catch { /* not ours */ }
      }
      toast.update(id, { kind: "success", title: `${p.symbol} launched`, description: "Pool created and liquidity locked", txHash: hash });
      refresh();
      refreshWhenIndexed(qc);
      return out;
    } catch (e) {
      toast.update(id, { kind: "error", title: "Launch failed", description: friendlyError(e) });
      return null;
    } finally { setBusy(null); }
  }, [address, client, refresh, toast, writeContractAsync]);

  const act = useCallback(async (key: string, title: string, done: string, send: () => Promise<`0x${string}`>) => {
    if (!client) return false;
    setBusy(key);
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
  }, [client, refresh, toast]);

  const unlock = useCallback((lockId: string) =>
    act(`unlock:${lockId}`, "Unlocking liquidity", "Liquidity unlocked", () => writeContractAsync({ address: CONTRACTS.launchpad, abi: tokenLaunchpadAbi, functionName: "unlock", args: [BigInt(lockId)] })), [act, writeContractAsync]);
  const extend = useCallback((lockId: string, newUnlockTime: number) =>
    act(`extend:${lockId}`, "Extending lock", "Lock extended", () => writeContractAsync({ address: CONTRACTS.launchpad, abi: tokenLaunchpadAbi, functionName: "extendLock", args: [BigInt(lockId), BigInt(newUnlockTime)] })), [act, writeContractAsync]);

  return { busy, launch, unlock, extend };
}
