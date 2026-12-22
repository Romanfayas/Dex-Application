"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { PoolsTable } from "@/components/pools/PoolsTable";
import { ErrorBox } from "@/components/ui";
import { useDebounced } from "@/hooks/useDebounced";
import { api } from "@/lib/api";
import { cn } from "@/lib/format";

const SORTS = [{ id: "tvl", label: "TVL" }, { id: "volume", label: "Volume" }, { id: "apr", label: "APR" }] as const;

export default function PoolsPage() {
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<(typeof SORTS)[number]["id"]>("tvl");
  const s = useDebounced(search, 250);
  const q = useQuery({ queryKey: ["pools", sort, s], queryFn: () => api.pools({ sort, search: s, limit: 100 }), placeholderData: (p) => p, retry: 1 });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Pools</h1>
          <p className="mt-1 text-sm text-muted">Provide liquidity and earn 0.3% on every swap.</p>
        </div>
        <Link href="/liquidity" className="btn-primary">+ New position</Link>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <input className="input card-flat !w-full max-w-sm px-4 py-2.5 text-sm" placeholder="Search by token or address" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search pools" data-testid="pool-search" />
        <div className="flex gap-1 rounded-xl border border-line bg-white/4 p-0.5" role="tablist" aria-label="Sort pools">
          {SORTS.map((x) => (
            <button key={x.id} role="tab" aria-selected={sort === x.id} onClick={() => setSort(x.id)}
              className={cn("rounded-lg px-3 py-1.5 text-xs font-medium transition", sort === x.id ? "bg-white/12 text-ink" : "text-muted hover:text-ink")}>{x.label}</button>
          ))}
        </div>
      </div>
      {q.isError ? <ErrorBox message="Could not load pools. Is the API running?" onRetry={() => q.refetch()} /> : <PoolsTable pools={q.data?.pools} loading={q.isLoading} />}
    </div>
  );
}
