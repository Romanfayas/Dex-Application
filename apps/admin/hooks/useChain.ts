"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useSyncExternalStore } from "react";
import { useAccount, useSwitchChain } from "wagmi";
import type { NetworkId } from "@dex/networks";
import { CHAINS, activeChain, applyChain, currentChainId, rememberChain, subscribeChain } from "@/lib/config";

export function useChainId(): NetworkId {
  return useSyncExternalStore(subscribeChain, currentChainId, currentChainId);
}

/** Point the whole console at another chain (data, balances, explorer links) and, if a wallet is connected, ask it to follow. */
export function useSelectChain() {
  const qc = useQueryClient();
  const { isConnected, chainId: walletChain } = useAccount();
  const { switchChainAsync } = useSwitchChain();
  return useCallback(async (id: NetworkId) => {
    if (id === currentChainId() || !CHAINS.some((c) => c.id === id)) return;
    qc.clear();
    applyChain(id);
    rememberChain(id);
    if (isConnected && walletChain !== activeChain.id) {
      try { await switchChainAsync({ chainId: activeChain.id }); } catch { /* declined: the console shows its own prompt */ }
    }
  }, [qc, isConnected, walletChain, switchChainAsync]);
}
