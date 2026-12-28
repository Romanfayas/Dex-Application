"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { api } from "@/lib/api";
import { APP_NAME, IS_MAINNET, net } from "@/lib/config";
import { fmtUsd } from "@/lib/format";

export function TestnetBanner() {
  const stats = useQuery({ queryKey: ["stats"], queryFn: api.stats, retry: 0, staleTime: 30_000 });
  const tvl = stats.data?.tvlUsd;
  if (IS_MAINNET) return null;     // the demo banner only belongs on test networks

  return (
    <div
      className="relative overflow-hidden border-b border-brand/25 bg-gradient-to-r from-[#090807] via-[#1c160f] to-[#090807] px-4 py-2 text-center text-xs text-white/90"
      data-testid="testnet-banner"
    >
      {/* Subtle champagne shimmer line across bottom edge */}
      <div
        className="pointer-events-none absolute inset-x-0 bottom-0 h-px opacity-70"
        style={{ background: "linear-gradient(90deg, transparent, #e8c99b 50%, transparent)" }}
      />
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-center gap-x-3 gap-y-1">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-brand/40 bg-brand/12 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-gold">
          <span className="size-1.5 rounded-full bg-gold pulse-dot" />
          {net.shortName}
        </span>
        <span className="text-white/80">
          {APP_NAME} demo · tokens have no real value
          {tvl ? <span className="hidden text-gold/80 sm:inline"> · {fmtUsd(tvl, true)} TVL active</span> : null}
        </span>
        <Link
          href="/farms"
          className="inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-[#f7e2c4] to-[#d9aa70] px-3 py-0.5 text-[11px] font-bold text-[#090806] transition hover:brightness-110"
        >
          Earn NOVA rewards →
        </Link>
      </div>
    </div>
  );
}
