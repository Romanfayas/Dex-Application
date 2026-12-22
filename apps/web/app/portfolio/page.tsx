"use client";

import { useConnectModal } from "@rainbow-me/rainbowkit";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useMemo } from "react";
import { useAccount } from "wagmi";
import { RiskBadge } from "@/components/tokens/Risk";
import { EmptyState, PairIcons, Skeleton, StatCard, TokenIcon } from "@/components/ui";
import { useBalances } from "@/hooks/useBalances";
import { useMounted } from "@/hooks/useMounted";
import { useTokenStats } from "@/hooks/useTokenStats";
import { api } from "@/lib/api";
import { cn, formatAmount, fmtUsd, timeAgo } from "@/lib/format";
import { buildPortfolio } from "@/lib/portfolio";
import { FARMS_ENABLED } from "@/lib/config";
import { useTokenList } from "@/hooks/useTokenList";
import { wrapped } from "@/lib/tokens";

export default function PortfolioPage() {
  const mounted = useMounted();
  const { address, isConnected } = useAccount();
  const { openConnectModal } = useConnectModal();
  const TOKENS = useTokenList();
  const { balanceOf, isLoading: balLoading } = useBalances();
  const { priceOf, byAddr, isLoading: statsLoading } = useTokenStats();
  const positions = useQuery({ queryKey: ["positions", address], queryFn: () => api.positions(address!), enabled: !!address, refetchInterval: 20_000 });
  const history = useQuery({ queryKey: ["history", address], queryFn: () => api.history(address!), enabled: !!address, refetchInterval: 20_000 });

  const farms = useQuery({ queryKey: ["farms", address], queryFn: () => api.farms(address!), enabled: !!address && FARMS_ENABLED, refetchInterval: 20_000 });
  const myFarms = (farms.data?.farms ?? []).filter((f) => f.user && f.user.staked !== "0");
  const farmStakedUsd = myFarms.reduce((s, f) => s + (f.user?.stakedUsd ?? 0), 0);
  const farmPendingUsd = myFarms.reduce((s, f) => s + (f.user?.pendingUsd ?? 0), 0);
  const p = useMemo(() => buildPortfolio(TOKENS, balanceOf, priceOf, positions.data ?? [], farmStakedUsd), [TOKENS, balanceOf, priceOf, positions.data, farmStakedUsd]);
  const swaps = (history.data ?? []).filter((h) => h.type === "swap");
  const swapVolume = swaps.reduce((s, h) => s + h.usd, 0);
  const loading = balLoading || statsLoading || positions.isLoading || (FARMS_ENABLED && farms.isLoading);

  if (!mounted) return <Skeleton className="h-64" />;
  if (!isConnected) return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div><h1 className="text-3xl font-bold tracking-tight">Portfolio</h1></div>
      <div className="card"><EmptyState title="Connect your wallet" hint="See your balances, liquidity positions and allocation in one place." action={<button className="btn-primary mt-2" onClick={() => openConnectModal?.()}>Connect wallet</button>} /></div>
    </div>
  );

  return (
    <div className="space-y-8" data-testid="portfolio" data-ready={String(!loading && !history.isLoading)}>
      <div><h1 className="text-3xl font-bold tracking-tight">Portfolio</h1><p className="mt-1 text-sm text-muted">Everything you hold on this network, valued in USD.</p></div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Net worth" value={<span data-testid="pf-total" data-value={p.totalUsd}>{fmtUsd(p.totalUsd)}</span>} loading={loading} />
        <StatCard label="Wallet" value={<span data-testid="pf-wallet" data-value={p.walletUsd}>{fmtUsd(p.walletUsd)}</span>} sub={`${p.holdings.length} tokens`} loading={loading} />
        <StatCard label="Liquidity positions" value={<span data-testid="pf-lp" data-value={p.lpUsd}>{fmtUsd(p.lpUsd)}</span>} sub={<span data-testid="pf-farm" data-value={p.farmUsd} data-pending={farmPendingUsd}>{`${positions.data?.length ?? 0} pools`}{p.farmUsd > 0 ? ` · ${fmtUsd(p.farmUsd)} staked in farms` : ""}</span>} loading={loading} />
        <StatCard label="Swap volume" value={<span data-testid="pf-volume" data-value={swapVolume}>{fmtUsd(swapVolume)}</span>} sub={`${swaps.length} swaps`} loading={history.isLoading} />
      </div>

      <section className="card p-5">
        <h2 className="mb-3 font-semibold">Allocation</h2>
        {p.totalUsd > 0 ? (
          <>
            <div className="flex h-4 overflow-hidden rounded-full bg-white/5" data-testid="alloc-bar" role="img" aria-label="Portfolio allocation">
              {p.holdings.map((h) => <div key={h.token.symbol} style={{ width: `${h.share * 100}%`, background: h.token.color ?? "#7c5cff" }} title={`${h.token.symbol} ${(h.share * 100).toFixed(1)}%`} />)}
              {p.lpShare > 0 && <div style={{ width: `${p.lpShare * 100}%` }} className="bg-gradient-to-r from-brand to-brand-2" title={`Liquidity ${(p.lpShare * 100).toFixed(1)}%`} />}
              {p.farmShare > 0 && <div style={{ width: `${p.farmShare * 100}%` }} className="bg-up" title={`Farming ${(p.farmShare * 100).toFixed(1)}%`} />}
            </div>
            <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted">
              {p.holdings.slice(0, 6).map((h) => <li key={h.token.symbol} className="flex items-center gap-1.5"><span className="size-2 rounded-full" style={{ background: h.token.color ?? "#7c5cff" }} />{h.token.symbol} {(h.share * 100).toFixed(1)}%</li>)}
              {p.lpShare > 0 && <li className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-brand" />Liquidity {(p.lpShare * 100).toFixed(1)}%</li>}
              {p.farmShare > 0 && <li className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-up" />Farming {(p.farmShare * 100).toFixed(1)}%</li>}
            </ul>
          </>
        ) : <p className="py-6 text-center text-sm text-muted">Nothing here yet. <Link href="/faucet" className="text-brand hover:underline">Get test tokens</Link> to start.</p>}
      </section>

      <section>
        <h2 className="mb-3 text-lg font-semibold">Tokens</h2>
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[560px]" data-testid="holdings-table">
            <thead className="border-b border-line"><tr><th className="th">Token</th><th className="th text-right">Balance</th><th className="th text-right">Price</th><th className="th text-right">Value</th><th className="th text-right">Share</th></tr></thead>
            <tbody className="divide-y divide-line">
              {p.holdings.map((h) => {
                const stats = byAddr.get(wrapped(h.token).toLowerCase());
                return (
                  <tr key={h.token.symbol} className="hover:bg-white/3" data-testid="holding-row" data-symbol={h.token.symbol} data-value={h.valueUsd}>
                    <td className="td"><Link href={`/tokens/${wrapped(h.token)}`} className="flex items-center gap-3 hover:opacity-80"><TokenIcon token={h.token} size={28} /><span className="font-semibold">{h.token.symbol}</span><RiskBadge risk={stats?.risk} /></Link></td>
                    <td className="td tabular text-right">{formatAmount(h.balance, h.token.decimals)}</td>
                    <td className="td tabular text-right text-muted">{fmtUsd(h.priceUsd)}</td>
                    <td className="td tabular text-right font-medium">{fmtUsd(h.valueUsd)}</td>
                    <td className="td tabular text-right text-muted">{(h.share * 100).toFixed(1)}%</td>
                  </tr>
                );
              })}
              {!loading && p.holdings.length === 0 && <tr><td colSpan={5} className="td text-center text-muted">No token balances.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <div className="mb-3 flex items-center justify-between"><h2 className="text-lg font-semibold">Liquidity positions</h2><Link href="/liquidity" className="text-sm text-brand hover:underline">Manage →</Link></div>
        <div className="card divide-y divide-line">
          {(positions.data ?? []).map((pos) => (
            <div key={pos.pool} className="flex items-center gap-4 px-5 py-4" data-testid="pf-position">
              <PairIcons a={pos.token0} b={pos.token1} size={28} />
              <div className="min-w-0 flex-1"><p className="font-semibold">{pos.token0.symbol} / {pos.token1.symbol}</p><p className="text-xs text-muted">{(pos.share * 100).toFixed(4)}% of pool</p></div>
              <p className="tabular font-semibold">{fmtUsd(pos.valueUsd)}</p>
            </div>
          ))}
          {!positions.isLoading && !positions.data?.length && <p className="px-5 py-6 text-center text-sm text-muted">No liquidity positions.</p>}
        </div>
      </section>

      {myFarms.length > 0 && (
        <section>
          <div className="mb-3 flex items-center justify-between"><h2 className="text-lg font-semibold">Farming</h2><Link href="/farms" className="text-sm text-brand hover:underline">Manage →</Link></div>
          <div className="card divide-y divide-line">
            {myFarms.map((f) => (
              <div key={f.pid} className="flex items-center gap-4 px-5 py-4" data-testid="pf-farm-row" data-pid={f.pid}>
                {f.kind === "lp" ? <PairIcons a={f.token0 ?? undefined} b={f.token1 ?? undefined} size={28} /> : <TokenIcon token={f.token ?? undefined} size={28} />}
                <div className="min-w-0 flex-1"><p className="font-semibold">{f.kind === "lp" ? `${f.token0?.symbol} / ${f.token1?.symbol}` : f.token?.symbol}</p><p className="text-xs text-muted">{f.apr.toFixed(1)}% APR · pending {fmtUsd(f.user!.pendingUsd)}</p></div>
                <p className="tabular font-semibold">{fmtUsd(f.user!.stakedUsd)}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      <section>
        <div className="mb-3 flex items-center justify-between"><h2 className="text-lg font-semibold">Recent activity</h2><Link href="/history" className="text-sm text-brand hover:underline">All history →</Link></div>
        <ul className="card divide-y divide-line" data-testid="pf-activity">
          {(history.data ?? []).slice(0, 5).map((it) => (
            <li key={it.txHash + it.type} className="flex items-center justify-between gap-3 px-5 py-3 text-sm">
              <span className="flex items-center gap-2"><span className={cn("rounded-md px-1.5 py-0.5 text-[10px] font-semibold uppercase", it.type === "swap" ? "bg-brand/15 text-brand" : it.type === "add" ? "bg-up/15 text-up" : "bg-down/15 text-down")}>{it.type}</span>
                {it.type === "swap" ? `${it.tokenIn.symbol} → ${it.tokenOut.symbol}` : `${it.token0.symbol} / ${it.token1.symbol}`}</span>
              <span className="tabular text-muted">{fmtUsd(it.usd)} · {timeAgo(it.time)}</span>
            </li>
          ))}
          {!history.isLoading && !history.data?.length && <li className="px-5 py-6 text-center text-sm text-muted">No activity yet.</li>}
        </ul>
      </section>
    </div>
  );
}
