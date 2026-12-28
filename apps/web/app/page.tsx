"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { TokenOrbit } from "@/components/landing/TokenOrbit";
import { PairIcons, Skeleton } from "@/components/ui";
import { Sparkline } from "@/components/ui/Sparkline";
import { api } from "@/lib/api";
import { APP_NAME, NETWORK, net } from "@/lib/config";
import { cn, fmtPct, fmtUsd } from "@/lib/format";

const PROMOS = [
  {
    href: "/farms",
    kicker: "Earn NOVA",
    titleA: "Stake LP Tokens",
    titleB: "Boost Yields",
    accent: "text-up",
    glow: "rgba(46,229,157,0.18)",
    sub: "Stack farm emissions on top of 0.30% pool swap fees.",
    tag: "LIVE APR",
  },
  {
    href: "/launch",
    kicker: "Fair Launch",
    titleA: "Token",
    titleB: "Launchpad",
    accent: "text-gold",
    glow: "rgba(232,201,155,0.20)",
    sub: "One-transaction ERC-20 deployment with locked liquidity.",
    tag: "NO RUGS",
  },
  {
    href: "/swap",
    kicker: "Automation",
    titleA: "Limit Orders",
    titleB: "& DCA Vaults",
    accent: "text-sky-300",
    glow: "rgba(56,189,248,0.18)",
    sub: "Set price targets or buy on schedule — fully non-custodial.",
    tag: "ON-CHAIN",
  },
  {
    href: "/faucet",
    kicker: "Zero Risk",
    titleA: "Claim Free",
    titleB: "Test Tokens",
    accent: "text-pink-300",
    glow: "rgba(244,114,182,0.18)",
    sub: "Get instant test tokens and gas to try every feature.",
    tag: "FAUCET",
  },
];

const STEPS = [
  { n: "01", title: "Connect wallet and start on-chain", text: "Sign in with MetaMask or any WalletConnect wallet. You keep full custody of your keys at every step." },
  { n: "02", title: "Simple and efficient spot trading", text: "Swap major pairs with multi-hop routing, live price impact previews, and automatic slippage protection." },
  { n: "03", title: "Automate, farm, and launch", text: "Place limit orders, schedule recurring DCA buys, stake LP tokens for NOVA, or launch a fair-launch token." },
];

const ECOSYSTEM_LOGOS = [
  "ETHEREUM",
  "SOLIDITY 0.8",
  "VIEM",
  "WAGMI",
  "RAINBOWKIT",
  "WALLETCONNECT",
  "CONSTANT PRODUCT AMM",
  "OPENZEPPELIN",
];

/** deterministic smooth upward sparkline curve for pool cards */
function poolCurve(seed: string, apr: number) {
  const base = seed.split("").reduce((s, ch) => s + ch.charCodeAt(0), 0);
  const drift = Math.min(1.6, Math.max(0.2, apr / 80));
  return Array.from({ length: 16 }, (_, i) => {
    const wave = Math.sin((i + base) * 0.72) * 0.14 + Math.cos((i + base) * 0.37) * 0.09;
    return 1 + (i / 15) * drift + wave;
  });
}

export default function LandingPage() {
  const stats = useQuery({ queryKey: ["stats"], queryFn: api.stats, retry: 0 });
  const poolsQ = useQuery({ queryKey: ["pools", "landing"], queryFn: () => api.pools({ limit: 100 }), staleTime: 30_000, retry: 0 });
  const tokensQ = useQuery({ queryKey: ["tokens", "landing"], queryFn: () => api.tokens(), staleTime: 60_000, retry: 0 });
  const [promoOffset, setPromoOffset] = useState(0);

  const s = stats.data;
  const featuredPools = [...(poolsQ.data?.pools ?? [])].sort((a, b) => b.tvlUsd - a.tvlUsd).slice(0, 4);

  const STATS = [
    { id: "tvl", label: "Total value locked", value: fmtUsd(s?.tvlUsd, true) },
    { id: "volume", label: "24h volume", value: fmtUsd(s?.volume24hUsd, true) },
    { id: "pools", label: "Trading pools", value: s?.poolCount ?? "-" },
    { id: "traders", label: "Traders", value: s?.traders ?? "-" },
    { id: "fee", label: "Swap fee", value: "0.30%" },
  ];

  const rotatedPromos = [...PROMOS.slice(promoOffset), ...PROMOS.slice(0, promoOffset)];

  return (
    <div className="space-y-20 pb-8 sm:space-y-28" data-testid="landing">
      {/* 1. ASTER-STYLE EDITORIAL OBSIDIAN HERO */}
      <section className="relative grid items-center gap-8 pt-2 lg:min-h-[540px] lg:grid-cols-[1.05fr_0.95fr] lg:gap-6">
        <div className="relative z-10">
          <p className="chip mb-6 !border-brand/30 !bg-brand/[0.08] !text-gold">
            <span className="size-1.5 rounded-full bg-up pulse-dot" />
            Live on {NETWORK === "local" ? "local devnet" : net.name}
          </p>

          <h1 className="text-balance text-4xl font-bold leading-[1.04] tracking-tight sm:text-6xl lg:text-[64px]" data-testid="landing-headline">
            <span className="text-gradient block">The Frontier of</span>
            <span className="mt-1 block text-white">On-chain Trading</span>
          </h1>

          <p className="mt-5 max-w-lg text-base leading-relaxed text-muted sm:text-lg">
            {APP_NAME} delivers institutional-grade spot swaps, automated limit &amp; DCA orders, yield farms, and locked-LP token launches — all directly from your wallet.
          </p>

          <div className="mt-8 flex flex-wrap items-center gap-3.5">
            <Link href="/swap" className="btn-primary !px-8 !py-3 text-base" data-testid="landing-launch-app">
              Launch app
            </Link>
            <Link href="/explore" className="btn-secondary !px-6 !py-3 text-base" data-testid="landing-explore">
              Explore markets
            </Link>
            <Link href="/faucet" className="px-2 text-sm font-medium text-muted transition hover:text-gold" data-testid="landing-faucet">
              Get test tokens →
            </Link>
          </div>
        </div>

        {/* 3D Orbital Candlestick Ring Artwork with dynamic multi-layer motion */}
        <div className="relative flex items-center justify-center lg:justify-end">
          <div className="relative w-full max-w-[560px]">
            {/* Pulsing warm volumetric halo */}
            <div
              className="glow-pulse pointer-events-none absolute inset-10 rounded-full blur-3xl"
              style={{ background: "radial-gradient(circle, rgba(243,214,173,0.28) 0%, rgba(201,153,96,0.12) 48%, transparent 74%)" }}
              aria-hidden
            />

            {/* Counter-rotating glowing orbital arcs around portal */}
            <svg
              viewBox="0 0 560 560"
              className="pointer-events-none absolute inset-0 z-10 h-full w-full"
              aria-hidden
            >
              <g className="spin-slow" style={{ transformOrigin: "280px 280px" }}>
                <circle
                  cx="280"
                  cy="280"
                  r="238"
                  fill="none"
                  stroke="rgba(243,214,173,0.22)"
                  strokeWidth="1.2"
                  strokeDasharray="110 260"
                  strokeLinecap="round"
                />
                <circle cx="280" cy="42" r="3.5" fill="#fff4df" />
              </g>
              <g className="spin-reverse" style={{ transformOrigin: "280px 280px" }}>
                <circle
                  cx="280"
                  cy="280"
                  r="254"
                  fill="none"
                  stroke="rgba(56,189,248,0.16)"
                  strokeWidth="1"
                  strokeDasharray="70 310"
                  strokeLinecap="round"
                />
                <circle cx="280" cy="534" r="2.8" fill="#7dd3fc" />
              </g>
            </svg>

            {/* Kinetic 3D tilted floating Q-Ship megastructure portal */}
            <div className="ring-motion relative">
              {/* Subtle drifting molten ember sparks inspired by Q-Ship thruster spine */}
              <div className="pointer-events-none absolute inset-0 z-20" aria-hidden>
                <span className="twinkle absolute left-[24%] top-[28%] size-1.5 rounded-full bg-amber-300 shadow-[0_0_8px_rgba(252,211,77,0.9)]" />
                <span className="twinkle absolute left-[20%] top-[62%] size-1 rounded-full bg-orange-400 shadow-[0_0_8px_rgba(251,146,60,0.9)]" style={{ animationDelay: "0.8s" }} />
                <span className="twinkle absolute right-[14%] top-[44%] size-1.5 rounded-full bg-gold shadow-[0_0_8px_rgba(243,214,173,0.9)]" style={{ animationDelay: "1.4s" }} />
                <span className="twinkle absolute left-[36%] bottom-[16%] size-1 rounded-full bg-amber-200 shadow-[0_0_8px_rgba(253,230,138,0.9)]" style={{ animationDelay: "1.9s" }} />
              </div>

              <img
                src="/images/hero-qship-ring.jpg"
                alt="Asymmetrical armored orbital trading ring megastructure"
                className="h-auto w-full rounded-3xl object-cover mix-blend-lighten"
                style={{
                  maskImage: "radial-gradient(ellipse 84% 84% at 50% 50%, black 60%, transparent 100%)",
                  WebkitMaskImage: "radial-gradient(ellipse 84% 84% at 50% 50%, black 60%, transparent 100%)",
                  filter: "drop-shadow(0 0 44px rgba(232,175,96,0.28)) drop-shadow(0 18px 40px rgba(232,140,56,0.18))",
                }}
              />
            </div>
          </div>
        </div>
      </section>

      {/* Borderless KPI Ticker Strip (Aster style) */}
      <section
        aria-label="Exchange statistics"
        className="border-y border-line py-7"
        data-testid="landing-stats"
      >
        <div className="grid grid-cols-2 gap-6 text-center sm:grid-cols-3 lg:grid-cols-5">
          {STATS.map((x) => (
            <div key={x.id} className="space-y-1">
              <p className="text-xs font-medium text-muted">{x.label}</p>
              {stats.isLoading && x.id !== "fee" ? (
                <Skeleton className="mx-auto mt-1 h-8 w-24" />
              ) : (
                <p
                  className={cn(
                    "tabular text-2xl font-bold tracking-tight sm:text-3xl",
                    x.id === "tvl" ? "text-gradient" : "text-white"
                  )}
                  data-testid={`landing-stat-${x.id}`}
                >
                  {x.value}
                </p>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* 2. ALPHAX-STYLE PROMO / FEATURE CAROUSEL */}
      <section aria-labelledby="events-h" className="space-y-5">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 id="events-h" className="text-2xl font-bold tracking-tight text-white sm:text-3xl">What&apos;s live</h2>
            <p className="mt-1 text-sm text-muted">Discover every way to trade, earn, and launch on {APP_NAME}.</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label="Previous highlight"
              onClick={() => setPromoOffset((p) => (p - 1 + PROMOS.length) % PROMOS.length)}
              className="grid size-9 place-items-center rounded-full border border-line bg-white/[0.03] text-muted transition hover:border-line-2 hover:text-white"
            >
              ‹
            </button>
            <button
              type="button"
              aria-label="Next highlight"
              onClick={() => setPromoOffset((p) => (p + 1) % PROMOS.length)}
              className="grid size-9 place-items-center rounded-full border border-line bg-white/[0.03] text-white transition hover:border-line-2 hover:bg-white/[0.08]"
            >
              ›
            </button>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {rotatedPromos.map((p) => (
            <Link
              key={p.href}
              href={p.href}
              data-testid="landing-feature"
              className="group relative overflow-hidden rounded-2xl border border-line bg-[#090a0d] p-5 transition hover:-translate-y-0.5 hover:border-line-2"
              style={{
                backgroundImage: `radial-gradient(240px 180px at 105% 110%, ${p.glow}, transparent 70%)`,
              }}
            >
              <span className="inline-block rounded-full border border-line bg-white/[0.04] px-2.5 py-0.5 text-[10px] font-bold tracking-wider text-muted">
                {p.tag}
              </span>
              <h3 className="mt-4 text-lg font-bold leading-snug text-white">
                <span className={p.accent}>{p.titleA}</span>
                <span className="block text-white">{p.titleB}</span>
              </h3>
              <p className="mt-2 text-xs leading-relaxed text-muted">{p.sub}</p>
              <span className="mt-4 inline-flex items-center gap-1 text-xs font-semibold text-white/80 transition group-hover:translate-x-0.5 group-hover:text-white">
                Open {p.kicker} →
              </span>
            </Link>
          ))}
        </div>
      </section>

      {/* 3. NEST-STYLE FEATURED LIVE MARKETS GRID */}
      <section aria-labelledby="markets-h" className="space-y-5" data-testid="landing-markets">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h2 id="markets-h" className="text-2xl font-bold tracking-tight text-white sm:text-3xl">Live markets</h2>
              <span className="chip !border-up/30 !bg-up/10 !py-0.5 !text-[10px] !text-up">
                <span className="size-1.5 rounded-full bg-up pulse-dot" />Live
              </span>
            </div>
            <p className="mt-1 text-sm text-muted">Top liquidity pools ranked by real-time TVL and fee APR.</p>
          </div>
          <Link href="/pools" className="btn-secondary !px-4 !py-2 text-xs">
            View all pools ↗
          </Link>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {poolsQ.isLoading &&
            Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-48 rounded-2xl" />)}
          {featuredPools.map((p) => (
            <Link
              key={p.address}
              href={`/pools/${p.address}`}
              data-testid="landing-market-row"
              className="group flex flex-col justify-between rounded-2xl border border-line bg-[#0a0b0e] p-5 transition hover:border-up/35 hover:bg-[#0d1012]"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <PairIcons a={p.token0} b={p.token1} size={28} />
                  <span className="text-xs text-faint transition group-hover:text-up">↗</span>
                </div>
                <p className="mt-3 font-semibold text-white">
                  {p.token0.symbol} / {p.token1.symbol}
                </p>
                <p className="text-xs text-muted">Earn 0.30% fees on every swap</p>
              </div>

              <div className="my-4">
                <Sparkline data={poolCurve(p.address, p.apr)} color="#2ee59d" height={42} />
              </div>

              <div className="flex items-end justify-between border-t border-line pt-3">
                <div>
                  <p className="text-[11px] text-faint">Est. APR</p>
                  <p className="tabular text-sm font-bold text-up">{fmtPct(p.apr, 1).replace("+", "")}</p>
                </div>
                <div className="text-right">
                  <p className="text-[11px] text-faint">TVL in pool</p>
                  <p className="tabular text-sm font-semibold text-white">{fmtUsd(p.tvlUsd, true)}</p>
                </div>
              </div>
            </Link>
          ))}
        </div>
        {poolsQ.isError && (
          <p className="rounded-2xl border border-line bg-card px-5 py-8 text-center text-sm text-muted">
            Markets are loading slowly. Open the app to trade.
          </p>
        )}
      </section>

      {/* 4. THORCHAIN-STYLE INTERACTIVE ORBITAL TOKEN WHEEL */}
      <TokenOrbit tokens={tokensQ.data} pools={poolsQ.data?.pools} />

      {/* 5. ASTER-STYLE ISOMETRIC PROTOCOL CORE */}
      <section aria-labelledby="core-h" className="space-y-8">
        <div className="mx-auto max-w-2xl text-center">
          <h2 id="core-h" className="text-3xl font-bold tracking-tight text-white sm:text-4xl">
            Engineered for the <span className="text-gradient">on-chain frontier</span>
          </h2>
          <p className="mt-3 text-sm text-muted sm:text-base">
            Non-custodial constant-product liquidity, transparent fee math, and locked-LP launches built directly on smart contracts.
          </p>
        </div>

        <div className="relative overflow-hidden rounded-2xl border border-brand/25 bg-[#060709] p-4 sm:p-8">
          {/* Volumetric pulsing champagne/cyan glow behind CPU core */}
          <div
            className="glow-pulse pointer-events-none absolute left-1/2 top-1/2 h-80 w-80 -translate-x-1/2 -translate-y-1/2 rounded-full blur-3xl sm:h-[420px] sm:w-[420px]"
            style={{ background: "radial-gradient(circle, rgba(243,214,173,0.34) 0%, rgba(56,189,248,0.10) 52%, transparent 75%)" }}
            aria-hidden
          />

          {/* Diagonal light sheen sweeping across panel */}
          <div
            className="cpu-sheen pointer-events-none absolute inset-y-0 left-0 w-1/3"
            style={{ background: "linear-gradient(90deg, transparent, rgba(243,214,173,0.18), transparent)" }}
            aria-hidden
          />

          {/* Animated pulse lines connecting callout pills to CPU core */}
          <svg className="pointer-events-none absolute inset-0 hidden h-full w-full sm:block" viewBox="0 0 1000 500" preserveAspectRatio="none" aria-hidden>
            <line x1="210" y1="185" x2="385" y2="235" stroke="rgba(243,214,173,0.35)" strokeWidth="1" strokeDasharray="5 5" />
            <circle r="3" fill="#f3d6ad">
              <animateMotion dur="2.2s" repeatCount="indefinite" path="M210,185 L385,235" />
            </circle>
            <line x1="790" y1="145" x2="615" y2="215" stroke="rgba(243,214,173,0.35)" strokeWidth="1" strokeDasharray="5 5" />
            <circle r="3" fill="#f3d6ad">
              <animateMotion dur="2.4s" repeatCount="indefinite" begin="0.7s" path="M790,145 L615,215" />
            </circle>
            <line x1="775" y1="395" x2="605" y2="305" stroke="rgba(46,229,157,0.35)" strokeWidth="1" strokeDasharray="5 5" />
            <circle r="3" fill="#2ee59d">
              <animateMotion dur="2.6s" repeatCount="indefinite" begin="1.1s" path="M775,395 L605,305" />
            </circle>
          </svg>

          <img
            src="/images/protocol-core.jpg"
            alt="Isometric decentralized protocol architecture"
            className="float-core relative z-10 mx-auto h-auto w-full max-w-4xl rounded-xl object-cover mix-blend-lighten"
            style={{ filter: "drop-shadow(0 0 42px rgba(232,201,155,0.28))" }}
          />

          {/* Glowing floating glass callout pills matching Aster Chain reference */}
          <div className="pointer-events-none hidden sm:block">
            <div className="absolute left-8 top-1/3 z-20 rounded-xl border border-brand/35 bg-[#0b0d10]/90 px-4 py-2.5 shadow-[0_0_24px_-6px_rgba(232,201,155,0.35)] backdrop-blur-md">
              <p className="flex items-center gap-1.5 text-xs font-semibold text-white">
                <span className="size-1.5 rounded-full bg-gold pulse-dot" />
                ⚡ Instant Routing
              </p>
              <p className="text-[11px] text-muted">Best path across pools</p>
            </div>
            <div className="absolute right-8 top-1/4 z-20 rounded-xl border border-brand/35 bg-[#0b0d10]/90 px-4 py-2.5 shadow-[0_0_24px_-6px_rgba(232,201,155,0.35)] backdrop-blur-md">
              <p className="flex items-center gap-1.5 text-xs font-semibold text-gold">
                <span className="size-1.5 rounded-full bg-gold pulse-dot" />
                ◈ Non-Custodial
              </p>
              <p className="text-[11px] text-muted">Keys stay in your wallet</p>
            </div>
            <div className="absolute bottom-8 right-10 z-20 rounded-xl border border-up/35 bg-[#0b0d10]/90 px-4 py-2.5 shadow-[0_0_24px_-6px_rgba(46,229,157,0.32)] backdrop-blur-md">
              <p className="flex items-center gap-1.5 text-xs font-semibold text-up">
                <span className="size-1.5 rounded-full bg-up pulse-dot" />
                ✓ Locked LP Launch
              </p>
              <p className="text-[11px] text-muted">Rug-pull protected pools</p>
            </div>
          </div>
        </div>

        <div className="grid gap-6 md:grid-cols-3">
          <div>
            <h3 className="text-base font-semibold text-white">Transparent 0.30% Pricing</h3>
            <p className="mt-2 text-sm leading-relaxed text-muted">
              Every quote comes straight from on-chain pool reserves with real slippage limits and zero hidden spreads.
            </p>
          </div>
          <div>
            <h3 className="text-base font-semibold text-white">Built-in Risk Signals</h3>
            <p className="mt-2 text-sm leading-relaxed text-muted">
              Unverified or admin-flagged tokens display unmistakable warnings before you confirm a single transaction.
            </p>
          </div>
          <div>
            <h3 className="text-base font-semibold text-white">Modular Automation</h3>
            <p className="mt-2 text-sm leading-relaxed text-muted">
              On-chain escrowed limit orders and recurring DCA vaults execute automatically via decentralized keeper logic.
            </p>
          </div>
        </div>
      </section>

      {/* 6. ALPHAX-STYLE 3-STEP ONBOARDING */}
      <section aria-labelledby="how-h" className="grid items-center gap-10 lg:grid-cols-[0.95fr_1.05fr]">
        <div className="relative overflow-hidden rounded-2xl border border-brand/15 bg-[#050608] p-4 sm:p-6">
          <h2 id="how-h" className="mb-6 text-3xl font-bold tracking-tight text-white sm:text-4xl lg:hidden">
            Start your crypto journey with ease
          </h2>

          {/* Volumetric pulsing glow behind the central glowing coin */}
          <div
            className="glow-pulse pointer-events-none absolute left-1/2 top-1/2 size-64 -translate-x-1/2 -translate-y-1/2 rounded-full blur-3xl sm:size-80"
            style={{ background: "radial-gradient(circle, rgba(125,211,252,0.28) 0%, rgba(243,214,173,0.26) 44%, transparent 74%)" }}
            aria-hidden
          />

          {/* Diagonal light sheen sweeping across the coin stack */}
          <div
            className="cpu-sheen pointer-events-none absolute inset-y-0 left-0 w-1/2"
            style={{ background: "linear-gradient(90deg, transparent, rgba(243,214,173,0.22), transparent)" }}
            aria-hidden
          />

          {/* Animated twinkling starlight sparkles around the glowing coin */}
          <div className="pointer-events-none absolute inset-0 z-20" aria-hidden>
            <span className="twinkle absolute left-[42%] top-[24%] text-base text-gold">✦</span>
            <span className="twinkle absolute left-[62%] top-[32%] text-xs text-sky-300" style={{ animationDelay: "0.7s" }}>✦</span>
            <span className="twinkle absolute left-[36%] top-[62%] text-sm text-sky-200" style={{ animationDelay: "1.3s" }}>✦</span>
            <span className="twinkle absolute left-[60%] top-[68%] text-base text-gold" style={{ animationDelay: "1.9s" }}>✦</span>
          </div>

          <img
            src="/images/onboarding-coins.jpg"
            alt="Obsidian crypto tokens"
            className="coins-float relative z-10 mx-auto h-auto w-full max-w-md rounded-2xl object-cover mix-blend-lighten"
            style={{
              maskImage: "radial-gradient(ellipse 88% 88% at 50% 50%, black 60%, transparent 100%)",
              WebkitMaskImage: "radial-gradient(ellipse 88% 88% at 50% 50%, black 60%, transparent 100%)",
              filter: "drop-shadow(0 0 38px rgba(232,201,155,0.26)) drop-shadow(0 0 22px rgba(56,189,248,0.22))",
            }}
          />
        </div>

        <div>
          <h2 className="mb-8 hidden text-3xl font-bold tracking-tight text-white sm:text-4xl lg:block">
            Start your crypto journey with ease
          </h2>
          <ol className="space-y-6">
            {STEPS.map((x) => (
              <li key={x.n} className="flex gap-4 border-b border-line pb-6 last:border-b-0 last:pb-0" data-testid="landing-step">
                <span className="font-mono text-xs font-bold tracking-widest text-gold">{x.n}</span>
                <div>
                  <h3 className="text-lg font-semibold text-white">{x.title}</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-muted">{x.text}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* 7. MONOCHROME ECOSYSTEM MARQUEE */}
      <section aria-label="Built with" className="relative overflow-hidden border-y border-line py-5">
        <div className="pointer-events-none absolute inset-y-0 left-0 z-10 w-20 bg-gradient-to-r from-bg to-transparent" />
        <div className="pointer-events-none absolute inset-y-0 right-0 z-10 w-20 bg-gradient-to-l from-bg to-transparent" />
        <div className="marquee-track flex w-max items-center gap-12 whitespace-nowrap text-xs font-bold tracking-[0.22em] text-white/35">
          {[...ECOSYSTEM_LOGOS, ...ECOSYSTEM_LOGOS].map((name, i) => (
            <span key={`${name}-${i}`}>{name}</span>
          ))}
        </div>
      </section>

      {/* 8. CLOSING CALL TO ACTION */}
      <section
        className="relative overflow-hidden rounded-2xl border border-brand/25 px-6 py-16 text-center sm:px-10"
        style={{
          background:
            "radial-gradient(600px 260px at 50% 0%, rgba(232,201,155,0.14), transparent 70%), linear-gradient(180deg, #0b0c10, #060709)",
        }}
        data-testid="landing-cta"
      >
        <h2 className="text-3xl font-bold tracking-tight text-white sm:text-4xl">
          Ready to trade on <span className="text-gradient">{APP_NAME}</span>?
        </h2>
        <p className="mx-auto mt-3 max-w-xl text-sm text-muted sm:text-base">
          Connect your wallet, claim free test tokens, and execute your first swap in under a minute.
        </p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <Link href="/swap" className="btn-primary !px-8 !py-3 text-base" data-testid="landing-cta-launch">
            Launch app
          </Link>
          <Link href="/launch" className="btn-secondary !px-6 !py-3 text-base">
            Launch a token
          </Link>
        </div>
      </section>
    </div>
  );
}
