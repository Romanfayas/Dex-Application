"use client";

import { Overview } from "@/components/Overview";
import { useAdmin } from "@/components/Shell";

export default function Page() {
  const { token, expire } = useAdmin();
  return (
    <div className="space-y-6">
      <div><h1 className="text-3xl font-bold tracking-tight">Overview</h1><p className="mt-1 text-sm text-muted">Health, activity and the controls for the keeper and faucet.</p></div>
      <Overview token={token} onExpire={expire} />
    </div>
  );
}
