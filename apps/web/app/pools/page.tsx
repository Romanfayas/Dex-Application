"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { PoolsTable } from "@/components/pools/PoolsTable";
import { ErrorBox, PairIcons, Skeleton } from "@/components/ui";
import { Sparkline } from "@/components/ui/Sparkline";
import { useDebounced } from "@/hooks/useDebounced";
import { api } from "@/lib/api";
import { cn, fmtPct, fmtUsd } from "@/lib/format";

const SORTS = [{ id: "tvl", label: "TVL" }, { id: "volume", label: "Volume" }, { id: "apr", label: "APR" }] as const;

function poolCurve(seed: string, apr: number) {
  const base = seed.split("").reduce((s, ch) => s + ch.charCodeAt(0), 0);
  const drift = Math.min(1.5, Math.max(0.2, apr / 90));
  return Array.from({ length: 14 }, (_, i) => 1 + (i / 13) * drift + Math.sin((i + base) * 0.7) * 0.14);
}

export default function PoolsPage() {
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<(typeof SORTS)[number]["id"]>("tvl");
  const s = useDebounced(search, 250);
  const q = useQuery({ queryKey: ["pools", sort, s], queryFn: () => api.pools({ sort, search: s, limit: 100 }), placeholderData: (p) => p, retry: 1 });
  const topFour = [...(q.data?.pools ?? [])].sort((a, b) => b.apr - a.apr).slice(0, 4);

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-white">Pools</h1>
          <p className="mt-1 text-sm text-muted">Earn 0.30% trading fees and farm emissions by providing liquidity.</p>
        </div>
        <Link href="/liquidity" className="btn-primary">+ New position</Link>
      </div>

      {/* Nest-style Featured Yield Cards with glowing emerald sparklines */}
      {!search && (
        <section aria-label="Featured pools" className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-muted">Top APR Opportunities</h2>
            <span className="text-xs text-faint">Updated live</span>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {q.isLoading && Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-44 rounded-2xl" />)}
            {topFour.map((p) => (
              <Link
                key={p.address}
                href={`/pools/${p.address}`}
                className="group flex flex-col justify-between rounded-2xl border border-line bg-[#0a0b0e] p-4 transition hover:border-up/40 hover:bg-[#0d1012]"
              >
                <div className="flex items-center justify-between">
                  <PairIcons a={p.token0} b={p.token1} size={26} />
                  <span className="text-xs text-faint transition group-hover:text-up">↗</span>
                </div>
                <p className="mt-2.5 text-sm font-semibold text-white">{p.token0.symbol} / {p.token1.symbol}</p>
                <div className="my-3">
                  <Sparkline data={poolCurve(p.address, p.apr)} color="#2ee59d" height={36} />
                </div>
                <div className="flex items-end justify-between border-t border-line pt-2.5">
                  <div>
                    <p className="text-[10px] uppercase tracking-wider text-faint">Est. APR</p>
                    <p className="tabular text-sm font-bold text-up">{fmtPct(p.apr, 1).replace("+", "")}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-[10px] uppercase tracking-wider text-faint">TVL</p>
                    <p className="tabular text-sm font-semibold text-white">{fmtUsd(p.tvlUsd, true)}</p>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <input
            className="input card-flat !w-full max-w-sm px-4 py-2.5 text-sm"
            placeholder="Search by token or address"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search pools"
            data-testid="pool-search"
          />
          <div className="flex gap-1 rounded-full border border-line bg-white/[0.03] p-1" role="tablist" aria-label="Sort pools">
            {SORTS.map((x) => (
              <button
                key={x.id}
                role="tab"
                aria-selected={sort === x.id}
                onClick={() => setSort(x.id)}
                className={cn(
                  "rounded-full px-3.5 py-1 text-xs font-semibold transition",
                  sort === x.id ? "bg-white text-[#050608]" : "text-muted hover:text-white"
                )}
              >
                {x.label}
              </button>
            ))}
          </div>
        </div>
        {q.isError ? <ErrorBox message="Could not load pools. Is the API running?" onRetry={() => q.refetch()} /> : <PoolsTable pools={q.data?.pools} loading={q.isLoading} />}
      </div>
    </div>
  );
}
