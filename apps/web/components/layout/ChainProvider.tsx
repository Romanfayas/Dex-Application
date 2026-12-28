"use client";

import { Fragment, useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { applyChain, currentChainId, storedChainId } from "@/lib/config";
import { useChainId } from "@/hooks/useChain";

/**
 * Keeps the app on one chain at a time. Everything below is remounted when the chain changes, so each component
 * re-reads the chain's contracts, coin and explorer. The first render uses the default chain (same as the server
 * render, so hydration matches); then the chain this browser chose last time is applied.
 */
export function ChainProvider({ children }: { children: React.ReactNode }) {
  const id = useChainId();
  const qc = useQueryClient();
  useEffect(() => {
    const s = storedChainId();
    if (s && s !== currentChainId()) { qc.clear(); applyChain(s); }
  }, [qc]);
  return <Fragment key={id}>{children}</Fragment>;
}
