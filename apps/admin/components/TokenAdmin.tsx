"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Select, Skeleton, TokenIcon, type SelectOption } from "@/components/ui";
import { useAdminAction, useAdminData } from "@/hooks/useAdminData";
import type { AdminFlag } from "@/lib/admin";
import { api } from "@/lib/api";
import { USER_APP_URL } from "@/lib/config";
import { cn, colorFor, fmtUsd, shortAddr, timeAgo } from "@/lib/format";

export function TokenAdmin({ token, onExpire }: { token: string; onExpire: () => void }) {
  const flags = useAdminData<{ flags: AdminFlag[] }>("/v1/admin/flags", token, onExpire);
  const act = useAdminAction(token, onExpire);
  const tokens = useQuery({ queryKey: ["tokens"], queryFn: api.tokens });
  const launches = useQuery({ queryKey: ["launches", "all"], queryFn: () => api.launches(), refetchInterval: 10_000 });
  const [pick, setPick] = useState("");
  const [status, setStatus] = useState<"flagged" | "hidden">("flagged");
  const [reason, setReason] = useState("");
  const flagged = new Map((flags.data?.flags ?? []).map((f) => [f.token, f]));
  const submit = async (t: string, s = status, r = reason) => {
    const ok = await act("Token updated", "/v1/admin/flags", "POST", { token: t, status: s, reason: r });
    if (ok) { setPick(""); setReason(""); }
  };
  const candidates = (tokens.data ?? []).filter((t) => !t.isStable && !/^W(ETH|BNB)$/.test(t.symbol));

  const tokenOptions: SelectOption[] = candidates.map((t) => {
    const existing = flagged.get(t.address);
    return {
      value: t.address,
      label: t.symbol,
      description: t.name,
      searchText: `${t.symbol} ${t.name} ${t.address}`,
      icon: <TokenIcon token={{ symbol: t.symbol, color: t.color ?? colorFor(t.address) }} size={26} />,
      meta: existing ? (
        <span className={cn("rounded-md border px-1.5 py-0.5 text-[10px] font-bold uppercase", existing.status === "hidden" ? "border-line bg-white/10 text-muted" : "border-down/35 bg-down/15 text-down")}>
          {existing.status}
        </span>
      ) : (
        <span className="font-mono text-[11px] text-faint">{shortAddr(t.address)}</span>
      ),
    };
  });

  const statusOptions: SelectOption<"flagged" | "hidden">[] = [
    {
      value: "flagged",
      label: "Flagged",
      description: "Shows high-risk warning",
      icon: <span className="size-2.5 rounded-full bg-down" />,
    },
    {
      value: "hidden",
      label: "Hidden",
      description: "Removed from lists & search",
      icon: <span className="size-2.5 rounded-full bg-muted" />,
    },
  ];

  return (
    <div className="space-y-6" data-testid="admin-tokens">
      <section className="card space-y-4 p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-ink">Flag a token</h2>
            <p className="mt-1 max-w-2xl text-sm text-muted">
              <b className="text-ink">Flagged</b> shows a high-risk warning to every user. <b className="text-ink">Hidden</b> also removes the token from lists and search. Neither stops on-chain trading: the exchange is non-custodial.
            </p>
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-[minmax(220px,1.2fr)_170px_minmax(0,1.8fr)_auto] sm:items-end">
          <div className="space-y-1.5">
            <span className="label block">Token</span>
            <Select
              value={pick}
              onChange={setPick}
              options={tokenOptions}
              placeholder="Choose a token…"
              menuTitle="Available tokens"
              searchable
              searchPlaceholder="Search symbol, name or 0x…"
              ariaLabel="Token"
              testId="adm-flag-token"
              minMenuWidth={300}
              emptyText={tokens.isLoading ? "Loading tokens…" : "No matching tokens"}
            />
          </div>
          <div className="space-y-1.5">
            <span className="label block">Action</span>
            <Select
              value={status}
              onChange={setStatus}
              options={statusOptions}
              menuTitle="Moderation status"
              ariaLabel="Flag type"
              testId="adm-flag-status"
              minMenuWidth={240}
            />
          </div>
          <div className="space-y-1.5">
            <span className="label block">Reason (optional)</span>
            <input
              className="input min-h-[42px]"
              placeholder="Reason shown to users"
              maxLength={200}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              data-testid="adm-flag-reason"
            />
          </div>
          <button
            className="btn-primary min-h-[42px] px-6"
            disabled={!pick}
            onClick={() => submit(pick)}
            data-testid="adm-flag-btn"
          >
            Apply
          </button>
        </div>
      </section>

      <section className="card overflow-hidden">
        <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
          <h2 className="font-semibold text-ink">Moderated tokens</h2>
          {flags.data && (
            <span className="chip !py-0.5 text-[11px]">{flags.data.flags.length} total</span>
          )}
        </div>
        {!flags.data ? <Skeleton className="m-4 h-16" /> : flags.data.flags.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-muted" data-testid="adm-flags-empty">No tokens are flagged.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[600px]" data-testid="adm-flags">
              <thead className="border-b border-line bg-white/[0.02]">
                <tr>
                  <th className="th">Token</th>
                  <th className="th">Status</th>
                  <th className="th">Reason</th>
                  <th className="th">Updated</th>
                  <th className="th text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {flags.data.flags.map((f) => (
                  <tr key={f.token} className="transition hover:bg-white/[0.025]" data-testid="adm-flag-row" data-symbol={f.symbol} data-status={f.status} data-token={f.token}>
                    <td className="td">
                      <span className="flex items-center gap-2.5">
                        <TokenIcon token={{ symbol: f.symbol, color: colorFor(f.token) }} size={26} />
                        <span>
                          <span className="block font-semibold text-ink">{f.symbol}</span>
                          <span className="block font-mono text-[11px] text-muted">{shortAddr(f.token)}</span>
                        </span>
                      </span>
                    </td>
                    <td className="td">
                      <span className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider", f.status === "hidden" ? "border-line bg-white/[0.06] text-muted" : "border-down/35 bg-down/15 text-down")}>
                        <span className={cn("size-1.5 rounded-full", f.status === "hidden" ? "bg-muted" : "bg-down")} />
                        {f.status}
                      </span>
                    </td>
                    <td className="td max-w-xs truncate text-muted" title={f.reason}>{f.reason || "-"}</td>
                    <td className="td text-xs text-muted">{timeAgo(f.createdAt)}</td>
                    <td className="td text-right">
                      <button className="btn-secondary !px-3 !py-1 text-xs" onClick={() => act("Flag removed", `/v1/admin/flags/${f.token}`, "DELETE", {})} data-testid="adm-unflag">
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card overflow-hidden">
        <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
          <h2 className="font-semibold text-ink">Launchpad tokens</h2>
          {launches.data && (
            <span className="chip !py-0.5 text-[11px]">{launches.data.length} launched</span>
          )}
        </div>
        {!launches.data ? <Skeleton className="m-4 h-16" /> : launches.data.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-muted">Nothing launched yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px]" data-testid="adm-launches">
              <thead className="border-b border-line bg-white/[0.02]">
                <tr>
                  <th className="th">Token</th>
                  <th className="th">Creator</th>
                  <th className="th text-right">TVL</th>
                  <th className="th">Liquidity lock</th>
                  <th className="th text-right">Moderation</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {launches.data.map((l) => (
                  <tr key={l.lockId} className="transition hover:bg-white/[0.025]" data-testid="adm-launch-row" data-symbol={l.symbol} data-token={l.token}>
                    <td className="td">
                      <a href={`${USER_APP_URL}/tokens/${l.token}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2.5 group">
                        <TokenIcon token={{ symbol: l.symbol, color: colorFor(l.token) }} size={26} />
                        <span>
                          <span className="font-semibold text-ink group-hover:text-gold group-hover:underline">{l.symbol}</span>
                          <span className="ml-1.5 text-xs text-muted">{l.name}</span>
                        </span>
                      </a>
                    </td>
                    <td className="td font-mono text-xs text-muted">{shortAddr(l.creator)}</td>
                    <td className="td tabular text-right font-semibold text-ink">{fmtUsd(l.tvlUsd)}</td>
                    <td className="td text-xs">
                      {l.lock.withdrawn ? (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-down/35 bg-down/15 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-down">
                          LP withdrawn
                        </span>
                      ) : l.lock.secondsLeft > 0 ? (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-up/35 bg-up/15 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-up">
                          Locked
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-warn/35 bg-warn/15 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-warn">
                          Unlockable
                        </span>
                      )}
                    </td>
                    <td className="td text-right">
                      {flagged.has(l.token) ? (
                        <span className="rounded-full border border-line bg-white/[0.05] px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-muted">
                          {flagged.get(l.token)!.status}
                        </span>
                      ) : (
                        <button className="btn-secondary !px-3 !py-1 text-xs" onClick={() => submit(l.token, "flagged", "Launchpad token reviewed by moderators")} data-testid="adm-launch-flag">
                          Flag
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
