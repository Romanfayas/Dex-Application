"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { PairIcons, Skeleton } from "@/components/ui";
import { api } from "@/lib/api";
import { APP_NAME, NETWORK } from "@/lib/config";
import { fmtUsd } from "@/lib/format";

const FEATURES = [
  { href: "/swap", icon: "⇄", title: "Best-route swaps", text: "Trade any pair in seconds. The router finds the cheapest path, even across several pools, and protects you with slippage limits." },
  { href: "/swap", icon: "◷", title: "Limit orders & recurring buys", text: "Set the price you want, or buy a little on a schedule. Your tokens stay in the contract until the order fills, and you can cancel any time." },
  { href: "/liquidity", icon: "◐", title: "Earn from liquidity", text: "Add tokens to a pool and earn a share of the 0.3% fee on every trade. Withdraw whenever you like." },
  { href: "/farms", icon: "❖", title: "Yield farms", text: "Stake your pool tokens to earn NOVA rewards on top of trading fees, with the APR shown before you commit." },
  { href: "/launch", icon: "✦", title: "Token launchpad", text: "Create a token and its trading pool in one transaction. Supply is fixed, there is no owner, and the liquidity is locked." },
  { href: "/portfolio", icon: "◧", title: "Portfolio & analytics", text: "See your net worth, positions and history in one place, and explore volume, liquidity and prices across the exchange." },
];

const STEPS = [
  { n: "1", title: "Connect a wallet", text: "Use MetaMask or any wallet. You stay in control of your keys; we never hold your funds." },
  { n: "2", title: "Get test tokens", text: "Claim free test tokens from the faucet. Nothing here costs real money." },
  { n: "3", title: "Trade, earn, launch", text: "Swap, add liquidity, stake in a farm or launch your own token, all from your wallet." },
];

const TRUST = [
  { title: "Non-custodial", text: "Every action is a transaction you sign. Funds never sit with us." },
  { title: "Transparent fees", text: "A flat 0.3% per swap, paid to liquidity providers. No hidden charges." },
  { title: "Risk warnings", text: "Unknown or flagged tokens are marked clearly before you trade them." },
  { title: "Open pricing", text: "Prices come straight from pool reserves, and every number is traceable on-chain." },
];

function LiveMarkets() {
  const pools = useQuery({ queryKey: ["pools", "landing"], queryFn: () => api.pools({ limit: 100 }), staleTime: 30_000, retry: 0 });
  const top = [...(pools.data?.pools ?? [])].sort((a, b) => b.tvlUsd - a.tvlUsd).slice(0, 5);
  return (
    <div className="card overflow-hidden" data-testid="landing-markets">
      <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
        <p className="font-semibold">Live markets</p>
        <span className="chip !border-up/30 !bg-up/10 !text-up"><span className="size-1.5 rounded-full bg-up pulse-dot" />Live</span>
      </div>
      {pools.isLoading && <div className="space-y-3 p-5"><Skeleton className="h-10" /><Skeleton className="h-10" /><Skeleton className="h-10" /></div>}
      {pools.isError && <p className="px-5 py-8 text-center text-sm text-muted">Markets are loading slowly. Open the app to trade.</p>}
      <ul className="divide-y divide-line">
        {top.map((p) => (
          <li key={p.address}>
            <Link href={`/pools/${p.address}`} className="flex items-center gap-3 px-5 py-3.5 transition hover:bg-white/4" data-testid="landing-market-row">
              <PairIcons a={p.token0} b={p.token1} size={30} />
              <span className="font-medium">{p.token0.symbol} / {p.token1.symbol}</span>
              <span className="ml-auto text-right">
                <span className="tabular block text-sm">{fmtUsd(p.tvlUsd, true)} <span className="text-faint">TVL</span></span>
                <span className="tabular block text-xs text-muted">{fmtUsd(p.volume24hUsd, true)} 24h vol</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <Link href="/pools" className="block border-t border-line px-5 py-3 text-center text-sm font-medium text-brand hover:bg-white/4">See all pools →</Link>
    </div>
  );
}

export default function LandingPage() {
  const stats = useQuery({ queryKey: ["stats"], queryFn: api.stats, retry: 0 });
  const s = stats.data;
  const STATS = [
    { id: "tvl", label: "Total value locked", value: fmtUsd(s?.tvlUsd, true) },
    { id: "volume", label: "24h volume", value: fmtUsd(s?.volume24hUsd, true) },
    { id: "pools", label: "Trading pools", value: s?.poolCount ?? "-" },
    { id: "traders", label: "Traders", value: s?.traders ?? "-" },
  ];

  return (
    <div className="space-y-24 sm:space-y-28" data-testid="landing">
      {/* hero */}
      <section className="grid items-center gap-10 pt-2 lg:grid-cols-[1.1fr_0.9fr] lg:gap-14">
        <div>
          <p className="chip mb-5 !border-brand/30 !bg-brand/10 !text-brand">● Live on {NETWORK === "local" ? "a local test network" : "testnet"}</p>
          <h1 className="text-balance text-4xl font-bold leading-[1.08] tracking-tight sm:text-6xl" data-testid="landing-headline">
            Trade, earn and launch tokens <span className="text-gradient">on one exchange.</span>
          </h1>
          <p className="mt-5 max-w-xl text-lg text-muted">
            {APP_NAME} is a non-custodial decentralized exchange. Swap at the best price, earn fees and farm rewards, or launch your own token, straight from your wallet.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Link href="/swap" className="btn-primary !px-7 !py-3 text-base" data-testid="landing-launch-app">Launch app</Link>
            <Link href="/explore" className="btn-secondary !px-6 !py-3 text-base" data-testid="landing-explore">Explore markets</Link>
            <Link href="/faucet" className="px-2 text-sm font-medium text-muted hover:text-ink" data-testid="landing-faucet">Get free test tokens →</Link>
          </div>
        </div>
        <LiveMarkets />
      </section>

      {/* live numbers */}
      <section aria-label="Exchange statistics" className="grid grid-cols-2 gap-4 lg:grid-cols-4" data-testid="landing-stats">
        {STATS.map((x) => (
          <div key={x.id} className="card p-5 text-center">
            <p className="label">{x.label}</p>
            {stats.isLoading ? <Skeleton className="mx-auto mt-3 h-8 w-24" /> : <p className="tabular mt-2 text-2xl font-semibold tracking-tight sm:text-3xl" data-testid={`landing-stat-${x.id}`}>{x.value}</p>}
          </div>
        ))}
      </section>

      {/* features */}
      <section aria-labelledby="features-h">
        <div className="mx-auto mb-10 max-w-2xl text-center">
          <h2 id="features-h" className="text-3xl font-bold tracking-tight sm:text-4xl">Everything you need to trade on-chain</h2>
          <p className="mt-3 text-muted">One app for trading, earning and building, with the safety of a wallet you control.</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f) => (
            <Link key={f.title} href={f.href} className="card group p-6 transition hover:-translate-y-0.5 hover:border-brand/40" data-testid="landing-feature">
              <span className="grid size-11 place-items-center rounded-xl bg-gradient-to-br from-brand/25 to-brand-2/20 text-xl text-brand">{f.icon}</span>
              <h3 className="mt-4 text-lg font-semibold">{f.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted">{f.text}</p>
              <span className="mt-4 inline-block text-sm font-medium text-brand opacity-0 transition group-hover:opacity-100">Open →</span>
            </Link>
          ))}
        </div>
      </section>

      {/* how it works */}
      <section aria-labelledby="how-h">
        <h2 id="how-h" className="mb-10 text-center text-3xl font-bold tracking-tight sm:text-4xl">Start in three steps</h2>
        <ol className="grid gap-4 md:grid-cols-3">
          {STEPS.map((x) => (
            <li key={x.n} className="card relative p-6" data-testid="landing-step">
              <span className="grid size-9 place-items-center rounded-full bg-brand/15 text-sm font-bold text-brand">{x.n}</span>
              <h3 className="mt-4 text-lg font-semibold">{x.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted">{x.text}</p>
            </li>
          ))}
        </ol>
      </section>

      {/* trust */}
      <section aria-labelledby="trust-h" className="card px-6 py-10 sm:px-10">
        <h2 id="trust-h" className="mb-8 text-center text-2xl font-bold tracking-tight sm:text-3xl">Built to be trusted</h2>
        <div className="grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
          {TRUST.map((x) => (
            <div key={x.title}>
              <p className="flex items-center gap-2 font-semibold"><span className="text-up">✓</span>{x.title}</p>
              <p className="mt-2 text-sm leading-relaxed text-muted">{x.text}</p>
            </div>
          ))}
        </div>
      </section>

      {/* closing call to action */}
      <section className="relative overflow-hidden rounded-3xl border border-brand/30 bg-gradient-to-br from-brand/20 via-card to-brand-2/10 px-6 py-14 text-center sm:px-10" data-testid="landing-cta">
        <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">Ready to make your first trade?</h2>
        <p className="mx-auto mt-3 max-w-xl text-muted">Connect a wallet, claim free test tokens and swap in under a minute.</p>
        <div className="mt-7 flex flex-wrap justify-center gap-3">
          <Link href="/swap" className="btn-primary !px-8 !py-3 text-base" data-testid="landing-cta-launch">Launch app</Link>
          <Link href="/launch" className="btn-secondary !px-6 !py-3 text-base">Launch a token</Link>
        </div>
      </section>
    </div>
  );
}
