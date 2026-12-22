"use client";

import { useState } from "react";
import { Skeleton, TokenIcon } from "@/components/ui";
import { useAdminData } from "@/hooks/useAdminData";
import type { AdminOrder, AdminPlan } from "@/lib/admin";
import { cn, formatAmount, shortAddr, timeAgo } from "@/lib/format";

const big = (v: string) => BigInt(v || "0");
const tone: Record<string, string> = { open: "bg-brand/15 text-brand", active: "bg-brand/15 text-brand", filled: "bg-up/15 text-up", completed: "bg-up/15 text-up", cancelled: "bg-white/10 text-muted", expired: "bg-warn/15 text-warn" };
const Badge = ({ s }: { s: string }) => <span className={cn("rounded-md px-1.5 py-0.5 text-[10px] font-semibold uppercase", tone[s] ?? "bg-white/10")}>{s}</span>;

export function Activity({ token, onExpire }: { token: string; onExpire: () => void }) {
  const [of, setOf] = useState("all");
  const [pf, setPf] = useState("all");
  const orders = useAdminData<{ orders: AdminOrder[] }>(`/v1/admin/orders?status=${of}`, token, onExpire);
  const plans = useAdminData<{ plans: AdminPlan[] }>(`/v1/admin/dca?status=${pf}`, token, onExpire);
  const Filter = ({ value, set, options, id }: { value: string; set: (v: string) => void; options: string[]; id: string }) => (
    <select className="input !w-auto !py-1.5 text-sm" value={value} onChange={(e) => set(e.target.value)} data-testid={id} aria-label="Status filter">{options.map((o) => <option key={o}>{o}</option>)}</select>
  );
  return (
    <div className="space-y-6" data-testid="admin-activity">
      <section className="card overflow-x-auto">
        <div className="flex items-center justify-between border-b border-line px-5 py-3"><h2 className="font-semibold">Limit orders (all users)</h2><Filter id="adm-orders-filter" value={of} set={setOf} options={["all", "open", "filled", "cancelled", "expired"]} /></div>
        {!orders.data ? <Skeleton className="m-4 h-24" /> : (
          <table className="w-full min-w-[720px]" data-testid="adm-orders">
            <thead className="border-b border-line"><tr><th className="th">#</th><th className="th">Maker</th><th className="th">Sell</th><th className="th">For at least</th><th className="th">Status</th><th className="th text-right">Created</th></tr></thead>
            <tbody className="divide-y divide-line">
              {orders.data.orders.map((o) => (
                <tr key={o.id} data-testid="adm-order-row" data-id={o.id} data-status={o.status} data-maker={o.maker}>
                  <td className="td tabular text-muted">{o.id}</td><td className="td tabular">{shortAddr(o.maker)}</td>
                  <td className="td"><span className="flex items-center gap-1.5"><TokenIcon token={o.tokenIn} size={18} />{formatAmount(big(o.amountIn), o.tokenIn.decimals)} {o.tokenIn.symbol}</span></td>
                  <td className="td"><span className="flex items-center gap-1.5"><TokenIcon token={o.tokenOut} size={18} />{formatAmount(big(o.minAmountOut), o.tokenOut.decimals)} {o.tokenOut.symbol}</span></td>
                  <td className="td"><Badge s={o.status} /></td><td className="td text-right text-muted">{timeAgo(o.createdAt)}</td>
                </tr>
              ))}
              {orders.data.orders.length === 0 && <tr><td colSpan={6} className="td text-center text-muted" data-testid="adm-orders-empty">No orders</td></tr>}
            </tbody>
          </table>
        )}
      </section>

      <section className="card overflow-x-auto">
        <div className="flex items-center justify-between border-b border-line px-5 py-3"><h2 className="font-semibold">Recurring buys (all users)</h2><Filter id="adm-plans-filter" value={pf} set={setPf} options={["all", "active", "completed", "cancelled"]} /></div>
        {!plans.data ? <Skeleton className="m-4 h-24" /> : (
          <table className="w-full min-w-[720px]" data-testid="adm-plans">
            <thead className="border-b border-line"><tr><th className="th">#</th><th className="th">Maker</th><th className="th">Buy</th><th className="th">Progress</th><th className="th">Status</th><th className="th text-right">Created</th></tr></thead>
            <tbody className="divide-y divide-line">
              {plans.data.plans.map((p) => (
                <tr key={p.id} data-testid="adm-plan-row" data-id={p.id} data-status={p.status} data-maker={p.maker}>
                  <td className="td tabular text-muted">{p.id}</td><td className="td tabular">{shortAddr(p.maker)}</td>
                  <td className="td">{formatAmount(big(p.amountPerCycle), p.tokenIn.decimals)} {p.tokenIn.symbol} → {p.tokenOut.symbol}</td>
                  <td className="td tabular">{p.cyclesTotal - p.cyclesLeft}/{p.cyclesTotal}</td>
                  <td className="td"><Badge s={p.status} /></td><td className="td text-right text-muted">{timeAgo(p.createdAt)}</td>
                </tr>
              ))}
              {plans.data.plans.length === 0 && <tr><td colSpan={6} className="td text-center text-muted" data-testid="adm-plans-empty">No plans</td></tr>}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
