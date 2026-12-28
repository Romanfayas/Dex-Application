"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { PriceChart } from "@/components/charts/PriceChart";
import { Change, EmptyState, ErrorBox, PairIcons, Skeleton, StatCard, TokenIcon } from "@/components/ui";
import { ApiError, api } from "@/lib/api";
import { txUrl } from "@/lib/config";
import { cn, formatAmount, fmtPrice, fmtUsd, shortAddr, timeAgo } from "@/lib/format";
import type { ApiToken } from "@/lib/types";

const raw = (v: string, t: ApiToken) => formatAmount(BigInt(v.split(".")[0] || "0"), t.decimals);

// A pool made a moment ago is unknown to the API until the indexer has read its block (about 10-40 s on a public testnet):
// keep asking for a while instead of showing an error.
const retryWhileIndexing = (n: number, e: unknown) => (e instanceof ApiError && e.status === 404 ? n < 40 : n < 1);

export default function PoolPage() {
  const { address } = useParams<{ address: string }>();
  const [invert, setInvert] = useState(false);
  const pool = useQuery({ queryKey: ["pool", address], queryFn: () => api.pool(address), retry: retryWhileIndexing, retryDelay: 3000 });
  const txs = useQuery({ queryKey: ["poolTxs", address], queryFn: () => api.poolTxs(address, 25), refetchInterval: 20_000 });
  const p = pool.data;

  if (!p && pool.failureCount > 0 && !pool.isError) return <div className="mx-auto max-w-xl"><div className="card p-6 text-center text-sm text-muted" data-testid="pool-indexing">Your pool is confirmed on-chain. Waiting for the indexer to pick it up, this page will open by itself…</div></div>;
  if (pool.isError) return <div className="mx-auto max-w-xl"><ErrorBox message="Pool not found or API unreachable." onRetry={() => pool.refetch()} /></div>;

  const base = invert ? p?.token1 : p?.token0, quote = invert ? p?.token0 : p?.token1;
  return (
    <div className="space-y-6">
      <nav className="text-sm text-muted" aria-label="Breadcrumb"><Link href="/pools" className="hover:text-ink">Pools</Link> <span className="text-faint">/</span> {p ? `${p.token0.symbol} / ${p.token1.symbol}` : "…"}</nav>

      <div className="flex flex-wrap items-center justify-between gap-4">
        {p ? (
          <div className="flex items-center gap-4">
            <PairIcons a={p.token0} b={p.token1} size={44} />
            <div>
              <h1 className="text-2xl font-bold tracking-tight sm:text-3xl" data-testid="pool-title">{p.token0.symbol} / {p.token1.symbol} <span className="chip align-middle">0.30%</span></h1>
              <p className="tabular mt-1 text-sm text-muted">1 {p.token0.symbol} = {fmtPrice(p.price0)} {p.token1.symbol} · <Change value={p.priceChange24h} /></p>
            </div>
          </div>
        ) : <Skeleton className="h-14 w-72" />}
        <div className="flex gap-2">
          <Link href={p ? `/swap?in=${p.token0.address}&out=${p.token1.address}` : "/swap"} className="btn-secondary" data-testid="pool-swap">Swap</Link>
          {p && <Link href={`/liquidity?a=${p.token0.symbol}&b=${p.token1.symbol}`} className="btn-primary">Add liquidity</Link>}
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="TVL" value={fmtUsd(p?.tvlUsd)} loading={!p} />
        <StatCard label="Volume 24h" value={fmtUsd(p?.volume24hUsd)} loading={!p} sub={p && `7d: ${fmtUsd(p.volume7dUsd, true)}`} />
        <StatCard label="Fees 24h" value={fmtUsd(p?.fees24hUsd)} loading={!p} />
        <StatCard label="APR" value={p ? `${p.apr.toFixed(1)}%` : "-"} loading={!p} sub="Based on 24h fees" />
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="space-y-3">
          {p && (
            <div className="flex justify-end">
              <button className="btn-secondary !py-1.5 text-xs" onClick={() => setInvert((i) => !i)} data-testid="invert-btn">⇄ Show {invert ? p.token0.symbol : p.token1.symbol} price</button>
            </div>
          )}
          <PriceChart pool={address} invert={invert} base={base?.symbol ?? ""} quote={quote?.symbol ?? ""} title={p ? `${base?.symbol} price in ${quote?.symbol}` : ""} height={340} />
        </div>
        <div className="card space-y-4 p-5">
          <h2 className="font-semibold">Pool composition</h2>
          {p ? [[p.token0, p.reserve0], [p.token1, p.reserve1]].map(([t, r]) => (
            <div key={(t as ApiToken).address} className="flex items-center justify-between">
              <span className="flex items-center gap-2.5"><TokenIcon token={t as ApiToken} size={28} /><span className="font-medium">{(t as ApiToken).symbol}</span></span>
              <span className="tabular text-sm">{raw(r as string, t as ApiToken)}</span>
            </div>
          )) : <Skeleton className="h-20" />}
          {p && <div className="border-t border-line pt-4 text-xs text-muted"><p>Pool contract</p><p className="mt-1 break-all font-mono text-faint">{p.address}</p></div>}
        </div>
      </div>

      <section className="card overflow-x-auto">
        <h2 className="border-b border-line px-5 py-4 font-semibold">Recent transactions</h2>
        <table className="w-full min-w-[640px]" data-testid="pool-txs">
          <thead><tr><th className="th">Type</th><th className="th text-right">USD</th><th className="th text-right">{p?.token0.symbol ?? ""}</th><th className="th text-right">{p?.token1.symbol ?? ""}</th><th className="th">Account</th><th className="th text-right">Time</th></tr></thead>
          <tbody className="divide-y divide-line">
            {txs.data?.map((t, i) => (
              <tr key={t.txHash + i} className="hover:bg-white/3">
                <td className="td">
                  <span className={cn("rounded-md px-2 py-0.5 text-xs font-semibold", t.type === "swap" ? "bg-brand/15 text-brand" : t.type === "add" ? "bg-up/15 text-up" : "bg-down/15 text-down")}>
                    {t.type === "swap" ? `Swap ${t.direction === "0to1" ? `${p?.token0.symbol} → ${p?.token1.symbol}` : `${p?.token1.symbol} → ${p?.token0.symbol}`}` : t.type === "add" ? "Add" : "Remove"}
                  </span>
                </td>
                <td className="td tabular text-right">{fmtUsd(t.usd)}</td>
                <td className="td tabular text-right text-muted">{p && raw(t.amount0, p.token0)}</td>
                <td className="td tabular text-right text-muted">{p && raw(t.amount1, p.token1)}</td>
                <td className="td font-mono text-xs text-muted">{shortAddr(t.account)}</td>
                <td className="td text-right text-xs text-muted">{txUrl(t.txHash) ? <a className="hover:text-brand-2" href={txUrl(t.txHash)!} target="_blank" rel="noreferrer">{timeAgo(t.time)} ↗</a> : timeAgo(t.time)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {txs.isLoading && <div className="space-y-2 p-5"><Skeleton className="h-6" /><Skeleton className="h-6" /></div>}
        {txs.data?.length === 0 && <EmptyState title="No transactions yet" />}
      </section>
    </div>
  );
}
