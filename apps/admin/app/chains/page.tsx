"use client";

import { AllChains } from "@/components/AllChains";
import { useAdmin } from "@/components/Shell";

export default function Page() {
  const { token, expire } = useAdmin();
  return (
    <div className="space-y-6">
      <div><h1 className="text-3xl font-bold tracking-tight">All chains</h1><p className="mt-1 text-sm text-muted">Totals across every network of this environment, with the health of each.</p></div>
      <AllChains token={token} onExpire={expire} />
    </div>
  );
}
