"use client";

import { useQuery } from "@tanstack/react-query";
import { useAccount } from "wagmi";
import { Skeleton, TokenIcon } from "@/components/ui";
import { useLimitOrder } from "@/hooks/useLimitOrder";
import { useMounted } from "@/hooks/useMounted";
import { api } from "@/lib/api";
import { NATIVE_SYMBOL, txUrl } from "@/lib/config";
import { cn, formatAmount, fmtPrice, shortAddr, timeAgo } from "@/lib/format";
import type { ApiOrder } from "@/lib/types";

const badge = { open: "bg-brand/15 text-brand", filled: "bg-up/15 text-up", cancelled: "bg-white/10 text-muted", expired: "bg-warn/15 text-warn" } as const;
const big = (v: string) => BigInt(v.split(".")[0] || "0");

function until(iso: string) {
  const s = Math.floor((new Date(iso).getTime() - Date.now()) / 1000);
  if (s <= 0) return "expiring";
  if (s < 3600) return `${Math.ceil(s / 60)}m left`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h left`;
  return `${Math.floor(s / 86_400)}d left`;
}

function Row({ o, onCancel, cancelling }: { o: ApiOrder; onCancel: (id: string) => void; cancelling: boolean }) {
  const min = big(o.minAmountOut), market = o.marketOut ? big(o.marketOut) : null;
  // how far the market must still move (in tokenOut terms) before this order can fill
  const gap = o.status === "open" && market && market > 0n ? (Number(min) / Number(market) - 1) * 100 : null;
  const link = txUrl(o.closeTx ?? o.createTx);
  return (
    <li className="space-y-2 px-4 py-3 text-sm" data-testid="order-row" data-id={o.id} data-status={o.status}>
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn("rounded-md px-1.5 py-0.5 text-[10px] font-semibold uppercase", badge[o.status])} data-testid="order-status">{o.status}</span>
        <TokenIcon token={o.tokenIn} size={18} />
        <span className="font-semibold">{formatAmount(big(o.amountIn), o.tokenIn.decimals)} {o.nativeIn ? NATIVE_SYMBOL : o.tokenIn.symbol}</span>
        <span className="text-faint">→</span>
        <TokenIcon token={o.tokenOut} size={18} />
        <span className="font-semibold">{o.status === "filled" && o.amountOut ? formatAmount(big(o.amountOut), o.tokenOut.decimals) : `≥ ${formatAmount(min, o.tokenOut.decimals)}`} {o.nativeOut ? NATIVE_SYMBOL : o.tokenOut.symbol}</span>
        <span className="ml-auto text-xs text-muted">#{o.id}</span>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
        <span>Limit <span className="tabular text-ink">{fmtPrice(o.limitPrice)}</span> {o.tokenOut.symbol} per {o.tokenIn.symbol}
          {gap !== null && (gap > 0.01 ? <span className="ml-2 text-warn" data-testid="order-gap">market needs +{gap.toFixed(2)}%</span> : <span className="ml-2 text-up" data-testid="order-gap">price reached, filling…</span>)}</span>
        <span className="flex items-center gap-3">
          {o.status === "open" ? <span>{until(o.expiry)}</span> : <span>{timeAgo(o.closedAt ?? o.createdAt)}</span>}
          {link ? <a className="text-brand-2 hover:underline" href={link} target="_blank" rel="noreferrer">{shortAddr(o.closeTx ?? o.createTx)} ↗</a> : null}
          {o.status === "open" && <button className="btn-secondary !px-3 !py-1 text-xs" disabled={cancelling} onClick={() => onCancel(o.id)} data-testid="order-cancel">{cancelling ? "Cancelling…" : "Cancel"}</button>}
        </span>
      </div>
    </li>
  );
}

export function OrdersList() {
  const mounted = useMounted();
  const { address, isConnected } = useAccount();
  const { cancel, cancelling } = useLimitOrder();
  const q = useQuery({ queryKey: ["orders", address], queryFn: () => api.orders(address!), enabled: !!address, refetchInterval: 5_000 });
  const open = (q.data ?? []).filter((o) => o.status === "open");
  const closed = (q.data ?? []).filter((o) => o.status !== "open").slice(0, 8);

  if (!mounted || !isConnected) return null;
  return (
    <div className="card w-full max-w-[480px] overflow-hidden" data-testid="orders-card">
      <div className="flex items-center justify-between border-b border-line px-4 py-3"><h2 className="font-semibold">Your orders</h2><span className="text-xs text-muted" data-testid="orders-open-count">{open.length} open</span></div>
      {q.isLoading ? <div className="space-y-2 p-4"><Skeleton className="h-12" /><Skeleton className="h-12" /></div>
        : (q.data?.length ?? 0) === 0 ? <p className="px-4 py-8 text-center text-sm text-muted" data-testid="orders-empty">No limit orders yet.</p>
        : <ul className="divide-y divide-line">{[...open, ...closed].map((o) => <Row key={o.id} o={o} onCancel={cancel} cancelling={cancelling === o.id} />)}</ul>}
    </div>
  );
}
