"use client";

import { useId, useState } from "react";
import { fmtUsd } from "@/lib/format";

/** Compact neon SVG sparkline for stat cards. */
export function Sparkline({
  data,
  color = "#2ee59d",
  height = 36,
  className = "",
}: {
  data: number[];
  color?: string;
  height?: number;
  className?: string;
}) {
  const id = useId();
  const safe = data.length >= 2 ? data : [1, 1.05, 1.02, 1.12, 1.18, 1.25];
  const min = Math.min(...safe);
  const max = Math.max(...safe);
  const span = max - min || 1;
  const w = 120;
  const pad = 3;
  const pts = safe.map((v, i) => {
    const x = (i / (safe.length - 1)) * w;
    const y = height - pad - ((v - min) / span) * (height - pad * 2);
    return { x, y };
  });
  const linePath = pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const areaPath = `${linePath} L${w},${height} L0,${height} Z`;

  return (
    <svg viewBox={`0 0 ${w} ${height}`} preserveAspectRatio="none" className={`w-full overflow-visible ${className}`} style={{ height }} aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.35" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={areaPath} fill={`url(#${id})`} />
      <path d={linePath} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export interface ChartPoint {
  label: string;
  profit: number;
  cumulative: number;
  volume: number;
  totalFees: number;
  txCount: number;
}

/** Responsive area + bar chart with interactive hover tooltip. */
export function ProfitAreaChart({
  data,
  mode,
  accent = "#2ee59d",
}: {
  data: ChartPoint[];
  mode: "daily" | "cumulative";
  accent?: string;
}) {
  const id = useId();
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  if (data.length === 0) {
    return <div className="grid h-60 place-items-center text-sm text-muted">No trading activity yet.</div>;
  }

  const values = data.map((d) => (mode === "cumulative" ? d.cumulative : d.profit));
  const maxVal = Math.max(...values, 1);
  const w = 680;
  const h = 230;
  const padL = 54;
  const padR = 14;
  const padT = 16;
  const padB = 30;
  const innerW = w - padL - padR;
  const innerH = h - padT - padB;

  const pts = data.map((d, i) => {
    const v = mode === "cumulative" ? d.cumulative : d.profit;
    const x = data.length === 1 ? padL + innerW / 2 : padL + (i / (data.length - 1)) * innerW;
    const y = padT + innerH - (v / maxVal) * innerH;
    return { x, y, v, d };
  });

  const linePath = pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const areaPath =
    pts.length === 1
      ? `M${padL},${pts[0].y} L${w - padR},${pts[0].y} L${w - padR},${padT + innerH} L${padL},${padT + innerH} Z`
      : `${linePath} L${pts[pts.length - 1].x.toFixed(1)},${padT + innerH} L${pts[0].x.toFixed(1)},${padT + innerH} Z`;

  const gridLevels = [0, 0.25, 0.5, 0.75, 1];
  const labelStep = Math.max(1, Math.ceil(data.length / 6));
  const active = hoverIdx !== null ? pts[hoverIdx] : null;
  const barW = Math.max(6, Math.min(26, (innerW / Math.max(data.length, 1)) * 0.58));

  return (
    <div className="relative w-full select-none">
      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="h-auto w-full"
        onMouseLeave={() => setHoverIdx(null)}
        role="img"
        aria-label={mode === "cumulative" ? "Cumulative platform profit chart" : "Daily platform profit chart"}
      >
        <defs>
          <linearGradient id={`${id}-fill`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={accent} stopOpacity="0.32" />
            <stop offset="100%" stopColor={accent} stopOpacity="0.02" />
          </linearGradient>
          <linearGradient id={`${id}-bar`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#7c5cff" stopOpacity="0.95" />
            <stop offset="100%" stopColor="#22d3ee" stopOpacity="0.45" />
          </linearGradient>
        </defs>

        {gridLevels.map((lvl) => {
          const y = padT + innerH - lvl * innerH;
          return (
            <g key={lvl}>
              <line x1={padL} y1={y} x2={w - padR} y2={y} stroke="rgba(255,255,255,0.06)" strokeDasharray={lvl === 0 ? undefined : "4 4"} />
              <text x={padL - 8} y={y + 4} textAnchor="end" fontSize="10" fill="#8b90b3">
                {fmtUsd(maxVal * lvl, true)}
              </text>
            </g>
          );
        })}

        {mode === "daily" ? (
          pts.map((p, i) => {
            const bh = Math.max(2, padT + innerH - p.y);
            const isActive = hoverIdx === i;
            return (
              <rect
                key={p.d.label}
                x={p.x - barW / 2}
                y={p.y}
                width={barW}
                height={bh}
                rx="4"
                fill={`url(#${id}-bar)`}
                opacity={hoverIdx === null || isActive ? 1 : 0.45}
              />
            );
          })
        ) : (
          <>
            <path d={areaPath} fill={`url(#${id}-fill)`} />
            <path d={linePath} fill="none" stroke={accent} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
          </>
        )}

        {pts.map((p, i) => {
          const showLabel = i === 0 || i === pts.length - 1 || i % labelStep === 0;
          return (
            <g key={`lbl-${i}`}>
              {showLabel && (
                <text x={p.x} y={h - 8} textAnchor="middle" fontSize="10" fill="#8b90b3">
                  {p.d.label}
                </text>
              )}
              <rect
                x={p.x - innerW / Math.max(pts.length, 1) / 2}
                y={padT}
                width={innerW / Math.max(pts.length, 1)}
                height={innerH}
                fill="transparent"
                onMouseEnter={() => setHoverIdx(i)}
                onClick={() => setHoverIdx(i)}
              />
            </g>
          );
        })}

        {active && (
          <g pointerEvents="none">
            <line x1={active.x} y1={padT} x2={active.x} y2={padT + innerH} stroke="rgba(255,255,255,0.22)" strokeDasharray="3 3" />
            <circle cx={active.x} cy={active.y} r="5.5" fill={mode === "daily" ? "#22d3ee" : accent} stroke="#0d0f1f" strokeWidth="2.5" />
          </g>
        )}
      </svg>

      {active && (
        <div
          className="pointer-events-none absolute top-2 z-10 w-44 rounded-xl border border-line-2 bg-surface/95 p-2.5 text-xs shadow-2xl backdrop-blur-md"
          style={{
            left: active.x > w * 0.62 ? undefined : `${Math.min(72, (active.x / w) * 100 + 2)}%`,
            right: active.x > w * 0.62 ? `${Math.max(2, ((w - active.x) / w) * 100 + 2)}%` : undefined,
          }}
        >
          <p className="font-semibold text-ink">{active.d.label}</p>
          <div className="mt-1.5 space-y-1">
            <div className="flex justify-between gap-2"><span className="text-muted">Owner profit</span><span className="tabular font-semibold text-up">{fmtUsd(active.d.profit, true)}</span></div>
            <div className="flex justify-between gap-2"><span className="text-muted">Cumulative</span><span className="tabular text-ink">{fmtUsd(active.d.cumulative, true)}</span></div>
            <div className="flex justify-between gap-2"><span className="text-muted">Volume</span><span className="tabular text-ink">{fmtUsd(active.d.volume, true)}</span></div>
            <div className="flex justify-between gap-2"><span className="text-muted">Swaps</span><span className="tabular text-muted">{active.d.txCount.toLocaleString()}</span></div>
          </div>
        </div>
      )}
    </div>
  );
}

export interface DonutSlice {
  label: string;
  value: number;
  color: string;
}

/** Multi-segment interactive SVG donut chart. */
export function DonutChart({
  slices,
  centerLabel,
  centerValue,
}: {
  slices: DonutSlice[];
  centerLabel: string;
  centerValue: string;
}) {
  const [hovered, setHovered] = useState<string | null>(null);
  const total = slices.reduce((a, b) => a + Math.max(0, b.value), 0);
  const r = 68;
  const stroke = 20;
  const c = 2 * Math.PI * r;
  let offset = 0;

  return (
    <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-center">
      <div className="relative size-44 shrink-0">
        <svg viewBox="0 0 180 180" className="size-full -rotate-90" role="img" aria-label="Revenue breakdown chart">
          <circle cx="90" cy="90" r={r} fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth={stroke} />
          {total > 0 &&
            slices.map((s) => {
              const frac = Math.max(0, s.value) / total;
              const len = Math.max(frac * c - (slices.filter((x) => x.value > 0).length > 1 ? 2 : 0), 0);
              const dashOffset = -offset;
              offset += frac * c;
              const active = hovered === null || hovered === s.label;
              return (
                <circle
                  key={s.label}
                  cx="90"
                  cy="90"
                  r={r}
                  fill="none"
                  stroke={s.color}
                  strokeWidth={hovered === s.label ? stroke + 4 : stroke}
                  strokeDasharray={`${len} ${c}`}
                  strokeDashoffset={dashOffset}
                  strokeLinecap="butt"
                  opacity={active ? 1 : 0.35}
                  className="transition-all duration-200"
                  onMouseEnter={() => setHovered(s.label)}
                  onMouseLeave={() => setHovered(null)}
                />
              );
            })}
        </svg>
        <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">
          <div>
            <p className="text-[10px] font-medium uppercase tracking-wider text-muted">{hovered ?? centerLabel}</p>
            <p className="tabular mt-0.5 text-lg font-bold text-ink">
              {hovered ? fmtUsd(slices.find((s) => s.label === hovered)?.value ?? 0, true) : centerValue}
            </p>
          </div>
        </div>
      </div>

      <ul className="w-full min-w-0 space-y-2.5 text-sm">
        {slices.map((s) => {
          const pct = total > 0 ? (Math.max(0, s.value) / total) * 100 : 0;
          return (
            <li
              key={s.label}
              className="flex cursor-default items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 transition hover:bg-white/5"
              onMouseEnter={() => setHovered(s.label)}
              onMouseLeave={() => setHovered(null)}
            >
              <span className="flex min-w-0 items-center gap-2">
                <span className="size-2.5 shrink-0 rounded-full" style={{ background: s.color }} />
                <span className="truncate text-muted">{s.label}</span>
              </span>
              <span className="shrink-0 text-right">
                <span className="tabular font-semibold text-ink">{fmtUsd(s.value, true)}</span>
                <span className="tabular ml-1.5 text-xs text-faint">{pct.toFixed(1)}%</span>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
