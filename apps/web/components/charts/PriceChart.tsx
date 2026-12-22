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

const UP = "#2ee59d", DOWN = "#ff5c7a", BRAND = "#7c5cff";
const INTERVALS = [
  { id: "15m", label: "15m", limit: 300 },
  { id: "1h", label: "1H", limit: 400 },
  { id: "1d", label: "1D", limit: 120 },
] as const;

export function PriceChart({
  pool, invert = false, base, quote, height = 340, title,
}: { pool?: string; invert?: boolean; base: string; quote: string; height?: number; title?: string }) {
  const [interval, setIntervalId] = useState<(typeof INTERVALS)[number]["id"]>("1h");
  const [kind, setKind] = useState<"area" | "candles">("area");
  const el = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const priceSeries = useRef<ISeriesApi<"Area"> | ISeriesApi<"Candlestick"> | null>(null);
  const volSeries = useRef<ISeriesApi<"Histogram"> | null>(null);
  const [hover, setHover] = useState<Candle | null>(null);

  const limit = INTERVALS.find((i) => i.id === interval)!.limit;
  const q = useQuery({
    queryKey: ["candles", pool, interval, invert, limit],
    queryFn: () => api.candles(pool!, interval, invert, limit),
    enabled: !!pool,
    refetchInterval: 30_000,
  });
  const candles = q.data;
  const last = candles?.[candles.length - 1];
  const first = candles?.[0];

  // create the chart once
  useEffect(() => {
    if (!el.current) return;
    const chart = createChart(el.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: "#8b90b3", fontFamily: "var(--font-geist-sans), system-ui", attributionLogo: false },
      grid: { vertLines: { color: "rgba(255,255,255,0.03)" }, horzLines: { color: "rgba(255,255,255,0.05)" } },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.08, bottom: 0.22 } },
      timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false, rightOffset: 2 },
      crosshair: { mode: CrosshairMode.Magnet, vertLine: { color: "rgba(124,92,255,0.5)", labelBackgroundColor: BRAND }, horzLine: { color: "rgba(124,92,255,0.5)", labelBackgroundColor: BRAND } },
      handleScale: { mouseWheel: true, pinch: true },
    });
    chartRef.current = chart;
    return () => { chart.remove(); chartRef.current = null; priceSeries.current = null; volSeries.current = null; };
  }, []);

  // (re)build series when the chart type changes
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    if (priceSeries.current) chart.removeSeries(priceSeries.current);
    if (volSeries.current) chart.removeSeries(volSeries.current);
    const precision = { type: "custom" as const, formatter: (p: number) => fmtPrice(p) };
    priceSeries.current =
      kind === "area"
        ? chart.addSeries(AreaSeries, { lineColor: BRAND, topColor: "rgba(124,92,255,0.38)", bottomColor: "rgba(124,92,255,0)", lineWidth: 2, priceFormat: precision })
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
  }, [kind]);

  const candlesRef = useRef<Candle[] | undefined>(undefined);
  candlesRef.current = candles;

  const applyData = () => {
    const chart = chartRef.current, ps = priceSeries.current, vs = volSeries.current;
    const data = candlesRef.current;
    if (!chart || !ps || !vs || !data) return;
    if (kind === "area") (ps as ISeriesApi<"Area">).setData(data.map((c) => ({ time: c.time as UTCTimestamp, value: c.close })));
    else (ps as ISeriesApi<"Candlestick">).setData(data.map((c) => ({ time: c.time as UTCTimestamp, open: c.open, high: c.high, low: c.low, close: c.close })));
    vs.setData(data.map((c) => ({ time: c.time as UTCTimestamp, value: c.volumeUsd, color: c.close >= c.open ? "rgba(46,229,157,0.35)" : "rgba(255,92,122,0.35)" })));
    chart.timeScale().fitContent();
  };
  useEffect(applyData, [candles, kind]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = hover ?? last;
  const change = useMemo(() => (first && last && first.open > 0 ? ((last.close - first.open) / first.open) * 100 : undefined), [first, last]);

  return (
    <div className="card p-4 sm:p-5" data-testid="price-chart">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm text-muted">{title ?? `${base} / ${quote}`}</p>
          {q.isLoading || !shown ? <Skeleton className="mt-1 h-8 w-40" /> : (
            <div className="mt-0.5 flex items-baseline gap-2.5">
              <span className="tabular text-2xl font-semibold" data-testid="chart-price">{fmtPrice(shown.close)}</span>
              <span className="text-xs text-muted">{quote}</span>
              {!hover && <Change value={change} className="text-sm" />}
            </div>
          )}
          {hover && <p className="tabular mt-1 text-xs text-faint">O {fmtPrice(hover.open)} · H {fmtPrice(hover.high)} · L {fmtPrice(hover.low)} · C {fmtPrice(hover.close)}</p>}
        </div>
        <div className="flex items-center gap-2">
          <div className="flex rounded-xl border border-line bg-white/4 p-0.5" role="tablist" aria-label="Chart type">
            {(["area", "candles"] as const).map((k) => (
              <button key={k} role="tab" aria-selected={kind === k} onClick={() => setKind(k)}
                className={cn("rounded-lg px-2.5 py-1 text-xs font-medium capitalize transition", kind === k ? "bg-white/12 text-ink" : "text-muted hover:text-ink")}>{k}</button>
            ))}
          </div>
          <div className="flex rounded-xl border border-line bg-white/4 p-0.5" role="tablist" aria-label="Interval">
            {INTERVALS.map((i) => (
              <button key={i.id} role="tab" aria-selected={interval === i.id} onClick={() => setIntervalId(i.id)} data-testid={`interval-${i.id}`}
                className={cn("rounded-lg px-2.5 py-1 text-xs font-medium transition", interval === i.id ? "bg-white/12 text-ink" : "text-muted hover:text-ink")}>{i.label}</button>
            ))}
          </div>
        </div>
      </div>
      <div className="relative" style={{ height }}>
        <div ref={el} className="absolute inset-0" />
        {!pool && <Overlay>No direct pool for this pair yet. Swaps are routed through other pools.</Overlay>}
        {pool && q.isError && <Overlay>Chart data unavailable right now.</Overlay>}
        {pool && !q.isLoading && !q.isError && candles?.length === 0 && <Overlay>No trading history yet.</Overlay>}
      </div>
    </div>
  );
}

function Overlay({ children }: { children: React.ReactNode }) {
  return <div className="absolute inset-0 z-10 grid place-items-center rounded-2xl bg-card/70 px-6 text-center text-sm text-muted backdrop-blur-[2px]">{children}</div>;
}
