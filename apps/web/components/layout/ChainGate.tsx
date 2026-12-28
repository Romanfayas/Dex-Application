"use client";

import { NotDeployed } from "@/components/layout/NotDeployed";
import { NOT_DEPLOYED } from "@/lib/config";
import { useChainId } from "@/hooks/useChain";

/** Shows the page, or a clear message when the current chain has no contracts yet. */
export function ChainGate({ children }: { children: React.ReactNode }) {
  useChainId();                                   // re-evaluate when the visitor switches chain
  return NOT_DEPLOYED ? <NotDeployed /> : <>{children}</>;
}
