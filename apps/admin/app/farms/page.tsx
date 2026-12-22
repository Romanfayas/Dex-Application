"use client";

import { FarmAdmin } from "@/components/FarmAdmin";
import { useAdmin } from "@/components/Shell";

export default function Page() {
  const { token, expire } = useAdmin();
  return (
    <div className="space-y-6">
      <div><h1 className="text-3xl font-bold tracking-tight">Farms</h1><p className="mt-1 text-sm text-muted">Emission, allocation and funding of the yield farms. These are on-chain transactions signed by your wallet.</p></div>
      <FarmAdmin token={token} onExpire={expire} />
    </div>
  );
}
