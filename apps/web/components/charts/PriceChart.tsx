"use client";

import { useQuery } from "@tanstack/react-query";
import {
  AreaSeries, CandlestickSeries, ColorType, CrosshairMode, HistogramSeries, createChart,
  type IChartApi, type ISeriesApi, type UTCTimestamp,
} from "lightweight-charts";
import { useEffect, useMemo, useRef, useState } from "react";
import { Change, Skeleton } from "@/components/ui";
import { api } from "@/lib/api";
import { cn, fmtPrice } from "@/lib/format";
import type { Candle } from "@/lib/types";

const UP = "#2ee59d", DOWN = "#ff5c7a";
const INTERVALS = [
  { id: "15m", label: "15m", limit: 300 },
  { id: "1h", label: "1H", limit: 400 },
  { id: "1d", label: "1D", limit: 120 },
] as const;

/** Keep real trading activity filling 100% of the chart box (removes future devnet time-warp gaps, dead flat tails, and bogus ~0 wicks). */
function prepareCandles(raw?: Candle[]): Candle[] | undefined {
  if (!raw || raw.length === 0) return raw;

  // 1. Exclude synthetic future time-warp candles (e.g. Hardhat evm_increaseTime into 2027) unless all bars are future
  const nowSec = Math.floor(Date.now() / 1000) + 3600;
  const nonFuture = raw.filter((c) => c.time <= nowSec);
  let list = nonFuture.length >= 2 ? nonFuture : raw;

  // 2. Remove trailing dead zero-volume flat carry-forward bars
  let end = list.length - 1;
  while (end > 1 && list[end].volumeUsd === 0 && list[end].open === list[end].close && list[end].high === list[end].low) {
    end -= 1;
  }
  list = list.slice(0, end + 1);

  // 3. Remove leading dead zero-volume flat bars
  let start = 0;
  while (start < list.length - 2 && list[start].volumeUsd === 0 && list[start].open === list[start].close && list[start].high === list[start].low) {
    start += 1;
  }
  list = list.slice(start);

  // 4. If a lone time-warp candle created a giant flat bridge (> 12 consecutive empty bars), keep the main active series
  const activeCount = list.filter((c) => c.volumeUsd > 0).length;
  if (activeCount >= 2 && list.length > activeCount * 2) {
    let flatRun = 0;
    let cutIdx = -1;
    for (let i = list.length - 1; i >= 0; i--) {
      const flat = list[i].volumeUsd === 0 && list[i].open === list[i].close && list[i].high === list[i].low;
      if (flat) flatRun += 1;
      else {
        if (flatRun >= 12 && i > list.length * 0.2) {
          // only drop what follows the gap if it is a stray time-warp candle or two - never real recent trading
          const after = list.slice(i + flatRun + 1).filter((c) => c.volumeUsd > 0).length;
          if (after <= 2) cutIdx = i;
          break;
        }
        flatRun = 0;
      }
    }
    if (cutIdx > 1) list = list.slice(0, cutIdx + 1);
  }

  // 5. Sanitize dust / divide-by-zero wicks (like 5.55e-17) so candles don't squash the Y-axis
  return list.map((c) => {
    const ref = c.close > 0 ? c.close : c.open;
    const low = c.low <= 0 || (ref > 0 && c.low < ref * 0.01) ? Math.min(c.open, c.close) : c.low;
    const high = ref > 0 && c.high > ref * 20 ? Math.max(c.open, c.close) : c.high;
    return low === c.low && high === c.high ? c : { ...c, low, high };
  });
}

/** One hop of a routed price: the pool, and whether its price must be inverted to read "token in -> token out". */
export type ChartLeg = { pool: string; invert: boolean };

/** Chain several pools' candles into one series (price A->C = price A->B x price B->C). Gaps are carried forward. */
function chainCandles(series: Candle[][]): Candle[] {
  if (series.some((s) => s.length === 0)) return [];
  const start = Math.max(...series.map((s) => s[0].time));
  const times = [...new Set(series.flat().map((c) => c.time))].filter((t) => t >= start).sort((a, b) => a - b);
  const idx = series.map(() => 0);
  const prev = series.map((s) => s.filter((c) => c.time <= start).pop() ?? s[0]);
  return times.map((t) => {
    let o = 1, c = 1, vol = 0;
    series.forEach((s, i) => {
      while (idx[i] < s.length && s[idx[i]].time <= t) { prev[i] = s[idx[i]]; idx[i] += 1; }
      const cur = prev[i];
      const live = cur.time === t;
      o *= live ? cur.open : cur.close;
      c *= cur.close;
      if (live) vol = Math.max(vol, cur.volumeUsd);
    });
    return { time: t, open: o, close: c, high: Math.max(o, c), low: Math.min(o, c), volumeUsd: vol };
  });
}

export function PriceChart({
  pool, invert = false, legs, via, base, quote, height = 340, title,
}: { pool?: string; invert?: boolean; legs?: ChartLeg[]; via?: string[]; base: string; quote: string; height?: number; title?: string }) {
  const [interval, setIntervalId] = useState<(typeof INTERVALS)[number]["id"]>("1h");
  const [kind, setKind] = useState<"area" | "candles">("area");
  const el = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const priceSeries = useRef<ISeriesApi<"Area"> | ISeriesApi<"Candlestick"> | null>(null);
  const volSeries = useRef<ISeriesApi<"Histogram"> | null>(null);
  const [hover, setHover] = useState<Candle | null>(null);

  const limit = INTERVALS.find((i) => i.id === interval)!.limit;
  // a direct pool is one leg; a pair without a pool is priced through the pools its swap is routed through
  const legList = useMemo<ChartLeg[]>(() => legs ?? (pool ? [{ pool, invert }] : []), [legs, pool, invert]);
  const hasRoute = legList.length > 0;
  const q = useQuery({
    queryKey: ["candles", legList.map((l) => `${l.pool}:${l.invert}`).join("|"), interval, limit],
    queryFn: async () => {
      const all = await Promise.all(legList.map((l) => api.candles(l.pool, interval, l.invert, limit)));
      return all.length === 1 ? all[0] : chainCandles(all);
    },
    enabled: hasRoute,
    refetchInterval: 30_000,
  });
  const candles = useMemo(() => prepareCandles(q.data), [q.data]);
  const last = candles?.[candles.length - 1];
  const first = candles?.[0];
  const change = useMemo(() => (first && last && first.open > 0 ? ((last.close - first.open) / first.open) * 100 : undefined), [first, last]);
  const isUp = (change ?? 0) >= 0;
  const lineColor = isUp ? UP : DOWN;
  const topColor = isUp ? "rgba(46,229,157,0.20)" : "rgba(255,92,122,0.20)";
  const bottomColor = isUp ? "rgba(46,229,157,0.0)" : "rgba(255,92,122,0.0)";

  // create the chart once
  useEffect(() => {
    if (!el.current) return;
    const chart = createChart(el.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: "#8a9099", fontFamily: "var(--font-geist-sans), system-ui", attributionLogo: false },
      grid: { vertLines: { color: "rgba(255,255,255,0.025)" }, horzLines: { color: "rgba(255,255,255,0.045)" } },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.08, bottom: 0.22 } },
      timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false, rightOffset: 1, fixLeftEdge: true, fixRightEdge: true },
      crosshair: {
        mode: CrosshairMode.Magnet,
        vertLine: { color: "rgba(255,255,255,0.22)", labelBackgroundColor: "#1a1d22" },
        horzLine: { color: "rgba(255,255,255,0.22)", labelBackgroundColor: "#1a1d22" },
      },
      handleScale: { mouseWheel: true, pinch: true },
    });
    chartRef.current = chart;
    return () => { chart.remove(); chartRef.current = null; priceSeries.current = null; volSeries.current = null; };
  }, []);

  // (re)build series when the chart type or trend direction changes
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    if (priceSeries.current) chart.removeSeries(priceSeries.current);
    if (volSeries.current) chart.removeSeries(volSeries.current);
    const precision = { type: "custom" as const, formatter: (p: number) => fmtPrice(p) };
    priceSeries.current =
      kind === "area"
        ? chart.addSeries(AreaSeries, {
            lineColor,
            topColor,
            bottomColor,
            lineWidth: 2,
            priceFormat: precision,
            priceLineColor: isUp ? "rgba(46,229,157,0.45)" : "rgba(255,92,122,0.45)",
          })
        : chart.addSeries(CandlestickSeries, { upColor: UP, downColor: DOWN, borderVisible: false, wickUpColor: UP, wickDownColor: DOWN, priceFormat: precision });
    volSeries.current = chart.addSeries(HistogramSeries, { priceScaleId: "vol", priceFormat: { type: "volume" }, lastValueVisible: false, priceLineVisible: false });
    chart.priceScale("vol").applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
    chart.subscribeCrosshairMove((p) => {
      const t = p.time as number | undefined;
      if (!t) return setHover(null);
      const c = candlesRef.current?.find((x) => x.time === t);
      setHover(c ?? null);
    });
    applyData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, isUp]);

  const candlesRef = useRef<Candle[] | undefined>(undefined);
  candlesRef.current = candles;

  const applyData = () => {
    const chart = chartRef.current, ps = priceSeries.current, vs = volSeries.current;
    const data = candlesRef.current;
    if (!chart || !ps || !vs || !data) return;
    if (kind === "area") (ps as ISeriesApi<"Area">).setData(data.map((c) => ({ time: c.time as UTCTimestamp, value: c.close })));
    else (ps as ISeriesApi<"Candlestick">).setData(data.map((c) => ({ time: c.time as UTCTimestamp, open: c.open, high: c.high, low: c.low, close: c.close })));
    vs.setData(data.map((c) => ({ time: c.time as UTCTimestamp, value: c.volumeUsd, color: c.close >= c.open ? "rgba(46,229,157,0.28)" : "rgba(255,92,122,0.28)" })));
    chart.timeScale().fitContent();
    requestAnimationFrame(() => {
      if (chartRef.current && candlesRef.current?.length) {
        chartRef.current.timeScale().setVisibleLogicalRange({
          from: 0,
          to: Math.max(1, candlesRef.current.length - 1),
        });
      }
    });
  };
  useEffect(applyData, [candles, kind]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = hover ?? last;

  return (
    <div className="card p-4 sm:p-5" data-testid="price-chart">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm text-muted">{title ?? `${base} / ${quote}`}{via && via.length > 2 && <span className="text-faint" data-testid="chart-via"> · routed via {via.slice(1, -1).join(" → ")}</span>}</p>
          {q.isLoading || !shown ? <Skeleton className="mt-1 h-8 w-40" /> : (
            <div className="mt-0.5 flex items-baseline gap-2.5">
              <span className="tabular text-2xl font-semibold text-white" data-testid="chart-price">{fmtPrice(shown.close)}</span>
              <span className="text-xs text-muted">{quote}</span>
              {!hover && <Change value={change} className="text-sm" />}
            </div>
          )}
          {hover && <p className="tabular mt-1 text-xs text-faint">O {fmtPrice(hover.open)} · H {fmtPrice(hover.high)} · L {fmtPrice(hover.low)} · C {fmtPrice(hover.close)}</p>}
        </div>
        <div className="flex items-center gap-2">
          <div className="flex rounded-full border border-line bg-white/[0.03] p-0.5" role="tablist" aria-label="Chart type">
            {(["area", "candles"] as const).map((k) => (
              <button
                key={k}
                role="tab"
                aria-selected={kind === k}
                onClick={() => setKind(k)}
                className={cn(
                  "rounded-full px-3 py-1 text-xs font-semibold capitalize transition focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30",
                  kind === k ? "bg-white text-[#050608]" : "text-muted hover:text-white"
                )}
              >
                {k}
              </button>
            ))}
          </div>
          <div className="flex rounded-full border border-line bg-white/[0.03] p-0.5" role="tablist" aria-label="Interval">
            {INTERVALS.map((i) => (
              <button
                key={i.id}
                role="tab"
                aria-selected={interval === i.id}
                onClick={() => setIntervalId(i.id)}
                data-testid={`interval-${i.id}`}
                className={cn(
                  "rounded-full px-3 py-1 text-xs font-semibold transition focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30",
                  interval === i.id ? "bg-white text-[#050608]" : "text-muted hover:text-white"
                )}
              >
                {i.label}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="relative" style={{ height }}>
        <div ref={el} className="absolute inset-0" />
        {!hasRoute && <Overlay>No pool path between these tokens yet - add liquidity to create one.</Overlay>}
        {hasRoute && q.isError && <Overlay>Chart data unavailable right now.</Overlay>}
        {hasRoute && !q.isLoading && !q.isError && candles?.length === 0 && <Overlay>No trading history yet.</Overlay>}
      </div>
    </div>
  );
}

function Overlay({ children }: { children: React.ReactNode }) {
  return <div className="absolute inset-0 z-10 grid place-items-center rounded-2xl bg-card/70 px-6 text-center text-sm text-muted backdrop-blur-[2px]">{children}</div>;
}
