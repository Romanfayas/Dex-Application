"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useCallback, useMemo, useState } from "react";
import { PriceChart } from "@/components/charts/PriceChart";
import { DcaCard } from "@/components/dca/DcaCard";
import { PlansList } from "@/components/dca/PlansList";
import { LimitCard } from "@/components/limit/LimitCard";
import { OrdersList } from "@/components/limit/OrdersList";
import { SwapCard } from "@/components/swap/SwapCard";
import { StatCard } from "@/components/ui";
import { api } from "@/lib/api";
import { DCA_ENABLED, LIMIT_ORDERS_ENABLED } from "@/lib/config";
import { cn, fmtUsd } from "@/lib/format";
import { NATIVE, TOKENS, type Token, bySymbol, wrapped } from "@/lib/tokens";

export default function SwapPage() {
  const [mode, setMode] = useState<"swap" | "limit" | "dca">("swap");
  const [pair, setPair] = useState<[Token, Token]>([bySymbol("ETH") ?? NATIVE, bySymbol("tUSDC") ?? TOKENS[1]]);
  const onPairChange = useCallback((a: Token, b: Token) => setPair((p) => (p[0] === a && p[1] === b ? p : [a, b])), []);
  const pools = useQuery({ queryKey: ["pools", "all"], queryFn: () => api.pools({ limit: 200 }), staleTime: 30_000, retry: 0 });
  const stats = useQuery({ queryKey: ["stats"], queryFn: api.stats, retry: 0 });

  const [a, b] = pair;
  const direct = useMemo(() => {
    const wa = wrapped(a).toLowerCase(), wb = wrapped(b).toLowerCase();
    const p = pools.data?.pools.find((x) => (x.token0.address === wa && x.token1.address === wb) || (x.token0.address === wb && x.token1.address === wa));
    return p ? { pool: p, invert: p.token0.address !== wa } : null;
  }, [pools.data, a, b]);

  return (
    <div className="space-y-10">
      <section className="mx-auto max-w-2xl text-center">
        <p className="chip mx-auto mb-4 !border-brand/30 !bg-brand/10 !text-brand">● Live on testnet</p>
        <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">Swap tokens <span className="text-gradient">instantly.</span></h1>
        <p className="mt-3 text-base text-muted">Trade any pair with deep liquidity, best-route pricing and non-custodial security - straight from your wallet.</p>
      </section>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_480px]">
        <div className="order-2 space-y-6 lg:order-1">
          <PriceChart pool={direct?.pool.address} invert={direct?.invert} base={a.symbol} quote={b.symbol} title={`${a.symbol} / ${b.symbol}`} height={360} />
          <div className="grid gap-4 sm:grid-cols-3">
            <StatCard label="Total value locked" value={fmtUsd(stats.data?.tvlUsd, true)} loading={stats.isLoading} />
            <StatCard label="24h volume" value={fmtUsd(stats.data?.volume24hUsd, true)} loading={stats.isLoading} />
            <StatCard label="24h swaps" value={stats.data?.tx24h ?? "-"} loading={stats.isLoading} sub={<Link href="/explore" className="text-brand hover:underline">View analytics →</Link>} />
          </div>
        </div>
        <div className="order-1 flex flex-col items-center gap-4 lg:order-2 lg:sticky lg:top-24">
          {LIMIT_ORDERS_ENABLED && (
            <div className="flex gap-1 rounded-2xl border border-line bg-card p-1" role="tablist" aria-label="Trade type" data-testid="trade-tabs">
              {([["swap", "Swap"], ["limit", "Limit"], ...(DCA_ENABLED ? [["dca", "Recurring"]] : [])] as [typeof mode, string][]).map(([k, label]) => (
                <button key={k} role="tab" aria-selected={mode === k} data-testid={`tab-${k}`} onClick={() => setMode(k)}
                  className={cn("rounded-xl px-5 py-2 text-sm font-semibold transition", mode === k ? "bg-white/10 text-ink" : "text-muted hover:text-ink")}>{label}</button>
              ))}
            </div>
          )}
          {mode === "swap" || !LIMIT_ORDERS_ENABLED ? <SwapCard onPairChange={onPairChange} />
            : mode === "limit" ? <><LimitCard onPairChange={onPairChange} /><OrdersList /></>
            : <><DcaCard onPairChange={onPairChange} /><PlansList /></>}
        </div>
      </div>
    </div>
  );
}
