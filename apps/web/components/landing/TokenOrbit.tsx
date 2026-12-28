"use client";

import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { TOKENS, wrapped } from "@/lib/tokens";
import type { ApiPool, ApiToken } from "@/lib/types";

/** Server (Node) and browser disagree in the last float digits of sin/cos; rounding keeps the SVG identical on both. */
const round2 = (n: number) => Math.round(n * 100) / 100;

const STARS = Array.from({ length: 48 }, (_, i) => ({
  x: (i * 73 + 17) % 100,
  y: (i * 41 + 29) % 100,
  s: (i % 3) + 1,
  o: 0.14 + (i % 5) * 0.08,
}));

const TICKS = Array.from({ length: 60 }, (_, i) => i);

/** "tUSDC" -> "USDC", "tBNB" -> "BNB", "mBNB" / "WBNB" / "NOVA" unchanged. */
const labelOf = (sym: string) => (/^t[A-Z]/.test(sym) ? sym.slice(1) : sym);

type Item = { symbol: string; rawSymbol: string; color: string; addr: string; isNative: boolean };

/**
 * Orbital token dial. Click a token to choose what you PAY with, click another to choose what you RECEIVE
 * (or click the "You pay" / "You receive" boxes to pick which side the next click sets). Any token can be paired with any
 * other in either direction; "Swap" opens the swap page with exactly that pair.
 */
export function TokenOrbit({ tokens, pools: _pools }: { tokens?: ApiToken[]; pools?: ApiPool[] }) {
  const [fromSym, setFromSym] = useState<string>("");
  const [toSym, setToSym] = useState<string>("");
  const [picking, setPicking] = useState<"from" | "to">("from");
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const items = useMemo(() => {
    const out: Item[] = [];
    const seen = new Set<string>();
    const add = (rawSymbol: string, color: string | null | undefined, addr: string, isNative = false) => {
      if (out.length >= 12) return;
      if (/^fake/i.test(rawSymbol)) return;
      const key = rawSymbol.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ symbol: labelOf(rawSymbol), rawSymbol, color: color ?? "#e8c99b", addr: addr.toLowerCase(), isNative });
    };
    // Real deployed exchange tokens first (the native coin's pool address is its wrapped token)
    for (const t of TOKENS) add(t.symbol, t.color, wrapped(t), !!t.isNative);
    // then any clean tokens indexed from the launchpad / API
    for (const t of tokens ?? []) {
      if (/^[a-z0-9]{2,6}$/i.test(t.symbol.replace(/^t/, ""))) add(t.symbol, t.color, t.address);
    }
    return out;
  }, [tokens]);

  const cx = 260;
  const cy = 225;
  const rx = 178;
  const ry = 178;

  const nodes = items.map((t, i) => {
    const angle = (i / items.length) * Math.PI * 2 - Math.PI / 2;
    return { ...t, x: round2(cx + Math.cos(angle) * rx), y: round2(cy + Math.sin(angle) * ry) };
  });

  // defaults: the swap page's own default pair (native coin -> tUSDC) until the visitor chooses
  const a = nodes.find((n) => n.rawSymbol === fromSym) ?? nodes[0];
  const b = nodes.find((n) => n.rawSymbol === toSym && n.rawSymbol !== a?.rawSymbol)
    ?? nodes.find((n) => n.rawSymbol === "tUSDC" && n.rawSymbol !== a?.rawSymbol)
    ?? nodes.find((n) => n.rawSymbol !== a?.rawSymbol);

  const choose = (n: Item) => {
    if (picking === "from") {
      if (b && n.rawSymbol === b.rawSymbol) setToSym(a.rawSymbol);         // picking the receive token as the pay token swaps them
      setFromSym(n.rawSymbol);
      setPicking("to");
    } else {
      if (n.rawSymbol === a.rawSymbol) setFromSym(b?.rawSymbol ?? "");     // and the other way round
      setToSym(n.rawSymbol);
      setPicking("from");
    }
  };
  const flip = () => { if (a && b) { setFromSym(b.rawSymbol); setToSym(a.rawSymbol); } };

  return (
    <section
      className="relative overflow-hidden rounded-2xl border border-brand/20 bg-[#040507] px-5 py-12 sm:px-10 sm:py-16"
      aria-labelledby="orbit-h"
    >
      {/* Subtle deep-space starfield & warm volumetric aura */}
      <div className="pointer-events-none absolute inset-0" aria-hidden>
        {STARS.map((st, i) => (
          <span
            key={i}
            className="absolute rounded-full bg-white"
            style={{ left: `${st.x}%`, top: `${st.y}%`, width: st.s, height: st.s, opacity: st.o }}
          />
        ))}
        <div
          className="glow-pulse absolute left-1/2 top-1/2 size-[460px] -translate-x-1/2 -translate-y-1/2 rounded-full blur-3xl"
          style={{ background: "radial-gradient(circle, rgba(232,201,155,0.22), rgba(56,189,248,0.12) 45%, transparent 72%)" }}
        />
      </div>

      <div className="relative mx-auto flex max-w-4xl flex-col items-center text-center">
        <p className="chip mb-4 !border-brand/30 !bg-brand/10 !text-gold">
          <span className="size-1.5 rounded-full bg-gold pulse-dot" />
          Multi-hop liquidity dial
        </p>
        <h2 id="orbit-h" className="text-balance text-3xl font-bold tracking-tight text-white sm:text-4xl">
          Swap any asset in one <span className="text-gradient">seamless orbit</span>
        </h2>
        <p className="mt-3 max-w-xl text-sm text-muted sm:text-base">
          Pick any two tokens on the dial: click one to choose what you pay with, then another to choose what you receive. Any token can be swapped for any other, in either direction.
        </p>

        {/* Chronometer / Orbital Dial SVG */}
        <div className="relative mt-6 w-full max-w-[540px]">
          <svg
            ref={svgRef}
            viewBox="0 0 520 450"
            className="h-auto w-full select-none"
            role="img"
            aria-label="Token swap dial: choose the token you pay with and the token you receive"
            onMouseLeave={() => setHoverIdx(null)}
          >
            <defs>
              <radialGradient id="dial-core" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="#fff4df" />
                <stop offset="45%" stopColor="#e8c99b" />
                <stop offset="100%" stopColor="#a8763e" />
              </radialGradient>
              <linearGradient id="sweep-grad" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#f3d6ad" stopOpacity="0.9" />
                <stop offset="50%" stopColor="#38bdf8" stopOpacity="0.3" />
                <stop offset="100%" stopColor="#38bdf8" stopOpacity="0" />
              </linearGradient>
              {/* userSpaceOnUse prevents horizontal/vertical lines from being clipped to 0 height! */}
              <filter id="soft-glow" filterUnits="userSpaceOnUse" x="0" y="0" width="520" height="450">
                <feGaussianBlur stdDeviation="3.5" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>

            {/* Outer precision clock bezel ticks */}
            {TICKS.map((t) => {
              const ang = (t / 60) * Math.PI * 2 - Math.PI / 2;
              const major = t % 5 === 0;
              const r1 = major ? 142 : 148;
              const r2 = 154;
              return (
                <line
                  key={t}
                  x1={round2(cx + Math.cos(ang) * r1)}
                  y1={round2(cy + Math.sin(ang) * r1)}
                  x2={round2(cx + Math.cos(ang) * r2)}
                  y2={round2(cy + Math.sin(ang) * r2)}
                  stroke={major ? "rgba(243,214,173,0.45)" : "rgba(255,255,255,0.12)"}
                  strokeWidth={major ? 1.8 : 1}
                />
              );
            })}

            {/* Outer & inner rotating dashed rings */}
            <g className="spin-slow" style={{ transformOrigin: `${cx}px ${cy}px` }}>
              <circle cx={cx} cy={cy} r={rx} fill="none" stroke="rgba(232,201,155,0.16)" strokeWidth="1" strokeDasharray="4 10" />
            </g>
            <g className="spin-reverse" style={{ transformOrigin: `${cx}px ${cy}px` }}>
              <circle cx={cx} cy={cy} r="126" fill="none" stroke="rgba(56,189,248,0.22)" strokeWidth="1" strokeDasharray="24 42" />
            </g>

            {/* Sweeping radar / clock arc */}
            <g className="spin-fast" style={{ transformOrigin: `${cx}px ${cy}px` }}>
              <path
                d={`M ${cx} ${cy - 126} A 126 126 0 0 1 ${cx + 89} ${cy - 89}`}
                fill="none"
                stroke="url(#sweep-grad)"
                strokeWidth="2.5"
                strokeLinecap="round"
                filter="url(#soft-glow)"
              />
              <circle cx={cx} cy={cy - 126} r="3" fill="#fff4df" filter="url(#soft-glow)" />
            </g>

            {/* Expanding sonar shockwave rings around center */}
            <circle cx={cx} cy={cy} r="44" fill="none" stroke="#e8c99b" strokeWidth="1.2" className="ripple-ring" style={{ transformOrigin: `${cx}px ${cy}px` }} />
            <circle cx={cx} cy={cy} r="44" fill="none" stroke="#38bdf8" strokeWidth="1" className="ripple-ring" style={{ transformOrigin: `${cx}px ${cy}px`, animationDelay: "1.4s" }} />

            {/* Live illuminated swap route lines (BOTH always visible, including horizontal/vertical!) */}
            {a && b && (
              <g key={`${a.rawSymbol}-${b.rawSymbol}`}>
                {/* Soft outer halo lines */}
                <line x1={a.x} y1={a.y} x2={cx} y2={cy} stroke="#38bdf8" strokeWidth="5" strokeOpacity="0.24" strokeLinecap="round" />
                <line x1={cx} y1={cy} x2={b.x} y2={b.y} stroke="#f3d6ad" strokeWidth="5" strokeOpacity="0.24" strokeLinecap="round" />
                {/* Crisp core lines */}
                <line x1={a.x} y1={a.y} x2={cx} y2={cy} stroke="#38bdf8" strokeWidth="2.2" strokeLinecap="round" filter="url(#soft-glow)" />
                <line x1={cx} y1={cy} x2={b.x} y2={b.y} stroke="#f3d6ad" strokeWidth="2.2" strokeLinecap="round" filter="url(#soft-glow)" />
                {/* Animated traveling energy beads */}
                <circle r="4.5" fill="#e0f2fe" filter="url(#soft-glow)">
                  <animateMotion dur="1.15s" repeatCount="indefinite" path={`M${a.x},${a.y} L${cx},${cy}`} />
                </circle>
                <circle r="4.5" fill="#fff4df" filter="url(#soft-glow)">
                  <animateMotion dur="1.15s" repeatCount="indefinite" begin="0.55s" path={`M${cx},${cy} L${b.x},${b.y}`} />
                </circle>
              </g>
            )}

            {/* Central champagne-gold emblem */}
            <circle cx={cx} cy={cy} r="54" fill="rgba(232,201,155,0.12)" />
            <circle cx={cx} cy={cy} r="40" fill="url(#dial-core)" filter="url(#soft-glow)" />
            <circle cx={cx} cy={cy} r="36" fill="none" stroke="rgba(255,255,255,0.35)" strokeWidth="0.8" />
            <path d={`M${cx} ${cy - 18} L${cx + 6.5} ${cy - 6.5} L${cx + 18} ${cy} L${cx + 6.5} ${cy + 6.5} L${cx} ${cy + 18} L${cx - 6.5} ${cy + 6.5} L${cx - 18} ${cy} L${cx - 6.5} ${cy - 6.5} Z`} fill="#090705" />

            {/* Orbiting tokens: click to choose the pay / receive token */}
            {nodes.map((n, i) => {
              const isA = n.rawSymbol === a?.rawSymbol;
              const isB = n.rawSymbol === b?.rawSymbol;
              const hot = hoverIdx === i && !isA && !isB;
              return (
                <g
                  key={`${n.rawSymbol}-${i}`}
                  className="cursor-pointer outline-none"
                  role="button"
                  tabIndex={0}
                  aria-label={`${picking === "from" ? "Pay with" : "Receive"} ${n.rawSymbol}`}
                  aria-pressed={isA || isB}
                  data-testid={`orbit-node-${n.rawSymbol}`}
                  data-role={isA ? "from" : isB ? "to" : ""}
                  onMouseEnter={() => setHoverIdx(i)}
                  onFocus={() => setHoverIdx(i)}
                  onClick={() => choose(n)}
                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); choose(n); } }}
                >
                  {(isA || isB || hot) && (
                    <circle
                      cx={n.x}
                      cy={n.y}
                      r="29"
                      fill={isA ? "rgba(56,189,248,0.14)" : isB ? "rgba(243,214,173,0.14)" : "rgba(255,255,255,0.06)"}
                      stroke={isA ? "#38bdf8" : isB ? "#f3d6ad" : "rgba(255,255,255,0.35)"}
                      strokeWidth="1.8"
                      filter="url(#soft-glow)"
                    />
                  )}
                  <circle cx={n.x} cy={n.y} r="22" fill="#0b0c10" stroke={isA ? "#38bdf8" : isB ? "#f3d6ad" : "rgba(255,255,255,0.16)"} strokeWidth="1" />
                  <circle cx={n.x} cy={n.y} r="15.5" fill={n.color} opacity={isA || isB ? 0.30 : 0.16} />
                  <text
                    x={n.x}
                    y={n.y + 3.5}
                    textAnchor="middle"
                    fontSize={n.symbol.length > 4 ? "8.5" : "9.5"}
                    fontWeight="700"
                    fill={isA ? "#7dd3fc" : isB ? "#f7e2c4" : "#e5e7eb"}
                    pointerEvents="none"
                  >
                    {n.symbol}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        {/* Sleek unified bi-directional pair console (equal heights, zero label wrapping, no Route pill) */}
        <div className="mt-6 w-full max-w-lg space-y-3.5">
          <div
            className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 rounded-2xl border border-line bg-[#0a0b0f]/90 p-2 backdrop-blur-md"
            data-testid="orbit-pair"
          >
            {([["from", "You pay", a, "#38bdf8"], ["to", "You receive", b, "#f3d6ad"]] as const).map(([side, label, tok, tint], idx) => {
              const active = picking === side;
              return (
                <button
                  key={side}
                  type="button"
                  onClick={() => setPicking(side)}
                  data-testid={`orbit-${side}`}
                  data-symbol={tok?.rawSymbol ?? ""}
                  aria-pressed={active}
                  className={`${idx === 1 ? "order-3" : "order-1"} flex min-w-0 flex-col justify-center rounded-xl border px-4 py-3 text-left transition hover:bg-white/[0.05] focus:outline-none focus-visible:ring-1 focus-visible:ring-white/40`}
                  style={{
                    borderColor: active ? `${tint}99` : "rgba(255,255,255,0.06)",
                    background: active ? `linear-gradient(135deg, ${tint}14, rgba(255,255,255,0.02))` : "rgba(255,255,255,0.02)",
                    boxShadow: active ? `0 0 24px -8px ${tint}80, inset 0 1px 0 ${tint}33` : undefined,
                  }}
                >
                  <span className="flex items-center justify-between gap-2 whitespace-nowrap text-[10px] font-semibold uppercase tracking-[0.14em] text-muted">
                    <span>{label}</span>
                    <span
                      className="size-1.5 shrink-0 rounded-full transition-opacity"
                      style={{ background: tint, opacity: active ? 1 : 0 }}
                    />
                  </span>
                  <span className="mt-1.5 flex items-center gap-2.5 truncate">
                    <span
                      className="grid size-6 shrink-0 place-items-center rounded-full text-[9px] font-extrabold text-white ring-1 ring-white/15"
                      style={{ background: `linear-gradient(135deg, ${tok?.color ?? tint}, #050608)` }}
                    >
                      {(tok?.symbol ?? "?").slice(0, 2)}
                    </span>
                    <span className="truncate text-lg font-bold tracking-tight" style={{ color: active ? tint : "#f5f6f8" }}>
                      {tok?.rawSymbol ?? "-"}
                    </span>
                  </span>
                </button>
              );
            })}

            <button
              type="button"
              onClick={flip}
              aria-label="Flip direction: swap what you pay and what you receive"
              data-testid="orbit-flip"
              className="order-2 grid size-10 shrink-0 place-items-center rounded-full border border-line-2 bg-[#12141a] text-base text-gold shadow-sm transition duration-300 hover:rotate-180 hover:border-brand/50 hover:bg-brand/15 focus:outline-none focus-visible:ring-1 focus-visible:ring-white/40"
            >
              ⇄
            </button>
          </div>

          <Link
            href={a && b ? `/swap?in=${encodeURIComponent(a.rawSymbol)}&out=${encodeURIComponent(b.rawSymbol)}` : "/swap"}
            className="btn-primary w-full !py-3.5 text-sm font-bold tracking-wide"
            data-testid="orbit-launch-swap"
          >
            Swap {a?.rawSymbol} → {b?.rawSymbol} ↗
          </Link>
        </div>
      </div>
    </section>
  );
}
