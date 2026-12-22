"use client";

import { TokenAdmin } from "@/components/TokenAdmin";
import { useAdmin } from "@/components/Shell";

export default function Page() {
  const { token, expire } = useAdmin();
  return (
    <div className="space-y-6">
      <div><h1 className="text-3xl font-bold tracking-tight">Tokens</h1><p className="mt-1 text-sm text-muted">Flag or hide suspicious tokens and review launchpad launches.</p></div>
      <TokenAdmin token={token} onExpire={expire} />
    </div>
  );
}
