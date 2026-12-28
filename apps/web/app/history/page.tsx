"use client";

import { useConnectModal } from "@rainbow-me/rainbowkit";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useAccount } from "wagmi";
import { EmptyState, ErrorBox, PairIcons, Skeleton, TokenIcon } from "@/components/ui";
import { useMounted } from "@/hooks/useMounted";
import { api } from "@/lib/api";
import { txUrl } from "@/lib/config";
import { cn, formatAmount, fmtUsd, shortAddr, timeAgo } from "@/lib/format";
import type { HistoryItem } from "@/lib/types";

const big = (v: string) => BigInt(v.split(".")[0] || "0");

function Item({ it }: { it: HistoryItem }) {
  const link = txUrl(it.txHash);
  return (
    <li className="flex flex-wrap items-center gap-4 px-5 py-4 transition hover:bg-white/3" data-testid="history-item" data-type={it.type}>
      <span className={cn("grid size-10 shrink-0 place-items-center rounded-xl text-lg", it.type === "swap" ? "bg-brand/15 text-brand" : it.type === "add" ? "bg-up/15 text-up" : "bg-down/15 text-down")}>{it.type === "swap" ? "⇄" : it.type === "add" ? "+" : "−"}</span>
      <div className="min-w-0 flex-1">
        {it.type === "swap" ? (
          <>
            <p className="flex flex-wrap items-center gap-2 font-semibold"><TokenIcon token={it.tokenIn} size={20} />{formatAmount(big(it.amountIn), it.tokenIn.decimals)} {it.tokenIn.symbol}<span className="text-faint">→</span><TokenIcon token={it.tokenOut} size={20} />{formatAmount(big(it.amountOut), it.tokenOut.decimals)} {it.tokenOut.symbol}</p>
            <p className="mt-0.5 text-xs text-muted">Swap{it.hops > 1 ? ` · ${it.hops} hops` : ""} · {fmtUsd(it.usd)}</p>
          </>
        ) : (
          <>
            <p className="flex flex-wrap items-center gap-2 font-semibold"><PairIcons a={it.token0} b={it.token1} size={22} />{it.type === "add" ? "Added" : "Removed"} {formatAmount(big(it.amount0), it.token0.decimals)} {it.token0.symbol} + {formatAmount(big(it.amount1), it.token1.decimals)} {it.token1.symbol}</p>
            <p className="mt-0.5 text-xs text-muted">{it.type === "add" ? "Add liquidity" : "Remove liquidity"} · {fmtUsd(it.usd)}</p>
          </>
        )}
      </div>
      <div className="text-right text-xs text-muted">
        <p>{timeAgo(it.time)}</p>
        {link ? <a className="text-brand-2 hover:underline" href={link} target="_blank" rel="noreferrer">{shortAddr(it.txHash)} ↗</a> : <p className="font-mono text-faint">{shortAddr(it.txHash)}</p>}
      </div>
    </li>
  );
}

export default function HistoryPage() {
  const mounted = useMounted();
  const { address, isConnected } = useAccount();
  const { openConnectModal } = useConnectModal();
  const q = useQuery({ queryKey: ["history", address], queryFn: () => api.history(address!), enabled: !!address, refetchInterval: 10_000 });

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div><h1 className="text-3xl font-bold tracking-tight">History</h1><p className="mt-1 text-sm text-muted">Your swaps and liquidity activity.</p></div>
      <div className="card overflow-hidden">
        {!mounted ? <div className="p-5"><Skeleton className="h-16" /></div> : !isConnected ? (
          <EmptyState title="Connect your wallet" hint="Your transaction history will appear here." action={<button className="btn-primary mt-2" onClick={() => openConnectModal?.()}>Connect wallet</button>} />
        ) : q.isLoading ? <div className="space-y-3 p-5"><Skeleton className="h-14" /><Skeleton className="h-14" /><Skeleton className="h-14" /></div>
        : q.isError ? <div className="p-5"><ErrorBox message="Could not load history." onRetry={() => q.refetch()} /></div>
        : q.data?.length ? <ul className="divide-y divide-line" data-testid="history-list">{q.data.map((it) => <Item key={it.txHash + it.type} it={it} />)}</ul>
        : <EmptyState title="No activity yet" hint="Make your first swap and it will show up here within a few seconds." action={<Link href="/swap" className="btn-primary mt-2">Go to swap</Link>} />}
      </div>
    </div>
  );
}
