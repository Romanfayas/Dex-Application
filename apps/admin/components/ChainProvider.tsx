"use client";

import { Fragment, useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { applyChain, currentChainId, storedChainId } from "@/lib/config";
import { useChainId } from "@/hooks/useChain";

/** Remounts the console when the operator picks another chain, so every panel re-reads that chain's data. */
export function ChainProvider({ children }: { children: React.ReactNode }) {
  const id = useChainId();
  const qc = useQueryClient();
  useEffect(() => {
    const s = storedChainId();
    if (s && s !== currentChainId()) { qc.clear(); applyChain(s); }
  }, [qc]);
  return <Fragment key={id}>{children}</Fragment>;
}
