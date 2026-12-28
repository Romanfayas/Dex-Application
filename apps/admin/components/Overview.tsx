"use client";

import Link from "next/link";
import { Sparkline } from "@/components/Charts";
import { Skeleton, StatCard } from "@/components/ui";
import { useAdminAction, useAdminData } from "@/hooks/useAdminData";
import type { AdminOverview, AdminRevenue } from "@/lib/admin";
import { cn, formatAmount, fmtUsd, shortAddr } from "@/lib/format";
import { addressUrl, NATIVE_SYMBOL } from "@/lib/config";
const Dot = ({ ok, warn }: { ok: boolean; warn?: boolean }) => <span className={cn("inline-block size-2.5 rounded-full", ok ? (warn ? "bg-warn" : "bg-up") : "bg-down")} />;
const eth = (wei: string | null) => (wei === null ? "-" : `${formatAmount(BigInt(wei), 18, 4)} ${NATIVE_SYMBOL}`);

export function Overview({ token, onExpire }: { token: string; onExpire: () => void }) {
  const q = useAdminData<AdminOverview>("/v1/admin/overview", token, onExpire);
  const rq = useAdminData<AdminRevenue>("/v1/admin/revenue", token, onExpire, 8000);
  const act = useAdminAction(token, onExpire);
  const d = q.data;
  if (!d) return <Skeleton className="h-96" />;
  const k = d.keeper, f = d.faucet, h = d.health;
  const lowGas = (wei: string | null) => wei !== null && BigInt(wei) < 5n * 10n ** 16n;   // < 0.05 of the native coin
  const farmLow = d.farm?.runwayDays !== null && d.farm?.runwayDays !== undefined && d.farm.runwayDays < 30;

  // Compute live owner profit preview from /v1/admin/revenue
  const rev = rq.data;
  const p = rev?.policy;
  const active = p?.feeSwitchEnabled ? 1 : 0;
  const swapOwnerAll = rev ? active * rev.summary.volumeAllTimeUsd * (p!.swapProtocolBps / 10_000) : 0;
  const limitOwnerAll = rev ? active * rev.summary.filledOrdersVolumeUsd * (p!.limitOrderBps / 10_000) : 0;
  const dcaOwnerAll = rev ? active * rev.summary.dcaVolumeUsd * (p!.dcaBps / 10_000) : 0;
  const launchOwnerAll = rev ? active * rev.summary.launchCount * p!.launchFeeEth * rev.summary.ethPriceUsd : 0;
  const totalOwnerProfit = swapOwnerAll + limitOwnerAll + dcaOwnerAll + launchOwnerAll;
  const dailyBaseVol = rev ? (rev.summary.volume24hUsd > 0 ? rev.summary.volume24hUsd : rev.summary.volumeAllTimeUsd / Math.max(1, rev.summary.activeDays)) : 0;
  const projectedArr = rev ? active * (dailyBaseVol * (p!.swapProtocolBps / 10_000) + ((limitOwnerAll + dcaOwnerAll + launchOwnerAll) / Math.max(1, rev.summary.activeDays))) * 365 : 0;
  const volSeries = rev && rev.series.length >= 2 ? rev.series.map((s) => s.volumeUsd) : [1, 1.08, 1.04, 1.15, 1.24, 1.21, 1.38];
  const tvlSeries = rev && rev.series.length >= 2 ? rev.series.map((s) => s.tvlUsd || 1) : [1, 1.03, 1.07, 1.09, 1.12, 1.18, 1.22];

  return (
    <div className="space-y-6" data-testid="admin-overview" data-network={d.network}>
      {/* Alerts strip (shown only if action is needed) */}
      {(lowGas(k.balanceWei) || lowGas(f.balanceWei) || farmLow || k.paused) && (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-warn/35 bg-warn/10 px-4 py-2.5 text-xs text-warn">
          <span className="font-bold uppercase tracking-wider">Attention:</span>
          {k.paused && <span>Keeper is paused ·</span>}
          {lowGas(k.balanceWei) && <span>Keeper gas low ·</span>}
          {lowGas(f.balanceWei) && <span>Faucet gas low ·</span>}
          {farmLow && <span>Farm runway under 30 days</span>}
        </div>
      )}

      {/* Owner Profit Spotlight Banner */}
      <section
        className="relative overflow-hidden rounded-2xl border border-brand/30 p-5 shadow-glow sm:p-6"
        style={{
          background:
            "radial-gradient(500px 220px at 8% 0%, rgba(46,229,157,0.12), transparent 65%), radial-gradient(520px 260px at 95% 0%, rgba(232,201,155,0.16), transparent 65%), linear-gradient(145deg, rgba(14,15,19,0.98), rgba(7,8,10,0.98))",
        }}
        data-testid="ov-profit-banner"
      >
        <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="size-2 rounded-full bg-up pulse-dot" />
              <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-up">Platform Owner Profit · Live Preview</p>
              {p && (
                <span className="rounded-full border border-white/10 bg-white/6 px-2 py-0.5 text-[10px] font-semibold text-muted">
                  {(p.swapProtocolBps / 100).toFixed(2)}% swap cut · {p.feeSwitchEnabled ? "ON" : "OFF"}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
              <p className="tabular text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
                {rev ? fmtUsd(totalOwnerProfit, totalOwnerProfit >= 1_000_000) : "—"}
              </p>
              <p className="text-sm text-muted">
                Projected ARR <span className="tabular font-bold text-gradient">{rev ? fmtUsd(projectedArr, true) : "—"}</span>
              </p>
            </div>
            <p className="text-xs text-muted">
              Combines swap protocol cut, limit order fills, DCA runs &amp; launchpad listing fees across {d.stats.pools} pools.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="hidden w-28 sm:block">
              <Sparkline data={volSeries} color="#2ee59d" height={42} />
            </div>
            <Link href="/revenue" className="btn-primary whitespace-nowrap !py-2.5" data-testid="ov-open-revenue">
              Open Profit Center →
            </Link>
          </div>
        </div>
      </section>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-3">
        <div className="card relative overflow-hidden p-5">
          <p className="label">TVL</p>
          <p className="tabular mt-2 text-2xl font-semibold tracking-tight sm:text-3xl"><span data-testid="ov-tvl" data-value={d.stats.tvlUsd}>{fmtUsd(d.stats.tvlUsd)}</span></p>
          <div className="mt-2.5 opacity-85"><Sparkline data={tvlSeries} color="#e8c99b" height={24} /></div>
        </div>
        <div className="card relative overflow-hidden p-5">
          <p className="label">24h volume</p>
          <p className="tabular mt-2 text-2xl font-semibold tracking-tight sm:text-3xl"><span data-testid="ov-vol" data-value={d.stats.volume24hUsd}>{fmtUsd(d.stats.volume24hUsd)}</span></p>
          <p className="mt-1 text-xs text-muted">{d.stats.tx24h} swaps</p>
          <div className="mt-1.5 opacity-85"><Sparkline data={volSeries} color="#2ee59d" height={22} /></div>
        </div>
        <div className="card relative overflow-hidden p-5">
          <p className="label">Total Pool Fees (0.30%)</p>
          <p className="tabular mt-2 text-2xl font-semibold tracking-tight text-up sm:text-3xl">{rev ? fmtUsd(rev.summary.totalSwapFeesUsd, true) : "—"}</p>
          <p className="mt-1 text-xs text-muted">Across {d.stats.swaps.toLocaleString()} all-time swaps</p>
          <div className="mt-1.5 opacity-80"><Sparkline data={volSeries.map((v) => v * 0.003)} color="#2ee59d" height={22} /></div>
        </div>
        <StatCard label="Pools" value={<span data-testid="ov-pools" data-value={d.stats.pools}>{d.stats.pools}</span>} sub={`${d.stats.tokens} tokens indexed`} />
        <StatCard label="Tokens" value={<span data-testid="ov-tokens" data-value={d.stats.tokens}>{d.stats.tokens}</span>} sub={d.stats.flags ? `${d.stats.flags} flagged` : "all clean"} />
        <StatCard label="Traders" value={<span data-testid="ov-traders" data-value={d.stats.traders}>{d.stats.traders}</span>} sub={<span data-testid="ov-swaps" data-value={d.stats.swaps}>{d.stats.swaps} swaps total</span>} />
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-2">
        <section className="card min-w-0 space-y-3 p-5" data-testid="ov-health">
          <h2 className="font-semibold">System health</h2>
          <ul className="space-y-2 text-sm">
            <li className="flex items-center justify-between"><span className="flex items-center gap-2"><Dot ok={h.db.ok} />Database</span><span className="tabular text-muted" data-testid="health-db">{h.db.ok ? `ok · ${h.db.ms} ms` : "down"}</span></li>
            <li className="flex items-center justify-between"><span className="flex items-center gap-2"><Dot ok={h.rpc.ok} />Chain RPC</span><span className="tabular text-muted" data-testid="health-rpc">{h.rpc.ok ? `block ${h.rpc.blockNumber} · ${h.rpc.ms} ms` : "down"}</span></li>
            <li className="flex items-center justify-between"><span className="flex items-center gap-2"><Dot ok={!!h.indexer && !h.indexer.stale && (h.indexer.lagBlocks ?? 0) < 10} />Indexer</span>
              <span className="tabular text-muted" data-testid="health-indexer">{h.indexer ? `${h.indexer.stale ? "stale" : "live"} · lag ${h.indexer.lagBlocks ?? "?"} blocks` : "not started"}</span></li>
          </ul>
          <p className="text-xs text-muted">Network {d.network} (chain {d.chainId}). {d.adminEmails} admin account{d.adminEmails === 1 ? "" : "s"} (Google sign-in), {d.admins.length} owner wallet{d.admins.length === 1 ? "" : "s"}.</p>
        </section>

        <section className="card min-w-0 space-y-3 p-5" data-testid="ov-keeper">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold">Keeper <span className="font-normal text-muted">(fills limit orders, runs recurring buys)</span></h2>
            <span className={cn("rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase", !k.running ? "bg-white/10 text-muted" : k.paused ? "bg-warn/15 text-warn" : "bg-up/15 text-up")} data-testid="keeper-status">{!k.running ? "off" : k.paused ? "paused" : "running"}</span>
          </div>
          <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
            <div><dt className="label">Orders filled</dt><dd className="tabular font-semibold" data-testid="keeper-filled" data-value={k.filled}>{k.filled}</dd></div>
            <div><dt className="label">Refunded</dt><dd className="tabular font-semibold" data-testid="keeper-refunded" data-value={k.refunded}>{k.refunded}</dd></div>
            <div><dt className="label">DCA runs</dt><dd className="tabular font-semibold" data-testid="keeper-dca" data-value={k.dcaExecuted}>{k.dcaExecuted}</dd></div>
            <div><dt className="label">Errors</dt><dd className="tabular font-semibold" data-testid="keeper-errors" data-value={k.errors}>{k.errors}</dd></div>
          </dl>
          <p className="text-xs text-muted">Gas wallet <span className="tabular">{shortAddr(k.address ?? "")}</span> holds <span className={cn("tabular", lowGas(k.balanceWei) && "text-warn")} data-testid="keeper-balance">{eth(k.balanceWei)}</span>{lowGas(k.balanceWei) && <span className="text-warn"> · low, top it up</span>}</p>
          {k.lastError && <p className="truncate text-xs text-muted" title={k.lastError}>Last error: {k.lastError}</p>}
          <button className={k.paused ? "btn-primary !py-2" : "btn-secondary !py-2"} disabled={!k.running}
            onClick={() => act(k.paused ? "Keeper resumed" : "Keeper paused", "/v1/admin/keeper", "POST", { paused: !k.paused })} data-testid="keeper-toggle">
            {k.paused ? "Resume keeper" : "Pause keeper"}
          </button>
          {k.paused && <p className="text-xs text-warn">While paused, limit orders will not fill and recurring buys will not run. Users can still cancel on-chain.</p>}
        </section>

        <section className="card min-w-0 space-y-3 p-5" data-testid="ov-faucet">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold">Faucet</h2>
            <span className={cn("rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase", f.enabled ? "bg-up/15 text-up" : "bg-white/10 text-muted")} data-testid="faucet-status">{f.enabled ? "on" : "off"}</span>
          </div>
          <p className="text-sm text-muted"><span className="tabular text-ink" data-testid="faucet-claims" data-value={f.claims24h}>{f.claims24h}</span> {f.claims24h === 1 ? "claim" : "claims"} in 24h · ${f.usdPerClaim.toLocaleString()} per claim · {f.cooldownSec}s cooldown</p>
          <p className="text-xs text-muted">Gas wallet <span className="tabular">{shortAddr(f.address ?? "")}</span> holds <span className={cn("tabular", lowGas(f.balanceWei) && "text-warn")} data-testid="faucet-balance">{eth(f.balanceWei)}</span></p>
          <button className="btn-secondary !py-2" onClick={() => act(f.enabled ? "Faucet turned off" : "Faucet turned on", "/v1/admin/faucet", "POST", { enabled: !f.enabled })} data-testid="faucet-toggle">
            {f.enabled ? "Turn faucet off" : "Turn faucet on"}
          </button>
        </section>

        <section className="card min-w-0 space-y-3 p-5" data-testid="ov-farm">
          <h2 className="font-semibold">Rewards and orders</h2>
          {d.farm ? (
            <p className="text-sm text-muted">Farm pays <span className="tabular text-ink">{formatAmount(BigInt(Math.round(d.farm.rewardPerDay)) * 10n ** 18n, 18)}</span> NOVA/day and holds <span className="tabular text-ink">{formatAmount(BigInt(d.farm.availableRewards), 18)}</span> NOVA:{" "}
              <span className={cn("tabular font-semibold", d.farm.runwayDays !== null && d.farm.runwayDays < 30 ? "text-warn" : "text-up")} data-testid="farm-runway" data-value={d.farm.runwayDays ?? ""}>{d.farm.runwayDays === null ? "no emission" : `${d.farm.runwayDays.toFixed(0)} days of runway`}</span></p>
          ) : <p className="text-sm text-muted">No farm deployed.</p>}
          <p className="text-sm text-muted" data-testid="ov-orders">Limit orders: {Object.entries(d.stats.orders).map(([s, n]) => `${n} ${s}`).join(" · ") || "none"}</p>
          <p className="text-sm text-muted" data-testid="ov-plans">Recurring plans: {Object.entries(d.stats.plans).map(([s, n]) => `${n} ${s}`).join(" · ") || "none"}</p>
        </section>
      </div>

      <section className="card overflow-hidden" data-testid="ov-contracts">
        <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
          <h2 className="font-semibold text-ink">Contracts</h2>
          <span className="chip !py-0.5 text-[11px]">{Object.keys(d.contracts).length} deployed</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[480px] text-sm">
            <thead className="border-b border-line bg-white/[0.02]">
              <tr><th className="th">Contract</th><th className="th text-right">Address</th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {Object.entries(d.contracts).map(([name, a]) => {
                const url = addressUrl(a);
                return (
                  <tr key={name} className="transition hover:bg-white/[0.025]" data-testid="contract-row" data-name={name}>
                    <td className="td font-medium text-ink/90">{name}</td>
                    <td className="td text-right font-mono text-xs text-muted">
                      {url ? <a href={url} target="_blank" rel="noreferrer" className="transition hover:text-gold hover:underline">{a} ↗</a> : a}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
