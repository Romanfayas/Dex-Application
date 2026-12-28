"use client";

import { useMemo, useState } from "react";
import { Modal, TokenIcon } from "@/components/ui";
import { cn, formatAmount } from "@/lib/format";
import { erc20Abi, isAddress } from "viem";
import { useReadContracts } from "wagmi";
import { useTokenList } from "@/hooks/useTokenList";
import { POPULAR, type Token, colorFor, importToken, sameToken } from "@/lib/tokens";
import { CHAIN_ID } from "@/lib/config";

export function TokenSelect({
  open, onClose, onSelect, selected, other, balanceOf,
}: {
  open: boolean; onClose: () => void; onSelect: (t: Token) => void;
  selected?: Token; other?: Token; balanceOf: (t: Token) => bigint | undefined;
}) {
  const [q, setQ] = useState("");
  const all = useTokenList();
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return all.filter((t) => !s || t.symbol.toLowerCase().includes(s) || t.name.toLowerCase().includes(s) || t.address.toLowerCase() === s)
      .sort((a, b) => Number((balanceOf(b) ?? 0n) > 0n) - Number((balanceOf(a) ?? 0n) > 0n));
  }, [q, balanceOf, all]);

  // paste an address that is not in the list -> read it from the chain and offer to import it
  const addr = q.trim();
  const unknown = isAddress(addr) && list.length === 0;
  const meta = useReadContracts({
    contracts: [
      { chainId: CHAIN_ID, address: addr as `0x${string}`, abi: erc20Abi, functionName: "symbol" },
      { chainId: CHAIN_ID, address: addr as `0x${string}`, abi: erc20Abi, functionName: "name" },
      { chainId: CHAIN_ID, address: addr as `0x${string}`, abi: erc20Abi, functionName: "decimals" },
    ],
    query: { enabled: unknown, retry: 0 },
  });
  const imported: Token | null = meta.data?.every((r) => r.status === "success")
    ? { address: addr as `0x${string}`, symbol: meta.data[0].result as string, name: meta.data[1].result as string, decimals: Number(meta.data[2].result), color: colorFor(addr) }
    : null;

  const pick = (t: Token) => { onSelect(t); setQ(""); onClose(); };

  return (
    <Modal open={open} onClose={onClose} title="Select a token">
      <div className="space-y-4 p-5">
        <input autoFocus className="input card-flat !rounded-2xl px-4 py-3 text-sm" placeholder="Search name, symbol or paste address"
          value={q} onChange={(e) => setQ(e.target.value)} data-testid="token-search" />
        <div className="flex flex-wrap gap-2">
          {POPULAR.map((sym) => {
            const t = all.find((x) => x.symbol === sym);
            if (!t) return null;
            return (
              <button key={sym} onClick={() => pick(t)}
                className={cn("chip !py-1.5 transition hover:border-line-2 hover:text-ink", sameToken(t, selected) && "!border-brand !text-ink")}>
                <TokenIcon token={t} size={18} /> {t.symbol}
              </button>
            );
          })}
        </div>
      </div>
      <ul className="max-h-[48vh] overflow-y-auto border-t border-line py-2" role="listbox">
        {list.length === 0 && imported && (
          <li className="space-y-3 px-5 py-5" data-testid="import-token">
            <div className="flex items-center gap-3"><TokenIcon token={imported} size={34} /><span><span className="block text-sm font-semibold">{imported.symbol}</span><span className="block text-xs text-muted">{imported.name}</span></span></div>
            <p className="rounded-xl border border-warn/30 bg-warn/10 p-3 text-xs text-warn">Anyone can create a token with any name. Make sure this is the token you want: check the contract address and its liquidity before trading.</p>
            <button className="btn-primary w-full !py-2" onClick={() => { importToken(imported); pick(imported); }} data-testid="import-token-btn">Import {imported.symbol}</button>
          </li>
        )}
        {list.length === 0 && !imported && <li className="px-5 py-8 text-center text-sm text-muted">{unknown && meta.isLoading ? "Looking up token…" : unknown ? "That address is not an ERC-20 token on this network" : "No tokens found"}</li>}
        {list.map((t) => {
          const bal = balanceOf(t);
          return (
            <li key={t.address}>
              <button role="option" aria-selected={sameToken(t, selected)} onClick={() => pick(t)} data-testid={`token-option-${t.symbol}`}
                className="flex w-full items-center gap-3 px-5 py-3 text-left transition hover:bg-white/5">
                <TokenIcon token={t} size={34} />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold">{t.symbol}</span>
                  <span className="block truncate text-xs text-muted">{t.name}{sameToken(t, other) ? " · selected on the other side (will swap)" : ""}</span>
                </span>
                <span className="tabular text-right text-sm text-muted">{bal !== undefined ? formatAmount(bal, t.decimals) : ""}</span>
                {sameToken(t, selected) && <span className="text-brand">✓</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </Modal>
  );
}
