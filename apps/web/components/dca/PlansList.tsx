"use client";

import { useQuery } from "@tanstack/react-query";
import { useAccount } from "wagmi";
import { Skeleton, TokenIcon } from "@/components/ui";
import { useDcaPlan } from "@/hooks/useDcaPlan";
import { useMounted } from "@/hooks/useMounted";
import { api } from "@/lib/api";
import { cn, formatAmount, fmtPrice } from "@/lib/format";
import type { ApiDcaPlan } from "@/lib/types";
import { NATIVE_SYMBOL } from "@/lib/config";

const badge = { active: "bg-brand/15 text-brand", completed: "bg-up/15 text-up", cancelled: "bg-white/10 text-muted" } as const;
const big = (v: string) => BigInt(v.split(".")[0] || "0");
const every = (s: number) => (s < 3600 ? `${Math.round(s / 60)} min` : s < 86_400 ? `${Math.round(s / 3600)} h` : s < 604_800 ? `${Math.round(s / 86_400)} day` : `${Math.round(s / 604_800)} week`);

function Row({ p, onCancel, cancelling }: { p: ApiDcaPlan; onCancel: (id: string) => void; cancelling: boolean }) {
  const pct = (p.cyclesDone / p.cyclesTotal) * 100;
  const next = Math.floor((new Date(p.nextExec).getTime() - Date.now()) / 1000);
  return (
    <li className="space-y-2 px-4 py-3 text-sm" data-testid="plan-row" data-id={p.id} data-status={p.status} data-done={p.cyclesDone}>
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn("rounded-md px-1.5 py-0.5 text-[10px] font-semibold uppercase", badge[p.status])} data-testid="plan-status">{p.status}</span>
        <TokenIcon token={p.tokenIn} size={18} />
        <span className="font-semibold">{formatAmount(big(p.amountPerCycle), p.tokenIn.decimals)} {p.nativeIn ? NATIVE_SYMBOL : p.tokenIn.symbol}</span>
        <span className="text-faint">→</span>
        <TokenIcon token={p.tokenOut} size={18} />
        <span className="font-semibold">{p.nativeOut ? NATIVE_SYMBOL : p.tokenOut.symbol}</span>
        <span className="text-xs text-muted">every {every(p.intervalSecs)}</span>
        <span className="ml-auto text-xs text-muted">#{p.id}</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-white/8" role="progressbar" aria-valuenow={p.cyclesDone} aria-valuemax={p.cyclesTotal}><div className="h-full rounded-full bg-gradient-to-r from-brand to-brand-2 transition-all" style={{ width: `${pct}%` }} data-testid="plan-progress" /></div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
        <span data-testid="plan-summary">{p.cyclesDone}/{p.cyclesTotal} done · spent <span className="tabular text-ink">{formatAmount(big(p.totalIn), p.tokenIn.decimals)}</span> · got <span className="tabular text-ink" data-testid="plan-got">{formatAmount(big(p.totalOut), p.tokenOut.decimals)} {p.tokenOut.symbol}</span>
          {p.cyclesDone > 0 && <> · avg <span className="tabular text-ink" data-testid="plan-avg">{fmtPrice(p.avgPrice)}</span></>}</span>
        <span className="flex items-center gap-3">
          {p.status === "active" && <span>{next <= 0 ? "due now" : next < 120 ? `next in ${next}s` : `next in ${Math.ceil(next / 60)}m`}</span>}
          {p.status === "active" && <button className="btn-secondary !px-3 !py-1 text-xs" disabled={cancelling} onClick={() => onCancel(p.id)} data-testid="plan-cancel">{cancelling ? "Cancelling…" : "Cancel"}</button>}
        </span>
      </div>
    </li>
  );
}

export function PlansList() {
  const mounted = useMounted();
  const { address, isConnected } = useAccount();
  const { cancel, cancelling } = useDcaPlan();
  const q = useQuery({ queryKey: ["dca", address], queryFn: () => api.dcaPlans(address!), enabled: !!address, refetchInterval: 5_000 });
  if (!mounted || !isConnected) return null;
  const active = (q.data ?? []).filter((p) => p.status === "active");
  const closed = (q.data ?? []).filter((p) => p.status !== "active").slice(0, 8);
  return (
    <div className="card w-full max-w-[480px] overflow-hidden" data-testid="plans-card">
      <div className="flex items-center justify-between border-b border-line px-4 py-3"><h2 className="font-semibold">Your recurring buys</h2><span className="text-xs text-muted" data-testid="plans-active-count">{active.length} active</span></div>
      {q.isLoading ? <div className="space-y-2 p-4"><Skeleton className="h-14" /></div>
        : (q.data?.length ?? 0) === 0 ? <p className="px-4 py-8 text-center text-sm text-muted" data-testid="plans-empty">No recurring buys yet.</p>
        : <ul className="divide-y divide-line">{[...active, ...closed].map((p) => <Row key={p.id} p={p} onCancel={cancel} cancelling={cancelling === p.id} />)}</ul>}
    </div>
  );
}
