"use client";

import { useConnectModal } from "@rainbow-me/rainbowkit";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { useAccount } from "wagmi";
import { AddLiquidityCard } from "@/components/liquidity/AddLiquidityCard";
import { RemoveLiquidityModal } from "@/components/liquidity/RemoveLiquidityModal";
import { EmptyState, PairIcons, Skeleton } from "@/components/ui";
import { useMounted } from "@/hooks/useMounted";
import { api } from "@/lib/api";
import { formatAmount, fmtUsd } from "@/lib/format";
import type { Position } from "@/lib/types";

function LiquidityInner() {
  const sp = useSearchParams();
  const mounted = useMounted();
  const { address, isConnected } = useAccount();
  const { openConnectModal } = useConnectModal();
  const [removing, setRemoving] = useState<Position | null>(null);
  const q = useQuery({ queryKey: ["positions", address], queryFn: () => api.positions(address!), enabled: !!address, refetchInterval: 15_000 });
  const total = q.data?.reduce((s, p) => s + p.valueUsd, 0) ?? 0;

  return (
    <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_460px]">
      <section className="order-2 space-y-4 lg:order-1">
        <div className="flex items-end justify-between">
          <div><h1 className="text-3xl font-bold tracking-tight">Liquidity</h1><p className="mt-1 text-sm text-muted">Your positions and earned fees.</p></div>
          {q.data && q.data.length > 0 && <p className="text-right"><span className="label">Total value</span><span className="tabular block text-2xl font-semibold">{fmtUsd(total)}</span></p>}
        </div>

        {!mounted ? <Skeleton className="h-40" /> : !isConnected ? (
          <div className="card"><EmptyState title="Connect your wallet" hint="Connect to view and manage your liquidity positions." action={<button className="btn-primary mt-2" onClick={() => openConnectModal?.()}>Connect wallet</button>} /></div>
        ) : q.isLoading ? <Skeleton className="h-40" /> : q.data?.length ? (
          <ul className="space-y-3" data-testid="positions">
            {q.data.map((p) => (
              <li key={p.pool} className="card p-5" data-testid="position">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <Link href={`/pools/${p.pool}`} className="flex items-center gap-3 hover:opacity-80"><PairIcons a={p.token0} b={p.token1} size={36} /><span className="text-lg font-semibold">{p.token0.symbol} / {p.token1.symbol}</span><span className="chip">0.30%</span></Link>
                  <div className="flex gap-2">
                    <Link href={`/liquidity?a=${p.token0.symbol}&b=${p.token1.symbol}`} className="btn-secondary !py-2">Add</Link>
                    <button className="btn-secondary !py-2" onClick={() => setRemoving(p)} data-testid="remove-btn">Remove</button>
                  </div>
                </div>
                <dl className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                  <div><dt className="label">Value</dt><dd className="tabular mt-1 text-base font-semibold">{fmtUsd(p.valueUsd)}</dd></div>
                  <div><dt className="label">Pool share</dt><dd className="tabular mt-1 text-base font-semibold">{p.share < 0.0001 ? "<0.01" : (p.share * 100).toFixed(2)}%</dd></div>
                  <div><dt className="label">{p.token0.symbol}</dt><dd className="tabular mt-1 text-base">{formatAmount(BigInt(p.amount0), p.token0.decimals)}</dd></div>
                  <div><dt className="label">{p.token1.symbol}</dt><dd className="tabular mt-1 text-base">{formatAmount(BigInt(p.amount1), p.token1.decimals)}</dd></div>
                </dl>
              </li>
            ))}
          </ul>
        ) : (
          <div className="card" data-testid="no-positions"><EmptyState title="No liquidity positions" hint="Add liquidity to a pool to start earning trading fees. Positions appear here within a few seconds." /></div>
        )}
      </section>
      <div className="order-1 lg:order-2"><AddLiquidityCard initialA={sp.get("a")} initialB={sp.get("b")} /></div>
      <RemoveLiquidityModal position={removing} onClose={() => setRemoving(null)} />
    </div>
  );
}

export default function LiquidityPage() {
  return <Suspense fallback={<Skeleton className="h-96" />}><LiquidityInner /></Suspense>;
}
