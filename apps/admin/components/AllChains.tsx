"use client";

import { ChainBadge, Skeleton, chainMeta } from "@/components/ui";
import { useAdminData } from "@/hooks/useAdminData";
import { useSelectChain } from "@/hooks/useChain";
import type { AdminAllChains, AdminChainRow } from "@/lib/admin";
import { CHAINS, NETWORK } from "@/lib/config";
import { cn, formatAmount, fmtUsd } from "@/lib/format";

const LOW_GAS_WEI = 5n * 10n ** 16n; // < 0.05 native coin
const coin = (wei: string | null, sym: string) => (wei === null ? "-" : `${formatAmount(BigInt(wei), 18, 4)} ${sym}`);
const isLowGas = (wei: string | null) => wei !== null && BigInt(wei) < LOW_GAS_WEI;
const isRow = (c: AdminAllChains["chains"][number]): c is AdminChainRow => !("error" in c);

function StatusPill({ tone, label }: { tone: "up" | "warn" | "down" | "muted"; label: string }) {
  const styles = {
    up: "border-up/35 bg-up/15 text-up",
    warn: "border-warn/35 bg-warn/15 text-warn",
    down: "border-down/35 bg-down/15 text-down",
    muted: "border-line bg-white/[0.06] text-muted",
  }[tone];
  const dot = {
    up: "bg-up",
    warn: "bg-warn",
    down: "bg-down",
    muted: "bg-faint",
  }[tone];
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider", styles)}>
      <span className={cn("size-1.5 rounded-full", dot)} />
      {label}
    </span>
  );
}

function HealthRow({
  label,
  detail,
  tone,
  status,
}: {
  label: string;
  detail: string;
  tone: "up" | "warn" | "down" | "muted";
  status: string;
}) {
  return (
    <li className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.07] bg-white/[0.025] px-3 py-2 text-xs transition hover:bg-white/[0.045]">
      <div className="min-w-0">
        <span className="font-semibold text-ink">{label}</span>
        <span className="ml-2 truncate tabular text-muted">{detail}</span>
      </div>
      <StatusPill tone={tone} label={status} />
    </li>
  );
}

function ShareBar({ label, value, total, color }: { label: string; value: number; total: number; color: string }) {
  const pct = total > 0 ? Math.min(100, Math.max(0, (value / total) * 100)) : 0;
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-xs">
        <span className="text-muted">{label}</span>
        <span className="tabular font-semibold text-ink">{pct.toFixed(1)}%</span>
      </div>
      <div className="h-2 w-full overflow-hidden rounded-full bg-white/[0.07]">
        <div
          className="h-full rounded-full transition-all duration-500"
          style={{ width: `${Math.max(pct, value > 0 ? 3 : 0)}%`, background: `linear-gradient(90deg, ${color}, ${color}cc)` }}
        />
      </div>
    </div>
  );
}

/** The whole business at a glance: totals across every chain of the environment, then one card per chain. */
export function AllChains({ token, onExpire }: { token: string; onExpire: () => void }) {
  const q = useAdminData<AdminAllChains>("/v1/admin/chains", token, onExpire, 8000);
  const select = useSelectChain();
  const d = q.data;

  if (!d) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-36 rounded-2xl" />
        <div className="grid gap-4 lg:grid-cols-2">
          <Skeleton className="h-96 rounded-2xl" />
          <Skeleton className="h-96 rounded-2xl" />
        </div>
      </div>
    );
  }

  const t = d.totals;
  const activeRows = d.chains.filter(isRow);
  const healthyCount = activeRows.filter((c) => c.rpc.ok && (!c.indexer || !c.indexer.stale) && !isLowGas(c.keeper.balanceWei) && !c.keeper.paused).length;
  const attentionCount = activeRows.length - healthyCount;

  return (
    <div className="space-y-6" data-testid="admin-allchains" data-env={d.env}>
      {/* Environment hero summary */}
      <section
        className="relative overflow-hidden rounded-2xl border border-brand/25 p-5 shadow-glow sm:p-6"
        style={{
          background:
            "radial-gradient(520px 220px at 8% 0%, rgba(98,126,234,0.14), transparent 65%), radial-gradient(520px 240px at 94% 0%, rgba(243,186,47,0.12), transparent 65%), linear-gradient(145deg, rgba(16,18,24,0.98), rgba(9,10,14,0.98))",
        }}
      >
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-up/35 bg-up/15 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-up">
              <span className="size-2 rounded-full bg-up pulse-dot" />
              {d.env} · Live
            </span>
            <span className="text-xs text-muted">
              <span className="font-semibold text-ink">{activeRows.length}</span> active {activeRows.length === 1 ? "chain" : "chains"}
              {d.disabled.length > 0 && ` · ${d.disabled.length} disabled`}
            </span>
          </div>
          {attentionCount > 0 ? (
            <StatusPill tone="warn" label={`${attentionCount} need gas or attention`} />
          ) : (
            <StatusPill tone="up" label="All networks healthy" />
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-white/[0.09] bg-black/30 p-4 backdrop-blur-sm">
            <p className="label">Total value locked</p>
            <p className="tabular mt-2 text-2xl font-bold tracking-tight text-white sm:text-3xl">{fmtUsd(t.tvlUsd, true)}</p>
            <p className="mt-1 text-xs text-muted">{t.pools} pools across {d.chains.length} chains</p>
          </div>
          <div className="rounded-xl border border-white/[0.09] bg-black/30 p-4 backdrop-blur-sm">
            <p className="label">Volume 24h</p>
            <p className="tabular mt-2 text-2xl font-bold tracking-tight text-white sm:text-3xl">{fmtUsd(t.volume24hUsd, true)}</p>
            <p className="mt-1 text-xs text-muted">{t.tx24h.toLocaleString()} swaps today</p>
          </div>
          <div className="rounded-xl border border-up/20 bg-up/[0.06] p-4 backdrop-blur-sm">
            <p className="label !text-up/80">Swap fees 24h</p>
            <p className="tabular mt-2 text-2xl font-bold tracking-tight text-up sm:text-3xl">{fmtUsd(t.fees24hUsd)}</p>
            <p className="mt-1 text-xs text-muted">0.30% of 24h volume</p>
          </div>
          <div className="rounded-xl border border-brand/20 bg-brand/[0.06] p-4 backdrop-blur-sm">
            <p className="label !text-gold/80">All-time volume</p>
            <p className="tabular mt-2 text-2xl font-bold tracking-tight text-gradient sm:text-3xl">{fmtUsd(t.volumeTotalUsd, true)}</p>
            <p className="mt-1 text-xs text-muted">{t.swaps.toLocaleString()} swaps · {t.traders} traders</p>
          </div>
        </div>

        {/* Cross-chain distribution comparison bars */}
        {activeRows.length >= 2 && (t.tvlUsd > 0 || t.volume24hUsd > 0) && (
          <div className="mt-5 grid gap-4 border-t border-white/[0.08] pt-4 sm:grid-cols-2">
            {[
              { label: "TVL distribution", total: t.tvlUsd, get: (c: AdminChainRow) => c.tvlUsd },
              { label: "24h volume distribution", total: t.volume24hUsd, get: (c: AdminChainRow) => c.volume24hUsd },
            ].map((bar) => (
              <div key={bar.label} className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="font-semibold uppercase tracking-wider text-muted">{bar.label}</span>
                  <div className="flex flex-wrap items-center gap-3">
                    {activeRows.map((c) => {
                      const pct = bar.total > 0 ? (bar.get(c) / bar.total) * 100 : 0;
                      const m = chainMeta(c.id);
                      return (
                        <span key={c.id} className="inline-flex items-center gap-1.5 text-ink/90">
                          <span className="size-2 rounded-full" style={{ background: m.color }} />
                          <span className="font-medium">{c.name.replace(" Smart Chain Testnet", "").replace(" Smart Chain", "")}</span>
                          <span className="tabular text-muted">{pct.toFixed(0)}%</span>
                        </span>
                      );
                    })}
                  </div>
                </div>
                <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                  {activeRows.map((c) => {
                    const pct = bar.total > 0 ? (bar.get(c) / bar.total) * 100 : 0;
                    const m = chainMeta(c.id);
                    return (
                      <div
                        key={c.id}
                        title={`${c.name}: ${pct.toFixed(1)}%`}
                        className="h-full transition-all duration-500"
                        style={{ width: `${pct}%`, background: m.color }}
                      />
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Per-chain detailed cards */}
      <section className="grid gap-5 lg:grid-cols-2" data-testid="admin-chain-cards">
        {d.chains.map((c) => {
          if (!isRow(c)) {
            return (
              <div key={c.id} className="card border-down/35 bg-down/[0.06] p-5 text-sm" data-testid={`chain-card-${c.id}`}>
                <div className="flex items-center gap-3">
                  <ChainBadge id={c.id} size={36} />
                  <div>
                    <p className="font-semibold text-ink">{c.name}</p>
                    <p className="mt-0.5 text-xs text-down">{c.error}</p>
                  </div>
                </div>
              </div>
            );
          }

          const m = chainMeta(c.id);
          const isActive = c.id === NETWORK;
          const canOpen = CHAINS.some((x) => x.id === c.id);
          const keeperLow = isLowGas(c.keeper.balanceWei);
          const faucetLow = c.faucet.enabled && isLowGas(c.faucet.balanceWei);
          const indexerLag = c.indexer?.lagBlocks ?? 0;

          return (
            <article
              key={c.id}
              data-testid={`chain-card-${c.id}`}
              className={cn(
                "card relative overflow-hidden p-5 transition sm:p-6",
                isActive ? "ring-1" : "hover:border-line-2"
              )}
              style={{
                background: `radial-gradient(420px 180px at 0% 0%, ${m.glow}, transparent 62%), linear-gradient(180deg, rgba(18,20,27,0.96), rgba(11,13,17,0.98))`,
                borderColor: isActive ? `${m.color}66` : undefined,
                boxShadow: isActive ? `0 0 0 1px ${m.color}2e, 0 20px 50px -24px ${m.glow}` : undefined,
              }}
            >
              {/* Colored top accent line */}
              <div
                className="pointer-events-none absolute inset-x-0 top-0 h-[3px]"
                style={{ background: `linear-gradient(90deg, ${m.color}, ${m.color}33 65%, transparent)` }}
              />

              {/* Header */}
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3.5">
                  <ChainBadge id={c.id} size={42} />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="truncate text-lg font-bold tracking-tight text-white">{c.name}</h2>
                      {isActive && (
                        <span
                          className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider"
                          style={{ borderColor: `${m.color}55`, background: m.badgeBg, color: m.color }}
                        >
                          Viewing
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                      <span className="rounded-md border border-white/[0.08] bg-white/[0.04] px-1.5 py-0.5 font-mono text-ink/85">
                        ID {c.chainId}
                      </span>
                      <span className="rounded-md border border-white/[0.08] bg-white/[0.04] px-1.5 py-0.5 font-semibold text-ink/85">
                        {c.native}
                      </span>
                      {c.explorer && (
                        <a
                          href={c.explorer}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-0.5 px-1 text-muted transition hover:text-ink"
                        >
                          Explorer ↗
                        </a>
                      )}
                    </div>
                  </div>
                </div>

                <button
                  className={cn(
                    "shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold transition",
                    isActive ? "border border-up/35 bg-up/12 text-up cursor-default" : "btn-primary !px-3.5 !py-1.5 text-xs"
                  )}
                  disabled={isActive || !canOpen}
                  onClick={() => void select(c.id as typeof NETWORK)}
                  data-testid={`chain-open-${c.id}`}
                >
                  {isActive ? "● Active" : "Open →"}
                </button>
              </div>

              {/* Structured KPI tiles */}
              <dl className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                <div className="rounded-xl border border-white/[0.07] bg-white/[0.03] p-3">
                  <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted">TVL</dt>
                  <dd className="tabular mt-1 text-lg font-bold text-white">{fmtUsd(c.tvlUsd, true)}</dd>
                </div>
                <div className="rounded-xl border border-white/[0.07] bg-white/[0.03] p-3">
                  <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted">Volume 24h</dt>
                  <dd className="tabular mt-1 text-lg font-bold text-white">{fmtUsd(c.volume24hUsd, true)}</dd>
                </div>
                <div className="rounded-xl border border-up/20 bg-up/[0.05] p-3">
                  <dt className="text-[10px] font-semibold uppercase tracking-wider text-up/85">Fees 24h</dt>
                  <dd className="tabular mt-1 text-lg font-bold text-up">{fmtUsd(c.fees24hUsd)}</dd>
                </div>
                <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2.5">
                  <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted">Pools / Tokens</dt>
                  <dd className="tabular mt-0.5 text-sm font-semibold text-ink">{c.pools} <span className="text-faint">/</span> {c.tokens}</dd>
                </div>
                <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2.5">
                  <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted">Swaps</dt>
                  <dd className="tabular mt-0.5 text-sm font-semibold text-ink">{c.swaps.toLocaleString()}</dd>
                </div>
                <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2.5">
                  <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted">Traders</dt>
                  <dd className="tabular mt-0.5 text-sm font-semibold text-ink">{c.traders.toLocaleString()}</dd>
                </div>
              </dl>

              {/* Share of environment bars */}
              <div className="mt-4 grid grid-cols-2 gap-4 rounded-xl border border-white/[0.06] bg-black/25 p-3.5">
                <ShareBar label="Share of TVL" value={c.tvlUsd} total={t.tvlUsd} color={m.color} />
                <ShareBar label="Share of 24h vol" value={c.volume24hUsd} total={t.volume24hUsd} color="#2ee59d" />
              </div>

              {/* Service health rows */}
              <div className="mt-4 space-y-2 border-t border-white/[0.08] pt-4">
                <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted">Infrastructure health</p>
                <ul className="space-y-1.5">
                  <HealthRow
                    label="RPC"
                    detail={c.rpc.ok ? `block ${c.rpc.blockNumber?.toLocaleString()} · ${c.rpc.ms} ms` : "unreachable"}
                    tone={c.rpc.ok ? ((c.rpc.ms ?? 0) > 1000 ? "warn" : "up") : "down"}
                    status={c.rpc.ok ? "Online" : "Down"}
                  />
                  <HealthRow
                    label="Indexer"
                    detail={c.indexer ? `${c.indexer.lagBlocks ?? "?"} blocks behind` : "not started"}
                    tone={!c.indexer ? "muted" : c.indexer.stale ? "down" : indexerLag > 20 ? "warn" : "up"}
                    status={!c.indexer ? "Off" : c.indexer.stale ? "Stale" : indexerLag > 20 ? "Lagging" : "Live"}
                  />
                  <HealthRow
                    label="Keeper"
                    detail={`${coin(c.keeper.balanceWei, c.native)}${c.keeper.errors ? ` · ${c.keeper.errors} err` : ""}`}
                    tone={!c.keeper.running ? "muted" : c.keeper.paused || keeperLow ? "warn" : "up"}
                    status={!c.keeper.running ? "Off" : c.keeper.paused ? "Paused" : keeperLow ? "Low gas" : "Running"}
                  />
                  {c.faucet.enabled && (
                    <HealthRow
                      label="Faucet"
                      detail={`${coin(c.faucet.balanceWei, c.native)} · ${c.faucetClaims24h} claims today`}
                      tone={faucetLow ? "warn" : "up"}
                      status={faucetLow ? "Low gas" : "Active"}
                    />
                  )}
                </ul>
              </div>
            </article>
          );
        })}
      </section>

      {d.disabled.length > 0 && (
        <section className="card space-y-3 p-5" data-testid="admin-chains-disabled">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-semibold text-ink">Disabled networks</p>
            <StatusPill tone="muted" label={`${d.disabled.length} offline`} />
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {d.disabled.map((x) => (
              <div key={x.id} className="flex items-center gap-3 rounded-xl border border-line bg-white/[0.025] px-3.5 py-2.5 text-xs">
                <ChainBadge id={x.id} size={26} className="opacity-60" />
                <div className="min-w-0">
                  <p className="font-medium text-ink">{x.name}</p>
                  <p className="truncate text-muted">{x.reason ?? "Unavailable"}</p>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
