"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { CHAINS, CHAIN_ENV, IS_MAINNET, NETWORK, isDeployed, net } from "@/lib/config";
import { api } from "@/lib/api";
import { cn } from "@/lib/format";
import { useSelectChain } from "@/hooks/useChain";

const DOT: Record<string, string> = { local: "bg-faint", sepolia: "bg-[#627EEA]", "bsc-testnet": "bg-[#F3BA2F]", ethereum: "bg-[#627EEA]", bsc: "bg-[#F3BA2F]" };

/** Switch the app between the chains of this environment (testnets now, mainnets in production). No page reload, no other app. */
export function NetworkSwitch() {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const select = useSelectChain();
  // which chains the API is actually serving (a chain can be switched off or not deployed yet)
  const live = useQuery({ queryKey: ["chains"], queryFn: api.chains, staleTime: 30_000, retry: 0 });
  useEffect(() => {
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);
  const status = (id: string) => {
    const served = live.data?.chains.find((c) => c.id === id);
    if (!isDeployed(id as never)) return "Not deployed yet";
    if (served && !served.enabled) return served.reason ?? "Unavailable";
    return null;
  };
  return (
    <div className="relative" ref={box}>
      <button className="btn-secondary whitespace-nowrap !gap-1.5 !px-2.5 !py-2 text-sm sm:!gap-2 sm:!px-3" aria-label={`Network: ${net.name}`} onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open} data-testid="network-switch">
        <span className={cn("size-2 rounded-full", DOT[NETWORK])} />
        <span className="hidden whitespace-nowrap sm:inline" data-testid="network-name" title={net.name}>{net.name.replace(" Smart Chain", "")}</span>
        <span className="text-faint" aria-hidden>▾</span>
      </button>
      {open && (
        <div role="menu" className="card !bg-bg fixed inset-x-3 top-[4.75rem] z-50 space-y-1 p-2 shadow-xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-auto sm:mt-2 sm:w-72" data-testid="network-menu">
          <p className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wider text-faint">{IS_MAINNET ? "Networks" : CHAIN_ENV === "local" ? "Developer network" : "Test networks"}</p>
          {CHAINS.map((c) => {
            const current = c.id === NETWORK, why = status(c.id);
            return (
              <button key={c.id} role="menuitem" disabled={!!why && !current} data-testid={current ? "network-current" : `network-option-${c.id}`}
                onClick={() => { if (!current && !why) { void select(c.id); setOpen(false); } else if (current) setOpen(false); }}
                className={cn("flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm transition", current ? "bg-white/6" : why ? "cursor-not-allowed text-faint" : "text-muted hover:bg-white/5 hover:text-ink")}>
                <span className={cn("size-2.5 rounded-full", DOT[c.id], why && !current && "opacity-40")} />
                <span className={cn(current && "font-medium")}>{c.name}</span>
                <span className="ml-auto text-xs text-faint">{current ? <span className="text-up">Connected</span> : why ?? c.native.symbol}</span>
              </button>
            );
          })}
          {!IS_MAINNET && <p className="px-3 pb-2 pt-1 text-[11px] leading-snug text-faint">Everything here uses free test coins with no real value.</p>}
        </div>
      )}
    </div>
  );
}
