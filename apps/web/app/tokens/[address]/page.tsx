"use client";

import { useQuery } from "@tanstack/react-query";
import { AreaSeries, ColorType, createChart, type UTCTimestamp } from "lightweight-charts";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useRef } from "react";
import { RiskPanel } from "@/components/tokens/Risk";
import { PoolsTable } from "@/components/pools/PoolsTable";
import { Change, ErrorBox, Skeleton, StatCard, TokenIcon } from "@/components/ui";
import { ApiError, api } from "@/lib/api";
import { fmtPrice, fmtUsd } from "@/lib/format";

function TokenPriceChart({ points }: { points: { time: number; price: number }[] }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!el.current) return;
    const chart = createChart(el.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: "#8b90b3", attributionLogo: false },
      grid: { vertLines: { visible: false }, horzLines: { color: "rgba(255,255,255,0.05)" } },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false, timeVisible: true },
    });
    const s = chart.addSeries(AreaSeries, { lineColor: "#2ee59d", topColor: "rgba(46,229,157,0.28)", bottomColor: "rgba(46,229,157,0)", lineWidth: 2, priceFormat: { type: "custom", formatter: (p: number) => `$${fmtPrice(p)}` } });
    s.setData(points.map((p) => ({ time: p.time as UTCTimestamp, value: p.price })));
    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [points]);
  return <div ref={el} className="h-[300px]" data-testid="token-chart" />;
}

export default function TokenPage() {
  const { address } = useParams<{ address: string }>();
  const q = useQuery({ queryKey: ["token", address], queryFn: () => api.token(address), retry: (n, e) => (e instanceof ApiError && e.status === 404 ? n < 40 : n < 1), retryDelay: 3000 });
  const prices = useQuery({ queryKey: ["tokenPrices", address], queryFn: () => api.tokenPrices(address, 14) });
  const t = q.data?.token;

  if (!t && q.failureCount > 0 && !q.isError) return <div className="mx-auto max-w-xl"><div className="card p-6 text-center text-sm text-muted" data-testid="token-indexing">This token is confirmed on-chain. Waiting for the indexer to pick it up, this page will open by itself…</div></div>;
  if (q.isError) return <div className="mx-auto max-w-xl"><ErrorBox message="Token not found or API unreachable." onRetry={() => q.refetch()} /></div>;
  return (
    <div className="space-y-6">
      <nav className="text-sm text-muted" aria-label="Breadcrumb"><Link href="/explore" className="hover:text-ink">Explore</Link> <span className="text-faint">/</span> {t?.symbol ?? "…"}</nav>
      <div className="flex flex-wrap items-center justify-between gap-4">
        {t ? (
          <div className="flex items-center gap-4">
            <TokenIcon token={t} size={48} />
            <div>
              <h1 className="text-3xl font-bold tracking-tight">{t.name} <span className="text-lg text-muted">{t.symbol}</span></h1>
              <p className="tabular mt-1 flex items-baseline gap-3"><span className="text-2xl font-semibold" data-testid="token-price">{fmtUsd(t.priceUsd)}</span><Change value={t.priceChange24h} /></p>
              {t.marketPriceUsd ? (
                <p className="tabular mt-1 text-xs text-muted" data-testid="token-market">
                  Live market price {fmtUsd(t.marketPriceUsd)} · pool is {Math.abs(((t.priceUsd - t.marketPriceUsd) / t.marketPriceUsd) * 100).toFixed(2)}% {t.priceUsd >= t.marketPriceUsd ? "above" : "below"} market
                </p>
              ) : null}
            </div>
          </div>
        ) : <Skeleton className="h-16 w-80" />}
        <div className="flex gap-2"><Link href={`/swap?out=${address}`} className="btn-primary" data-testid="token-swap">Swap {t?.symbol}</Link></div>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="TVL" value={fmtUsd(t?.tvlUsd, true)} loading={!t} />
        <StatCard label="Volume 24h" value={fmtUsd(t?.volume24hUsd, true)} loading={!t} />
        <StatCard label="Pools" value={q.data?.pools.length ?? "-"} loading={!t} />
      </div>
      <div className="card p-5">
        <h2 className="mb-3 font-semibold">Token safety</h2>
        {t ? <RiskPanel risk={t.risk} /> : <Skeleton className="h-10" />}
      </div>
      <div className="card p-5">
        <h2 className="mb-3 font-semibold">Price (14 days)</h2>
        {prices.data && prices.data.length > 1 ? <TokenPriceChart points={prices.data} /> : prices.isLoading ? <Skeleton className="h-[300px]" /> : <p className="py-16 text-center text-sm text-muted">{t?.isStable ? "Stablecoin pegged at $1.00" : "No price history yet."}</p>}
      </div>
      <section><h2 className="mb-3 text-lg font-semibold">Pools</h2><PoolsTable pools={q.data?.pools} loading={q.isLoading} /></section>
    </div>
  );
}
