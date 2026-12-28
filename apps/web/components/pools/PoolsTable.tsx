"use client";

import Link from "next/link";
import { Change, EmptyState, PairIcons, Skeleton } from "@/components/ui";
import { fmtPct, fmtUsd } from "@/lib/format";
import type { ApiPool } from "@/lib/types";

export function PoolName({ pool }: { pool: ApiPool }) {
  return (
    <span className="flex items-center gap-3">
      <PairIcons a={pool.token0} b={pool.token1} size={30} />
      <span>
        <span className="flex items-center gap-1.5 font-semibold text-white">
          {pool.token0.symbol} / {pool.token1.symbol}
          <span className="inline-grid size-3.5 place-items-center rounded-full bg-up/20 text-[9px] text-up" title="Verified pool">✓</span>
        </span>
        <span className="mt-0.5 flex items-center gap-1.5">
          <span className="chip !px-2 !py-0 !text-[10px]">0.30%</span>
          <span className="rounded-full border border-up/25 bg-up/10 px-2 py-0 text-[10px] font-medium text-up">Active</span>
        </span>
      </span>
    </span>
  );
}

export function PoolsTable({ pools, loading, limitRows }: { pools?: ApiPool[]; loading?: boolean; limitRows?: number }) {
  const rows = limitRows ? pools?.slice(0, limitRows) : pools;
  return (
    <div className="card overflow-x-auto">
      <table className="w-full min-w-[640px]" data-testid="pools-table">
        <thead className="border-b border-line">
          <tr><th className="th w-10">#</th><th className="th">Pool</th><th className="th text-right">TVL</th><th className="th text-right">Volume 24h</th><th className="th hidden text-right md:table-cell">Fees 24h</th><th className="th text-right">APR</th><th className="th" /></tr>
        </thead>
        <tbody className="divide-y divide-line">
          {loading && Array.from({ length: 5 }).map((_, i) => (
            <tr key={i}>{Array.from({ length: 7 }).map((__, j) => <td key={j} className="td"><Skeleton className="h-5 w-full" /></td>)}</tr>
          ))}
          {rows?.map((p, i) => (
            <tr key={p.address} className="transition hover:bg-white/3" data-testid="pool-row">
              <td className="td text-faint">{i + 1}</td>
              <td className="td"><Link href={`/pools/${p.address}`} className="hover:opacity-80"><PoolName pool={p} /></Link></td>
              <td className="td tabular text-right font-medium">{fmtUsd(p.tvlUsd, true)}</td>
              <td className="td tabular text-right">{fmtUsd(p.volume24hUsd, true)}</td>
              <td className="td tabular hidden text-right text-muted md:table-cell">{fmtUsd(p.fees24hUsd)}</td>
              <td className="td tabular text-right text-up">{fmtPct(p.apr, 1).replace("+", "")}</td>
              <td className="td text-right">
                <Link href={`/liquidity?a=${p.token0.symbol}&b=${p.token1.symbol}`} className="btn-secondary !px-3 !py-1.5 text-xs">Add</Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!loading && rows?.length === 0 && <EmptyState title="No pools found" hint="Try a different search." />}
    </div>
  );
}

export { Change };
