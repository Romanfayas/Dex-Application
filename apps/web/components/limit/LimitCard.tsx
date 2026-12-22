"use client";

import { useConnectModal } from "@rainbow-me/rainbowkit";
import { useEffect, useMemo, useState } from "react";
import { formatUnits } from "viem";
import { useAccount, useSwitchChain } from "wagmi";
import { Spinner } from "@/components/ui";
import { RiskWarning } from "@/components/tokens/Risk";
import { TokenButton } from "@/components/swap/SwapCard";
import { TokenSelect } from "@/components/swap/TokenSelect";
import { useBalances } from "@/hooks/useBalances";
import { useDebounced } from "@/hooks/useDebounced";
import { useLimitOrder } from "@/hooks/useLimitOrder";
import { useMounted } from "@/hooks/useMounted";
import { useQuote } from "@/hooks/useQuote";
import { useAllowance } from "@/hooks/useSwap";
import { useTokenStats } from "@/hooks/useTokenStats";
import { CHAIN_ID, CONTRACTS, activeChain } from "@/lib/config";
import { cn, formatAmount, formatInput, fmtPrice, fmtUsd, parseAmount } from "@/lib/format";
import { TOKENS, type Token, bySymbol, sameToken, wrapped } from "@/lib/tokens";

const EXPIRIES = [["1h", 3600], ["1d", 86_400], ["7d", 604_800], ["30d", 2_592_000]] as const;
const PRESETS = [["market", 0], ["+1%", 1], ["+5%", 5], ["+10%", 10]] as const;

export function LimitCard({ onPairChange }: { onPairChange?: (a: Token, b: Token) => void }) {
  const mounted = useMounted();
  const { isConnected, chainId } = useAccount();
  const { openConnectModal } = useConnectModal();
  const { switchChain, isPending: switching } = useSwitchChain();
  const [tokenIn, setTokenIn] = useState<Token>(bySymbol("tDAI") ?? TOKENS[1]);
  const [tokenOut, setTokenOut] = useState<Token>(bySymbol("tUSDC") ?? TOKENS[2]);
  const [amount, setAmount] = useState("");
  const [price, setPrice] = useState("");
  const [expiry, setExpiry] = useState<number>(86_400);
  const [picker, setPicker] = useState<"in" | "out" | null>(null);

  useEffect(() => onPairChange?.(tokenIn, tokenOut), [tokenIn, tokenOut, onPairChange]);

  const { balanceOf, refresh } = useBalances();
  const { riskOf, priceOf } = useTokenStats();
  const lim = useLimitOrder();
  const allowance = useAllowance(tokenIn, CONTRACTS.limitOrderBook);

  const debounced = useDebounced(amount, 350);
  const amountIn = useMemo(() => parseAmount(amount, tokenIn.decimals), [amount, tokenIn.decimals]);
  // market reference: quote the entered amount (or 1 unit before one is entered)
  const refAmount = useMemo(() => parseAmount(debounced, tokenIn.decimals) ?? 0n, [debounced, tokenIn.decimals]);
  const oneUnit = 10n ** BigInt(tokenIn.decimals);
  const quoteQ = useQuote(tokenIn, tokenOut, refAmount > 0n ? refAmount : oneUnit);
  const q = quoteQ.data && quoteQ.data.kind === "swap" ? quoteQ.data : null;
  const refIn = Number(formatUnits(refAmount > 0n ? refAmount : oneUnit, tokenIn.decimals));
  const marketPrice = q && refIn > 0 ? Number(formatUnits(q.amountOut, tokenOut.decimals)) / refIn : 0; // tokenOut per tokenIn

  const priceUnits = useMemo(() => parseAmount(price, tokenOut.decimals), [price, tokenOut.decimals]);
  const minOut = amountIn && priceUnits ? (amountIn * priceUnits) / 10n ** BigInt(tokenIn.decimals) : 0n;
  const vsMarket = marketPrice > 0 && Number(price) > 0 ? (Number(price) / marketPrice - 1) * 100 : undefined;

  const balIn = balanceOf(tokenIn);
  const insufficient = amountIn !== undefined && balIn !== undefined && amountIn > balIn;
  const samePair = wrapped(tokenIn) === wrapped(tokenOut);
  const wrongNetwork = isConnected && chainId !== CHAIN_ID;
  const busy = lim.step === "approving" || lim.step === "placing";
  const needsApproval = !tokenIn.isNative && (allowance.data ?? 0n) < (amountIn ?? 0n);

  const selectToken = (side: "in" | "out") => (t: Token) => {
    if (side === "in") { if (sameToken(t, tokenOut)) setTokenOut(tokenIn); setTokenIn(t); } else { if (sameToken(t, tokenIn)) setTokenIn(tokenOut); setTokenOut(t); }
    setPrice("");
  };
  const flip = () => { setTokenIn(tokenOut); setTokenOut(tokenIn); setPrice(""); };
  const setPreset = (pct: number) => { if (marketPrice > 0) setPrice(String(Number((marketPrice * (1 + pct / 100)).toPrecision(8)))); };
  const setMax = () => {
    if (balIn === undefined) return;
    let v = balIn;
    if (tokenIn.isNative) { const reserve = 10n ** 16n; v = v > reserve ? v - reserve : 0n; }
    setAmount(formatInput(v, tokenIn.decimals, tokenIn.decimals));
  };

  type Action = { label: React.ReactNode; disabled?: boolean; onClick?: () => void };
  const action: Action = (() => {
    if (!mounted) return { label: "Loading…", disabled: true };
    if (!isConnected) return { label: "Connect wallet", onClick: () => openConnectModal?.() };
    if (wrongNetwork) return { label: switching ? "Switching…" : `Switch to ${activeChain.name}`, onClick: () => switchChain({ chainId: CHAIN_ID }), disabled: switching };
    if (samePair) return { label: "Pick two different tokens", disabled: true };
    if (!amountIn || amountIn === 0n) return { label: "Enter an amount", disabled: true };
    if (insufficient) return { label: `Insufficient ${tokenIn.symbol} balance`, disabled: true };
    if (!priceUnits || priceUnits === 0n) return { label: "Enter a limit price", disabled: true };
    if (minOut === 0n) return { label: "Order too small", disabled: true };
    if (busy) return { label: <><Spinner /> {lim.step === "approving" ? "Approving…" : "Placing order…"}</>, disabled: true };
    return {
      label: needsApproval ? `Approve ${tokenIn.symbol} & place order` : "Place limit order",
      onClick: async () => {
        const ok = await lim.place({ tokenIn, tokenOut, amountIn, minOut, expirySec: expiry, allowance: allowance.data });
        if (ok) { setAmount(""); setPrice(""); refresh(); allowance.refetch(); }
      },
    };
  })();

  return (
    <div className="card relative w-full max-w-[480px] p-3 shadow-glow sm:p-4" data-testid="limit-card">
      <div className="px-2 pb-3 pt-1"><h1 className="text-lg font-semibold">Limit order</h1><p className="text-xs text-muted">Sell at your price. It fills automatically when the market reaches it.</p></div>

      <div className="card-flat p-4 focus-within:border-brand/60">
        <div className="mb-2 flex items-center justify-between text-xs text-muted">
          <span>You sell</span>
          {isConnected && balIn !== undefined && <span className="flex items-center gap-1.5">Balance: <span className="tabular text-ink" data-testid="limit-balance">{formatAmount(balIn, tokenIn.decimals)}</span>
            <button className="rounded-md bg-brand/15 px-1.5 py-0.5 font-semibold text-brand hover:bg-brand/25" onClick={setMax} data-testid="limit-max">MAX</button></span>}
        </div>
        <div className="flex items-center gap-3">
          <input className="input tabular min-w-0 flex-1 text-3xl font-medium" inputMode="decimal" placeholder="0" autoComplete="off" spellCheck={false}
            value={amount} data-testid="limit-amount" aria-label="Amount to sell"
            onChange={(e) => { const v = e.target.value.replace(/,/g, "."); if (/^\d*\.?\d*$/.test(v)) setAmount(v); }} />
          <TokenButton token={tokenIn} onClick={() => setPicker("in")} testId="limit-in-btn" />
        </div>
        <p className="tabular mt-1 h-4 text-xs text-faint">{amountIn && priceOf(tokenIn) > 0 ? fmtUsd(Number(formatUnits(amountIn, tokenIn.decimals)) * priceOf(tokenIn)) : ""}</p>
      </div>

      <div className="relative z-10 -my-3 flex justify-center">
        <button onClick={flip} aria-label="Switch tokens" data-testid="limit-flip" className="grid size-10 place-items-center rounded-xl border-4 border-card bg-card-2 text-muted transition hover:rotate-180 hover:text-ink">
          <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 5v14M5 12l7 7 7-7" /></svg>
        </button>
      </div>

      <div className="card-flat p-4 focus-within:border-brand/60">
        <div className="mb-2 flex items-center justify-between text-xs text-muted">
          <span>When 1 {tokenIn.symbol} is worth</span>
          <span data-testid="limit-market" data-price={marketPrice}>Market: {marketPrice > 0 ? `${fmtPrice(marketPrice)} ${tokenOut.symbol}` : "-"}</span>
        </div>
        <div className="flex items-center gap-3">
          <input className="input tabular min-w-0 flex-1 text-3xl font-medium" inputMode="decimal" placeholder={marketPrice > 0 ? fmtPrice(marketPrice) : "0"} autoComplete="off" spellCheck={false}
            value={price} data-testid="limit-price" aria-label="Limit price"
            onChange={(e) => { const v = e.target.value.replace(/,/g, "."); if (/^\d*\.?\d*$/.test(v)) setPrice(v); }} />
          <TokenButton token={tokenOut} onClick={() => setPicker("out")} testId="limit-out-btn" />
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {PRESETS.map(([label, pct]) => (
            <button key={label} className="rounded-md bg-white/6 px-2 py-1 text-xs font-medium text-muted hover:bg-white/12 hover:text-ink" onClick={() => setPreset(pct)} data-testid={`limit-preset-${pct}`}>{label}</button>
          ))}
          {vsMarket !== undefined && <span className={cn("tabular ml-auto text-xs", vsMarket >= 0 ? "text-up" : "text-warn")} data-testid="limit-vs-market">{vsMarket >= 0 ? "+" : ""}{vsMarket.toFixed(2)}% vs market</span>}
        </div>
      </div>

      <div className="mt-3 space-y-2 rounded-2xl border border-line px-4 py-3 text-sm" data-testid="limit-summary">
        <div className="flex justify-between"><span className="text-muted">You receive at least</span><span className="tabular font-medium" data-testid="limit-receive">{minOut > 0n ? `${formatAmount(minOut, tokenOut.decimals, 6)} ${tokenOut.symbol}` : "-"}</span></div>
        <div className="flex items-center justify-between"><span className="text-muted">Expires in</span>
          <span className="flex gap-1" role="group" aria-label="Expiry">
            {EXPIRIES.map(([l, s]) => (
              <button key={l} onClick={() => setExpiry(s)} data-testid={`limit-expiry-${l}`} aria-pressed={expiry === s}
                className={cn("rounded-md px-2 py-0.5 text-xs font-semibold", expiry === s ? "bg-brand/20 text-brand" : "bg-white/6 text-muted hover:text-ink")}>{l}</button>
            ))}
          </span>
        </div>
      </div>
      {vsMarket !== undefined && vsMarket < -0.5 && <p className="mt-3 rounded-xl border border-warn/30 bg-warn/10 px-3 py-2 text-xs text-warn" data-testid="limit-instant-warning">Your price is below the market, so this order will fill almost immediately.</p>}
      <RiskWarning items={[tokenIn, tokenOut].map((t) => ({ symbol: t.symbol, address: wrapped(t), risk: riskOf(t) }))} />

      <button className="btn-primary mt-3 w-full !rounded-2xl !py-4 text-base" disabled={action.disabled} onClick={action.onClick} data-testid="limit-action">{action.label}</button>
      <p className="mt-3 px-2 text-center text-[11px] text-faint">Tokens are held in escrow by the order book contract. You can cancel any time for a full refund.</p>

      <TokenSelect open={picker !== null} onClose={() => setPicker(null)} onSelect={selectToken(picker ?? "in")}
        selected={picker === "out" ? tokenOut : tokenIn} other={picker === "out" ? tokenIn : tokenOut} balanceOf={balanceOf} />
    </div>
  );
}
