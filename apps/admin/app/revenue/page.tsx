"use client";

import { RevenueDashboard } from "@/components/RevenueDashboard";
import { useAdmin } from "@/components/Shell";

export default function Page() {
  const { token, expire } = useAdmin();
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Revenue &amp; Profit</h1>
        <p className="mt-1 text-sm text-muted">
          Track platform owner earnings, simulate fee-switch scenarios, monitor treasury allocation, and export executive reports.
        </p>
      </div>
      <RevenueDashboard token={token} onExpire={expire} />
    </div>
  );
}
