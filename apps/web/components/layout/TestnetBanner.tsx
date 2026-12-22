"use client";

import { APP_NAME, IS_LOCAL } from "@/lib/config";

export function TestnetBanner() {
  return (
    <div className="border-b border-warn/20 bg-warn/10 px-4 py-1.5 text-center text-xs text-warn" data-testid="testnet-banner">
      <span className="font-semibold">{IS_LOCAL ? "LOCAL DEVNET" : "SEPOLIA TESTNET"}</span> · {APP_NAME} demo - tokens have no real value
    </div>
  );
}
