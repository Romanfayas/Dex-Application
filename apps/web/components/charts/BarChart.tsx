"use client";

import { AreaSeries, ColorType, HistogramSeries, createChart, type Time } from "lightweight-charts";
import { useEffect, useRef } from "react";
import { fmtUsd } from "@/lib/format";

/** Compact daily series chart (bars for volume, area for TVL). */
export function SeriesChart({ data, kind, height = 220, color = "#2ee59d" }: { data: { day: string; value: number }[]; kind: "bars" | "area"; height?: number; color?: string }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!el.current) return;
    const chart = createChart(el.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: "#8b90b3", fontFamily: "var(--font-geist-sans), system-ui", attributionLogo: false },
      grid: { vertLines: { visible: false }, horzLines: { color: "rgba(255,255,255,0.05)" } },
      rightPriceScale: { borderVisible: false, visible: false },
      leftPriceScale: { borderVisible: false, visible: false },
      timeScale: { borderVisible: false, fixLeftEdge: true, fixRightEdge: true },
      handleScroll: false, handleScale: false,
      localization: { priceFormatter: (p: number) => fmtUsd(p, true) },
      crosshair: { vertLine: { labelVisible: false, color: "rgba(232,201,155,0.35)" }, horzLine: { visible: false, labelVisible: false } },
    });
    const pts = data.map((d) => ({ time: d.day as Time, value: d.value }));
    if (kind === "bars") {
      const s = chart.addSeries(HistogramSeries, { color, priceFormat: { type: "custom", formatter: (p: number) => fmtUsd(p, true) }, priceLineVisible: false });
      s.setData(pts);
    } else {
      const s = chart.addSeries(AreaSeries, { lineColor: color, topColor: `${color}66`, bottomColor: `${color}00`, lineWidth: 2, priceFormat: { type: "custom", formatter: (p: number) => fmtUsd(p, true) }, priceLineVisible: false });
      s.setData(pts);
    }
    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [data, kind, color]);
  return <div ref={el} style={{ height }} data-testid={`series-${kind}`} />;
}
