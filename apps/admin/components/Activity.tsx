"use client";

import { useState } from "react";
import { Select, Skeleton, TokenIcon, type SelectOption } from "@/components/ui";
import { useAdminData } from "@/hooks/useAdminData";
import type { AdminOrder, AdminPlan } from "@/lib/admin";
import { cn, formatAmount, shortAddr, timeAgo } from "@/lib/format";

const big = (v: string) => BigInt(v || "0");
const tone: Record<string, string> = {
  open: "border-brand/35 bg-brand/15 text-gold",
  active: "border-brand/35 bg-brand/15 text-gold",
  filled: "border-up/35 bg-up/15 text-up",
  completed: "border-up/35 bg-up/15 text-up",
  cancelled: "border-line bg-white/[0.06] text-muted",
  expired: "border-warn/35 bg-warn/15 text-warn",
};
const dotTone: Record<string, string> = {
  all: "bg-ink/70",
  open: "bg-gold",
  active: "bg-gold",
  filled: "bg-up",
  completed: "bg-up",
  cancelled: "bg-muted",
  expired: "bg-warn",
};

const Badge = ({ s }: { s: string }) => (
  <span className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider", tone[s] ?? "border-line bg-white/10 text-muted")}>
    <span className={cn("size-1.5 rounded-full", dotTone[s] ?? "bg-muted")} />
    {s}
  </span>
);

function StatusFilter({ value, set, options, id }: { value: string; set: (v: string) => void; options: string[]; id: string }) {
  const opts: SelectOption[] = options.map((o) => ({
    value: o,
    label: o === "all" ? "All statuses" : o.charAt(0).toUpperCase() + o.slice(1),
    icon: <span className={cn("size-2 rounded-full", dotTone[o] ?? "bg-muted")} />,
  }));
  return (
    <Select
      value={value}
      onChange={set}
      options={opts}
      size="sm"
      align="right"
      minMenuWidth={180}
      menuTitle="Filter by status"
      testId={id}
      ariaLabel="Status filter"
      className="!w-auto min-w-[144px]"
    />
  );
}

export function Activity({ token, onExpire }: { token: string; onExpire: () => void }) {
  const [of, setOf] = useState("all");
  const [pf, setPf] = useState("all");
  const orders = useAdminData<{ orders: AdminOrder[] }>(`/v1/admin/orders?status=${of}`, token, onExpire);
  const plans = useAdminData<{ plans: AdminPlan[] }>(`/v1/admin/dca?status=${pf}`, token, onExpire);

  return (
    <div className="space-y-6" data-testid="admin-activity">
      <section className="card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <h2 className="font-semibold text-ink">Limit orders</h2>
            <span className="text-xs text-muted">all users</span>
          </div>
          <StatusFilter id="adm-orders-filter" value={of} set={setOf} options={["all", "open", "filled", "cancelled", "expired"]} />
        </div>
        {!orders.data ? <Skeleton className="m-4 h-24" /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px]" data-testid="adm-orders">
              <thead className="border-b border-line bg-white/[0.02]">
                <tr><th className="th">#</th><th className="th">Maker</th><th className="th">Sell</th><th className="th">For at least</th><th className="th">Status</th><th className="th text-right">Created</th></tr>
              </thead>
              <tbody className="divide-y divide-line">
                {orders.data.orders.map((o) => (
                  <tr key={o.id} className="transition hover:bg-white/[0.025]" data-testid="adm-order-row" data-id={o.id} data-status={o.status} data-maker={o.maker}>
                    <td className="td tabular text-muted">{o.id}</td>
                    <td className="td font-mono text-xs text-ink/90">{shortAddr(o.maker)}</td>
                    <td className="td"><span className="flex items-center gap-2"><TokenIcon token={o.tokenIn} size={20} /><span className="tabular font-medium">{formatAmount(big(o.amountIn), o.tokenIn.decimals)} {o.tokenIn.symbol}</span></span></td>
                    <td className="td"><span className="flex items-center gap-2"><TokenIcon token={o.tokenOut} size={20} /><span className="tabular font-medium">{formatAmount(big(o.minAmountOut), o.tokenOut.decimals)} {o.tokenOut.symbol}</span></span></td>
                    <td className="td"><Badge s={o.status} /></td>
                    <td className="td text-right text-xs text-muted">{timeAgo(o.createdAt)}</td>
                  </tr>
                ))}
                {orders.data.orders.length === 0 && (
                  <tr><td colSpan={6} className="td py-10 text-center text-muted" data-testid="adm-orders-empty">No orders found for this filter.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <h2 className="font-semibold text-ink">Recurring buys</h2>
            <span className="text-xs text-muted">all users</span>
          </div>
          <StatusFilter id="adm-plans-filter" value={pf} set={setPf} options={["all", "active", "completed", "cancelled"]} />
        </div>
        {!plans.data ? <Skeleton className="m-4 h-24" /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px]" data-testid="adm-plans">
              <thead className="border-b border-line bg-white/[0.02]">
                <tr><th className="th">#</th><th className="th">Maker</th><th className="th">Buy</th><th className="th">Progress</th><th className="th">Status</th><th className="th text-right">Created</th></tr>
              </thead>
              <tbody className="divide-y divide-line">
                {plans.data.plans.map((p) => {
                  const done = p.cyclesTotal - p.cyclesLeft;
                  const pct = p.cyclesTotal > 0 ? (done / p.cyclesTotal) * 100 : 0;
                  return (
                    <tr key={p.id} className="transition hover:bg-white/[0.025]" data-testid="adm-plan-row" data-id={p.id} data-status={p.status} data-maker={p.maker}>
                      <td className="td tabular text-muted">{p.id}</td>
                      <td className="td font-mono text-xs text-ink/90">{shortAddr(p.maker)}</td>
                      <td className="td font-medium">{formatAmount(big(p.amountPerCycle), p.tokenIn.decimals)} {p.tokenIn.symbol} <span className="text-faint">→</span> {p.tokenOut.symbol}</td>
                      <td className="td">
                        <div className="flex items-center gap-2.5">
                          <div className="h-1.5 w-20 overflow-hidden rounded-full bg-white/[0.08]">
                            <div className="h-full rounded-full bg-up transition-all" style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} />
                          </div>
                          <span className="tabular text-xs text-muted">{done}/{p.cyclesTotal}</span>
                        </div>
                      </td>
                      <td className="td"><Badge s={p.status} /></td>
                      <td className="td text-right text-xs text-muted">{timeAgo(p.createdAt)}</td>
                    </tr>
                  );
                })}
                {plans.data.plans.length === 0 && (
                  <tr><td colSpan={6} className="td py-10 text-center text-muted" data-testid="adm-plans-empty">No plans found for this filter.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
