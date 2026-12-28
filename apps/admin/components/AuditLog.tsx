"use client";

import { Skeleton } from "@/components/ui";
import { useAdminData } from "@/hooks/useAdminData";
import type { AuditEntry } from "@/lib/admin";
import { txUrl } from "@/lib/config";
import { cn, shortAddr, timeAgo } from "@/lib/format";

const label = (a: string) => a.replace(/_/g, " ");
const badgeTone = (action: string) => {
  if (/flag|pause|off|remove|delete/i.test(action)) return "border-warn/30 bg-warn/12 text-warn";
  if (/revenue|sweep|policy/i.test(action)) return "border-brand/30 bg-brand/12 text-gold";
  if (/farm|add|resume|on/i.test(action)) return "border-up/30 bg-up/12 text-up";
  return "border-line bg-white/[0.05] text-ink/90";
};

export function AuditLog({ token, onExpire }: { token: string; onExpire: () => void }) {
  const q = useAdminData<{ entries: AuditEntry[] }>("/v1/admin/audit?limit=100", token, onExpire);
  if (!q.data) return <Skeleton className="h-48" />;
  return (
    <section className="card overflow-hidden" data-testid="admin-audit">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3.5">
        <div className="flex items-center gap-2.5">
          <h2 className="font-semibold text-ink">Audit log</h2>
          <span className="text-xs text-muted">every admin action, newest first</span>
        </div>
        <span className="chip !py-0.5 text-[11px]">{q.data.entries.length} entries</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[700px]">
          <thead className="border-b border-line bg-white/[0.02]">
            <tr>
              <th className="th">Action</th>
              <th className="th">Actor</th>
              <th className="th">Details</th>
              <th className="th">Tx</th>
              <th className="th text-right">When</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {q.data.entries.map((e) => {
              const entries = Object.entries(e.detail ?? {});
              const explorer = e.txHash ? txUrl(e.txHash) : null;
              return (
                <tr key={e.id} className="transition hover:bg-white/[0.025]" data-testid="adm-audit-row" data-action={e.action}>
                  <td className="td">
                    <span className={cn("inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-semibold capitalize", badgeTone(e.action))}>
                      {label(e.action)}
                    </span>
                  </td>
                  <td className="td text-xs text-ink/90" data-testid="audit-actor">{e.actor}</td>
                  <td className="td max-w-sm">
                    {entries.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5" title={JSON.stringify(e.detail)}>
                        {entries.slice(0, 3).map(([k, v]) => (
                          <span key={k} className="inline-flex max-w-[180px] truncate rounded-md border border-white/[0.07] bg-white/[0.03] px-2 py-0.5 text-[11px] text-muted">
                            <span className="text-faint">{k}:</span>&nbsp;<span className="truncate font-mono text-ink/85">{typeof v === "string" ? v : JSON.stringify(v)}</span>
                          </span>
                        ))}
                      </div>
                    ) : <span className="text-xs text-faint">—</span>}
                  </td>
                  <td className="td font-mono text-xs text-muted">
                    {e.txHash ? (
                      explorer ? (
                        <a href={explorer} target="_blank" rel="noreferrer" className="text-brand hover:underline">{shortAddr(e.txHash)} ↗</a>
                      ) : shortAddr(e.txHash)
                    ) : <span className="text-faint">—</span>}
                  </td>
                  <td className="td text-right text-xs text-muted">{timeAgo(e.createdAt)}</td>
                </tr>
              );
            })}
            {q.data.entries.length === 0 && (
              <tr><td colSpan={5} className="td py-10 text-center text-muted">Nothing recorded yet.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
