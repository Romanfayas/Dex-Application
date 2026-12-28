import type { QueryClient } from "@tanstack/react-query";

// A confirmed transaction shows up in History, Portfolio and the pool lists only after the indexer has read it
// (a couple of block confirmations plus a poll, usually 10-40 s on a public testnet). The live stream normally refreshes
// those pages the moment it is stored; this re-checks on a short schedule as well, so a missed stream event can't leave
// the page stale. Stops after a minute.
const KEYS = ["history", "positions", "poolTxs", "pools", "pool", "tokens", "stats", "candles", "orders", "dca", "launches", "token", "tokenPrices"];
const DELAYS_MS = [1500, 4000, 8000, 13000, 20000, 30000, 45000, 60000];

export function refreshWhenIndexed(qc: QueryClient) {
  for (const ms of DELAYS_MS) setTimeout(() => { for (const key of KEYS) void qc.invalidateQueries({ queryKey: [key] }); }, ms);
}
