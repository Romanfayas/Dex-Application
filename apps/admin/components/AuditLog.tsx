"use client";

import { Skeleton } from "@/components/ui";
import { useAdminData } from "@/hooks/useAdminData";
import type { AuditEntry } from "@/lib/admin";
import { shortAddr, timeAgo } from "@/lib/format";

const label = (a: string) => a.replace(/_/g, " ");

export function AuditLog({ token, onExpire }: { token: string; onExpire: () => void }) {
  const q = useAdminData<{ entries: AuditEntry[] }>("/v1/admin/audit?limit=100", token, onExpire);
  if (!q.data) return <Skeleton className="h-48" />;
  return (
    <section className="card overflow-x-auto" data-testid="admin-audit">
      <h2 className="border-b border-line px-5 py-3 font-semibold">Audit log <span className="font-normal text-muted">(every admin action, newest first)</span></h2>
      <table className="w-full min-w-[640px]">
        <tbody className="divide-y divide-line">
          {q.data.entries.map((e) => (
            <tr key={e.id} data-testid="adm-audit-row" data-action={e.action}>
              <td className="td font-medium capitalize">{label(e.action)}</td>
              <td className="td text-xs text-muted" data-testid="audit-actor">{e.actor}</td>
              <td className="td max-w-sm truncate text-xs text-muted" title={JSON.stringify(e.detail)}>{Object.keys(e.detail).length ? JSON.stringify(e.detail) : ""}</td>
              <td className="td tabular text-xs text-muted">{e.txHash ? shortAddr(e.txHash) : ""}</td>
              <td className="td text-right text-xs text-muted">{timeAgo(e.createdAt)}</td>
            </tr>
          ))}
          {q.data.entries.length === 0 && <tr><td className="td text-center text-muted">Nothing yet</td></tr>}
        </tbody>
      </table>
    </section>
  );
}
