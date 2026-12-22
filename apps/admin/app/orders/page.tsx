"use client";

import { Activity } from "@/components/Activity";
import { useAdmin } from "@/components/Shell";

export default function Page() {
  const { token, expire } = useAdmin();
  return (
    <div className="space-y-6">
      <div><h1 className="text-3xl font-bold tracking-tight">Orders & plans</h1><p className="mt-1 text-sm text-muted">Every user's limit orders and recurring buys.</p></div>
      <Activity token={token} onExpire={expire} />
    </div>
  );
}
