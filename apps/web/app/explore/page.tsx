"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { RiskBadge } from "@/components/tokens/Risk";
import type { DiscoverTab } from "@/lib/types";
import Link from "next/link";
import { SeriesChart } from "@/components/charts/BarChart";
import { PoolsTable } from "@/components/pools/PoolsTable";
import { Change, ErrorBox, Skeleton, StatCard, TokenIcon } from "@/components/ui";
import { api } from "@/lib/api";
import { fmtUsd } from "@/lib/format";

export default function ExplorePage() {
  const stats = useQuery({ queryKey: ["stats"], queryFn: api.stats, retry: 1 });
  const [tab, setTab] = useState<DiscoverTab | "all">("all");
  const tokens = useQuery({ queryKey: ["tokens", "discover", tab], queryFn: () => (tab === "all" ? api.tokens() : api.discover(tab, 20)), retry: 1 });
  const pools = useQuery({ queryKey: ["pools", "tvl", ""], queryFn: () => api.pools({ sort: "tvl", limit: 100 }) });
  const s = stats.data;

  if (stats.isError) return <div className="mx-auto max-w-xl"><ErrorBox message="Analytics are unavailable: the API could not be reached." onRetry={() => stats.refetch()} /></div>;

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Explore</h1>
        <p className="mt-1 text-sm text-muted">Protocol-wide analytics, indexed live from the chain.</p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Total value locked" value={fmtUsd(s?.tvlUsd, true)} loading={!s} />
        <StatCard label="Volume (24h)" value={fmtUsd(s?.volume24hUsd, true)} loading={!s} sub={s && `${s.tx24h} swaps`} />
        <StatCard label="Fees (24h)" value={fmtUsd(s?.fees24hUsd)} loading={!s} />
        <StatCard label="Traders / Pools" value={s ? `${s.traders} / ${s.poolCount}` : "-"} loading={!s} />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="card p-5">
          <h2 className="mb-1 font-semibold">Daily volume</h2>
          <p className="mb-4 text-xs text-muted">Last 14 days</p>
          {s ? <SeriesChart data={s.volumeSeries} kind="bars" /> : <Skeleton className="h-[220px]" />}
        </div>
        <div className="card p-5">
          <h2 className="mb-1 font-semibold">Total value locked</h2>
          <p className="mb-4 text-xs text-muted">Last 14 days</p>
          {s ? <SeriesChart data={s.tvlSeries} kind="area" color="#22d3ee" /> : <Skeleton className="h-[220px]" />}
        </div>
      </div>

      <section>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">Tokens</h2>
          <div className="flex gap-1 rounded-xl border border-line p-1" role="tablist" aria-label="Token discovery">
            {([["all", "All"], ["trending", "Trending"], ["new", "New"], ["gainers", "Top gainers"], ["losers", "Top losers"]] as const).map(([k, label]) => (
              <button key={k} role="tab" aria-selected={tab === k} data-testid={`disc-tab-${k}`} onClick={() => setTab(k)}
                className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${tab === k ? "bg-white/10 text-ink" : "text-muted hover:text-ink"}`}>{label}</button>
            ))}
          </div>
        </div>
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[600px]" data-testid="tokens-table" data-tab={tab}>
            <thead className="border-b border-line"><tr><th className="th w-10">#</th><th className="th">Token</th><th className="th text-right">Price</th><th className="th text-right">Change (24h)</th><th className="th text-right">Volume 24h</th><th className="th text-right">TVL</th></tr></thead>
            <tbody className="divide-y divide-line">
              {tokens.isLoading && Array.from({ length: 4 }).map((_, i) => <tr key={i}><td colSpan={6} className="td"><Skeleton className="h-6" /></td></tr>)}
              {tokens.data?.map((t, i) => (
                <tr key={t.address} className="hover:bg-white/3" data-testid="token-row" data-symbol={t.symbol}>
                  <td className="td text-faint">{i + 1}</td>
                  <td className="td"><Link href={`/tokens/${t.address}`} className="flex items-center gap-3 hover:opacity-80"><TokenIcon token={t} size={28} /><span className="font-semibold">{t.symbol}</span><span className="hidden text-muted sm:inline">{t.name}</span><RiskBadge risk={t.risk} /></Link></td>
                  <td className="td tabular text-right font-medium">{fmtUsd(t.priceUsd)}</td>
                  <td className="td text-right"><Change value={t.priceChange24h} /></td>
                  <td className="td tabular text-right">{fmtUsd(t.volume24hUsd, true)}</td>
                  <td className="td tabular text-right">{fmtUsd(t.tvlUsd, true)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <div className="mb-3 flex items-center justify-between"><h2 className="text-lg font-semibold">Top pools</h2><Link href="/pools" className="text-sm text-brand hover:underline">All pools →</Link></div>
        <PoolsTable pools={pools.data?.pools} loading={pools.isLoading} limitRows={5} />
      </section>
    </div>
  );
}
