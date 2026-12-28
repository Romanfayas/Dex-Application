"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { APP_NAME, IS_MAINNET, net } from "@/lib/config";
import { cn } from "@/lib/format";

/** Health badge: lets the presenter spot RPC / indexer problems before the client does. */
function HealthBadge() {
  const { data, isError } = useQuery({ queryKey: ["health"], queryFn: api.health, refetchInterval: 8000, staleTime: 0 });
  const lag = data?.indexer?.lagBlocks;
  const ok = !isError && data?.status === "ok" && !data.indexer?.stale;
  const label = isError ? "API offline" : !data ? "Checking…" : !data.rpc.ok ? "Blockchain connection lost (RPC down)" : lag && lag > 3 ? `Indexer ${lag} blocks behind` : "All systems operational";
  return (
    <span className="chip" data-testid="health-badge" title={data ? `db ${data.db.ms}ms · rpc ${data.rpc.ms ?? "-"}ms · indexer lag ${lag ?? "-"}` : ""}>
      <span className={cn("size-2 rounded-full", ok ? "bg-up pulse-dot" : data || isError ? "bg-down" : "bg-faint")} />
      {label}
      {data?.rpc.blockNumber != null && <span className="font-mono text-faint">#{data.rpc.blockNumber}</span>}
    </span>
  );
}

export function Footer() {
  return (
    <footer className="border-t border-line">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-5 text-xs text-faint sm:px-6">
        <p>© {new Date().getFullYear()} {APP_NAME} · {IS_MAINNET ? "live on" : "demo build on"} <span className="text-muted">{net.name}</span> · not financial advice</p>
        <HealthBadge />
      </div>
    </footer>
  );
}
