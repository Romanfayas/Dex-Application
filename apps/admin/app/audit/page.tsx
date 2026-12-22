"use client";

import { AuditLog } from "@/components/AuditLog";
import { useAdmin } from "@/components/Shell";

export default function Page() {
  const { token, expire } = useAdmin();
  return (
    <div className="space-y-6">
      <div><h1 className="text-3xl font-bold tracking-tight">Audit log</h1><p className="mt-1 text-sm text-muted">Every admin action, newest first.</p></div>
      <AuditLog token={token} onExpire={expire} />
    </div>
  );
}
