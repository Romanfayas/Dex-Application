"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { API_URL, NETWORK } from "@/lib/config";

/** Server-Sent Events from the API: whenever the indexer commits new swaps, refresh backend-driven data. */
export function useLiveUpdates() {
  const qc = useQueryClient();
  useEffect(() => {
    let es: EventSource | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let closed = false;
    let debounce: ReturnType<typeof setTimeout> | undefined;

    const refresh = () => {
      clearTimeout(debounce);
      debounce = setTimeout(() => {
        for (const key of ["pools", "pool", "candles", "tokens", "token", "stats", "poolTxs", "history", "positions", "tokenPrices", "orders", "dca", "farms", "launches"]) {
          qc.invalidateQueries({ queryKey: [key] });
        }
      }, 400);
    };
    const connect = () => {
      if (closed) return;
      es = new EventSource(`${API_URL}/v1/stream?chain=${NETWORK}`);
      es.addEventListener("indexed", refresh);
      es.onerror = () => {
        es?.close();
        timer = setTimeout(connect, 3000);
      };
    };
    connect();
    return () => {
      closed = true;
      clearTimeout(timer);
      clearTimeout(debounce);
      es?.close();
    };
  }, [qc]);
}
