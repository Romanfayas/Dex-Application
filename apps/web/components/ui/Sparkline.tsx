"use client";

import { useId } from "react";

/** Nest-style glowing emerald sparkline with pulsing live terminal dot. */
export function Sparkline({
  data,
  color = "#2ee59d",
  height = 46,
  showDot = true,
  className = "",
}: {
  data: number[];
  color?: string;
  height?: number;
  showDot?: boolean;
  className?: string;
}) {
  const id = useId();
  const safe = data.length >= 2 ? data : [1, 1.08, 1.02, 1.15, 1.12, 1.24, 1.19, 1.32];
  const min = Math.min(...safe);
  const max = Math.max(...safe);
  const span = max - min || 1;
  const w = 180;
  const padX = 6;
  const padY = 6;

  const pts = safe.map((v, i) => ({
    x: padX + (i / (safe.length - 1)) * (w - padX * 2),
    y: height - padY - ((v - min) / span) * (height - padY * 2),
  }));

  const line = pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const area = `${line} L${pts[pts.length - 1].x.toFixed(1)},${height} L${pts[0].x.toFixed(1)},${height} Z`;
  const last = pts[pts.length - 1];

  return (
    <svg viewBox={`0 0 ${w} ${height}`} preserveAspectRatio="none" className={`w-full overflow-visible ${className}`} style={{ height }} aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.24" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${id})`} />
      <path d={line} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      {showDot && (
        <g>
          <circle cx={last.x} cy={last.y} r="7" fill={color} opacity="0.25" className="pulse-dot" />
          <circle cx={last.x} cy={last.y} r="3" fill="#ffffff" stroke={color} strokeWidth="2" />
        </g>
      )}
    </svg>
  );
}
