"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useSyncExternalStore } from "react";
import { useAccount, useSwitchChain } from "wagmi";
import type { NetworkId } from "@dex/networks";
import { applyChain, currentChainId, deploymentOf, isDeployed, rememberChain, subscribeChain, CHAINS, CHAIN_ID } from "@/lib/config";

/** The chain the visitor is on right now (re-renders when it changes). */
export function useChainId(): NetworkId {
  return useSyncExternalStore(subscribeChain, currentChainId, currentChainId);
}

/** Switch the whole app to another chain of this environment: data, contracts, prices and (if connected) the wallet. */
export function useSelectChain() {
  const qc = useQueryClient();
  const { isConnected, chainId: walletChain } = useAccount();
  const { switchChainAsync } = useSwitchChain();
  return useCallback(async (id: NetworkId) => {
    if (id === currentChainId() || !CHAINS.some((c) => c.id === id)) return;
    if (!isDeployed(id)) return;                      // nothing to show on a chain without contracts
    qc.clear();                                       // cached data belongs to the previous chain
    applyChain(id);                                   // the provider remounts the app on this change
    rememberChain(id);
    if (isConnected && walletChain !== deploymentOf(id).chainId) {
      try { await switchChainAsync({ chainId: CHAIN_ID }); } catch { /* the wallet declined: the app shows its "wrong network" prompt */ }
    }
  }, [qc, isConnected, walletChain, switchChainAsync]);
}
