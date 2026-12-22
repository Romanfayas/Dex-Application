"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { Skeleton, TokenIcon } from "@/components/ui";
import { useAdminAction, useAdminData } from "@/hooks/useAdminData";
import type { AdminFlag } from "@/lib/admin";
import { api } from "@/lib/api";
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
  const candidates = (tokens.data ?? []).filter((t) => !t.isStable && t.symbol !== "WETH");

  return (
    <div className="space-y-6" data-testid="admin-tokens">
      <section className="card space-y-3 p-5">
        <h2 className="font-semibold">Flag a token</h2>
        <p className="text-sm text-muted"><b>Flagged</b> shows a high-risk warning to every user. <b>Hidden</b> also removes the token from lists and search. Neither stops on-chain trading: the exchange is non-custodial.</p>
        <div className="grid gap-2 sm:grid-cols-[1fr_140px_2fr_auto]">
          <select className="input" value={pick} onChange={(e) => setPick(e.target.value)} data-testid="adm-flag-token" aria-label="Token">
            <option value="">Choose a token…</option>
            {candidates.map((t) => <option key={t.address} value={t.address}>{t.symbol} · {t.name}{flagged.has(t.address) ? " (flagged)" : ""}</option>)}
          </select>
          <select className="input" value={status} onChange={(e) => setStatus(e.target.value as any)} data-testid="adm-flag-status" aria-label="Flag type"><option value="flagged">Flagged</option><option value="hidden">Hidden</option></select>
          <input className="input" placeholder="Reason shown to users (optional)" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="adm-flag-reason" />
          <button className="btn-primary !py-2" disabled={!pick} onClick={() => submit(pick)} data-testid="adm-flag-btn">Apply</button>
        </div>
      </section>

      <section className="card overflow-x-auto">
        <h2 className="border-b border-line px-5 py-3 font-semibold">Moderated tokens</h2>
        {!flags.data ? <Skeleton className="m-4 h-16" /> : flags.data.flags.length === 0 ? <p className="px-5 py-6 text-center text-sm text-muted" data-testid="adm-flags-empty">No tokens are flagged.</p> : (
          <table className="w-full min-w-[560px]" data-testid="adm-flags">
            <tbody className="divide-y divide-line">
              {flags.data.flags.map((f) => (
                <tr key={f.token} data-testid="adm-flag-row" data-symbol={f.symbol} data-status={f.status} data-token={f.token}>
                  <td className="td"><span className="flex items-center gap-2"><TokenIcon token={{ symbol: f.symbol, color: colorFor(f.token) }} size={24} /><span className="font-semibold">{f.symbol}</span><span className="text-xs text-muted">{shortAddr(f.token)}</span></span></td>
                  <td className="td"><span className={cn("rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase", f.status === "hidden" ? "bg-white/10 text-muted" : "bg-down/15 text-down")}>{f.status}</span></td>
                  <td className="td max-w-xs truncate text-muted" title={f.reason}>{f.reason || "-"}</td>
                  <td className="td text-xs text-muted">{timeAgo(f.createdAt)}</td>
                  <td className="td text-right"><button className="btn-secondary !px-3 !py-1 text-xs" onClick={() => act("Flag removed", `/v1/admin/flags/${f.token}`, "DELETE", {})} data-testid="adm-unflag">Remove</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="card overflow-x-auto">
        <h2 className="border-b border-line px-5 py-3 font-semibold">Launchpad tokens</h2>
        {!launches.data ? <Skeleton className="m-4 h-16" /> : launches.data.length === 0 ? <p className="px-5 py-6 text-center text-sm text-muted">Nothing launched yet.</p> : (
          <table className="w-full min-w-[640px]" data-testid="adm-launches">
            <tbody className="divide-y divide-line">
              {launches.data.map((l) => (
                <tr key={l.lockId} data-testid="adm-launch-row" data-symbol={l.symbol} data-token={l.token}>
                  <td className="td"><Link href={`/tokens/${l.token}`} className="font-semibold hover:underline">{l.symbol}</Link><span className="ml-2 text-xs text-muted">{l.name}</span></td>
                  <td className="td tabular text-xs text-muted">by {shortAddr(l.creator)}</td>
                  <td className="td tabular text-right">{fmtUsd(l.tvlUsd)}</td>
                  <td className="td text-xs">{l.lock.withdrawn ? <span className="text-down">LP withdrawn</span> : l.lock.secondsLeft > 0 ? <span className="text-up">🔒 locked</span> : <span className="text-warn">unlockable</span>}</td>
                  <td className="td text-right">{flagged.has(l.token) ? <span className="text-xs text-muted">{flagged.get(l.token)!.status}</span> :
                    <button className="btn-secondary !px-3 !py-1 text-xs" onClick={() => submit(l.token, "flagged", `Launchpad token reviewed by moderators`)} data-testid="adm-launch-flag">Flag</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
