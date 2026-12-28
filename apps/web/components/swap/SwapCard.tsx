"use client";

import { useConnectModal } from "@rainbow-me/rainbowkit";
import { useEffect, useMemo, useState } from "react";
import { formatUnits } from "viem";
import { useAccount, useSwitchChain } from "wagmi";
import { Skeleton, Spinner, TokenIcon } from "@/components/ui";
import { SettingsPopover } from "./SettingsPopover";
import { TokenSelect } from "./TokenSelect";
import { ConfirmSwapModal } from "./ConfirmSwapModal";
import { useBalances } from "@/hooks/useBalances";
import { useDebounced } from "@/hooks/useDebounced";
import { useMounted } from "@/hooks/useMounted";
import { useQuote } from "@/hooks/useQuote";
import { useSettings } from "@/hooks/useSettings";
import { useAllowance } from "@/hooks/useSwap";
import { useTokenStats } from "@/hooks/useTokenStats";
import { RiskWarning } from "@/components/tokens/Risk";
import { CHAIN_ID, NATIVE_SYMBOL, WRAPPED_SYMBOL, activeChain } from "@/lib/config";
import { cn, formatAmount, formatInput, fmtPrice, fmtUsd, parseAmount } from "@/lib/format";
import { useRef } from "react";
import { NATIVE, TOKENS, type Token, allTokens, byAddress, bySymbol, sameToken, wrapped } from "@/lib/tokens";
import { useTokenList } from "@/hooks/useTokenList";

function resolveSwapParam(q: string | null): Token | undefined {
  if (!q) return undefined;
  const trimmed = q.trim();
  if (!trimmed) return undefined;
  return byAddress(trimmed) ?? bySymbol(trimmed) ?? bySymbol(`t${trimmed}`);
}

export function SwapCard({ onPairChange }: { onPairChange?: (a: Token, b: Token) => void }) {
  const mounted = useMounted();
  const { isConnected, chainId } = useAccount();
  const { openConnectModal } = useConnectModal();
  const { switchChain, isPending: switching } = useSwitchChain();
  const { settings } = useSettings();

  const [tokenIn, setTokenIn] = useState<Token>(NATIVE);
  const [tokenOut, setTokenOut] = useState<Token>(bySymbol("tUSDC") ?? TOKENS[1]);
  const [amount, setAmount] = useState("");
  const [picker, setPicker] = useState<"in" | "out" | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [invertRate, setInvertRate] = useState(false);
  const [showDetails, setShowDetails] = useState(true);
  const tokenList = useTokenList();
  const appliedParams = useRef(false);

  // Respect ?in=tWBTC&out=tUNI (or addresses/unprefixed symbols) when launched from the orbital dial or deep links
  useEffect(() => {
    if (appliedParams.current) return;
    const params = new URLSearchParams(window.location.search);
    const rawIn = params.get("in");
    const rawOut = params.get("out");
    if (!rawIn && !rawOut) { appliedParams.current = true; return; }
    const pIn = resolveSwapParam(rawIn);
    const pOut = resolveSwapParam(rawOut);
    if (pIn && pOut && !sameToken(pIn, pOut)) {
      setTokenIn(pIn);
      setTokenOut(pOut);
      appliedParams.current = true;
    } else if (pIn && (!rawOut || tokenList.length > 0)) {
      setTokenIn(pIn);
      if (sameToken(pIn, tokenOut)) {
        const alt = allTokens().find((t) => !sameToken(t, pIn));
        if (alt) setTokenOut(alt);
      }
      if (!rawOut) appliedParams.current = true;
    } else if (pOut && (!rawIn || tokenList.length > 0)) {
      setTokenOut(pOut);
      if (sameToken(pOut, tokenIn)) {
        const alt = allTokens().find((t) => !sameToken(t, pOut));
        if (alt) setTokenIn(alt);
      }
      if (!rawIn) appliedParams.current = true;
    }
    // Wait until dynamic token list loads if one of the requested tokens wasn't found yet
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tokenList.length]);

  useEffect(() => onPairChange?.(tokenIn, tokenOut), [tokenIn, tokenOut, onPairChange]);

  const { balanceOf, refresh } = useBalances();
  const { priceOf, riskOf } = useTokenStats();
  const debounced = useDebounced(amount, 350);
  const amountIn = useMemo(() => parseAmount(amount, tokenIn.decimals), [amount, tokenIn.decimals]);
  const amountInQ = useMemo(() => parseAmount(debounced, tokenIn.decimals), [debounced, tokenIn.decimals]);
  const settled = amount === debounced;

  const quoteQ = useQuote(tokenIn, tokenOut, amountInQ);
  const quote = amountInQ && amountInQ > 0n ? quoteQ.data : null;
  const loadingQuote = !!amountIn && amountIn > 0n && (!settled || (quoteQ.isFetching && !quoteQ.data));
  const allowance = useAllowance(tokenIn);

  const balIn = balanceOf(tokenIn);
  const balOut = balanceOf(tokenOut);
  const insufficient = amountIn !== undefined && balIn !== undefined && amountIn > balIn;
  const wrongNetwork = isConnected && chainId !== CHAIN_ID;

  const outHuman = quote ? Number(formatUnits(quote.amountOut, tokenOut.decimals)) : 0;
  const inHuman = amountIn ? Number(formatUnits(amountIn, tokenIn.decimals)) : 0;
  const usdIn = inHuman * priceOf(tokenIn);
  const usdOut = outHuman * priceOf(tokenOut);
  const usdDiff = usdIn > 0 && usdOut > 0 ? ((usdOut - usdIn) / usdIn) * 100 : undefined;
  const rate = quote && inHuman > 0 ? (invertRate ? inHuman / outHuman : outHuman / inHuman) : 0;
  const minOut = quote ? (quote.amountOut * BigInt(10_000 - settings.slippageBps)) / 10_000n : 0n;
  const impact = quote?.priceImpact ?? 0;
  const fee = amountIn ? (inHuman * 0.003 * Math.max(1, (quote?.path.length ?? 2) - 1)) : 0;

  const flip = () => {
    setTokenIn(tokenOut); setTokenOut(tokenIn);
    setAmount(quote && quote.amountOut > 0n ? formatInput(quote.amountOut, tokenOut.decimals, 6) : "");
  };
  const setMax = (fraction = 1) => {
    if (balIn === undefined) return;
    let v = balIn;
    if (tokenIn.isNative) { const reserve = 10n ** 16n; v = v > reserve ? v - reserve : 0n; } // keep ~0.01 of the native coin for gas
    v = (v * BigInt(Math.round(fraction * 10_000))) / 10_000n;
    setAmount(formatInput(v, tokenIn.decimals, tokenIn.decimals));
  };
  const selectToken = (side: "in" | "out") => (t: Token) => {
    if (side === "in") { if (sameToken(t, tokenOut)) setTokenOut(tokenIn); setTokenIn(t); }
    else { if (sameToken(t, tokenIn)) setTokenIn(tokenOut); setTokenOut(t); }
  };

  // ---- primary action state
  type Action = { label: React.ReactNode; disabled?: boolean; onClick?: () => void; tone?: "primary" | "danger" };
  const action: Action = (() => {
    if (!mounted) return { label: "Loading…", disabled: true };
    if (!isConnected) return { label: "Connect wallet", onClick: () => openConnectModal?.() };
    if (wrongNetwork) return { label: switching ? "Switching…" : `Switch to ${activeChain.name}`, onClick: () => switchChain({ chainId: CHAIN_ID }), disabled: switching };
    if (!amountIn || amountIn === 0n) return { label: "Enter an amount", disabled: true };
    if (loadingQuote) return { label: <><Spinner /> Finding best price…</>, disabled: true };
    if (!quote) return { label: "No route or insufficient liquidity", disabled: true };
    if (insufficient) return { label: `Insufficient ${tokenIn.symbol} balance`, disabled: true };
    if (impact > 15) return { label: "Price impact too high", disabled: true };
    const verb = quote.kind === "wrap" ? "Wrap" : quote.kind === "unwrap" ? "Unwrap" : "Swap";
    if (impact > 5) return { label: `${verb} anyway`, tone: "danger", onClick: () => setConfirm(true) };
    return { label: verb, onClick: () => setConfirm(true) };
  })();

  return (
    <div className="card relative w-full max-w-[480px] p-3 shadow-glow sm:p-4" data-testid="swap-card">
      <div className="flex items-center justify-between px-2 pb-3 pt-1">
        <h1 className="text-lg font-semibold">Swap</h1>
        <div className="flex items-center gap-1">
          <button className="btn-ghost !p-2" onClick={() => { refresh(); quoteQ.refetch(); }} aria-label="Refresh quote" title="Refresh">
            <svg viewBox="0 0 24 24" className={cn("size-5", quoteQ.isFetching && "animate-spin")} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5" /></svg>
          </button>
          <SettingsPopover />
        </div>
      </div>

      {/* pay */}
      <div className="card-flat p-4 transition focus-within:border-brand/60">
        <div className="mb-2 flex items-center justify-between text-xs text-muted">
          <span>You pay</span>
          {isConnected && balIn !== undefined && (
            <span className="flex items-center gap-1.5">
              Balance: <span className="tabular text-ink" data-testid="balance-in">{formatAmount(balIn, tokenIn.decimals)}</span>
              <button className="rounded-md bg-brand/15 px-1.5 py-0.5 font-semibold text-brand hover:bg-brand/25" onClick={() => setMax(0.5)}>50%</button>
              <button className="rounded-md bg-brand/15 px-1.5 py-0.5 font-semibold text-brand hover:bg-brand/25" onClick={() => setMax(1)} data-testid="max-btn">MAX</button>
            </span>
          )}
        </div>
        <div className="flex items-center gap-3">
          <input className="input tabular min-w-0 flex-1 text-3xl font-medium" inputMode="decimal" placeholder="0" autoComplete="off" spellCheck={false}
            value={amount} data-testid="swap-amount-in" aria-label="Amount to pay"
            onChange={(e) => { const v = e.target.value.replace(/,/g, "."); if (/^\d*\.?\d*$/.test(v)) setAmount(v); }} />
          <TokenButton token={tokenIn} onClick={() => setPicker("in")} testId="token-in-btn" />
        </div>
        <p className="tabular mt-1 h-4 text-xs text-faint">{usdIn > 0 ? fmtUsd(usdIn) : ""}</p>
      </div>

      <div className="relative z-10 -my-3 flex justify-center">
        <button onClick={flip} aria-label="Switch tokens" data-testid="flip-btn"
          className="grid size-10 place-items-center rounded-xl border-4 border-card bg-card-2 text-muted transition hover:rotate-180 hover:text-ink">
          <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 5v14M5 12l7 7 7-7" /></svg>
        </button>
      </div>

      {/* receive */}
      <div className="card-flat p-4">
        <div className="mb-2 flex items-center justify-between text-xs text-muted">
          <span>You receive</span>
          {isConnected && balOut !== undefined && <span>Balance: <span className="tabular text-ink">{formatAmount(balOut, tokenOut.decimals)}</span></span>}
        </div>
        <div className="flex items-center gap-3">
          {loadingQuote ? <Skeleton className="h-9 flex-1" /> : (
            <output className={cn("tabular block min-w-0 flex-1 truncate text-3xl font-medium", !quote && "text-faint")} data-testid="swap-amount-out" aria-label="Amount to receive">
              {quote ? formatAmount(quote.amountOut, tokenOut.decimals, 6) : "0"}
            </output>
          )}
          <TokenButton token={tokenOut} onClick={() => setPicker("out")} testId="token-out-btn" />
        </div>
        <p className="tabular mt-1 h-4 text-xs text-faint">
          {usdOut > 0 ? fmtUsd(usdOut) : ""}
          {usdDiff !== undefined && Math.abs(usdDiff) > 0.01 && <span className={cn("ml-1.5", usdDiff < -1 ? "text-down" : "text-muted")}>({usdDiff > 0 ? "+" : ""}{usdDiff.toFixed(2)}%)</span>}
        </p>
      </div>

      <RiskWarning items={[tokenIn, tokenOut].map((t) => ({ symbol: t.symbol, address: wrapped(t), risk: riskOf(t) }))} />

      {/* details */}
      {quote && amountIn && quote.kind === "swap" && (
        <div className="fade-in mt-3 rounded-2xl border border-line px-4 py-3 text-sm" data-testid="swap-details">
          <button className="flex w-full items-center justify-between text-left" onClick={() => setShowDetails((s) => !s)} aria-expanded={showDetails}>
            <span className="tabular text-muted" onClick={(e) => { e.stopPropagation(); setInvertRate((i) => !i); }} role="button" tabIndex={0}>
              1 {invertRate ? tokenOut.symbol : tokenIn.symbol} = {fmtPrice(rate)} {invertRate ? tokenIn.symbol : tokenOut.symbol}
              {priceOf(invertRate ? tokenOut : tokenIn) > 0 && <span className="text-faint"> ({fmtUsd(priceOf(invertRate ? tokenOut : tokenIn))})</span>}
            </span>
            <span className={cn("text-faint transition", showDetails && "rotate-180")}>⌄</span>
          </button>
          {showDetails && (
            <dl className="mt-3 space-y-2 border-t border-line pt-3 text-[13px]">
              <Row k="Price impact" v={<span className={cn("tabular", impact > 5 ? "text-down" : impact > 1 ? "text-warn" : "text-up")} data-testid="price-impact">{impact < 0.01 ? "<0.01" : impact.toFixed(2)}%</span>} />
              <Row k={`Min. received (${settings.slippageBps / 100}% slippage)`} v={<span className="tabular">{formatAmount(minOut, tokenOut.decimals)} {tokenOut.symbol}</span>} />
              <Row k="Liquidity provider fee" v={<span className="tabular">{fee < 0.0001 ? "<0.0001" : fee.toFixed(4)} {tokenIn.symbol}</span>} />
              <Row k="Route" v={<Route path={quote.path} tokenIn={tokenIn} tokenOut={tokenOut} />} />
            </dl>
          )}
        </div>
      )}
      {quote && quote.kind !== "swap" && <p className="mt-3 px-2 text-xs text-muted">{quote.kind === "wrap" ? `Wrapping ${NATIVE_SYMBOL} into ${WRAPPED_SYMBOL} is 1:1 with no fee.` : `Unwrapping ${WRAPPED_SYMBOL} to ${NATIVE_SYMBOL} is 1:1 with no fee.`}</p>}
      {impact > 5 && quote && <p className="mt-3 rounded-xl border border-down/30 bg-down/10 px-3 py-2 text-xs text-down">⚠ High price impact. You will lose a significant part of your funds to the pool&apos;s price curve.</p>}

      <button className={cn("mt-3 w-full !rounded-2xl !py-4 text-base", action.tone === "danger" ? "btn-danger" : "btn-primary")}
        disabled={action.disabled} onClick={action.onClick} data-testid="swap-action">
        {action.label}
      </button>

      <TokenSelect open={picker !== null} onClose={() => setPicker(null)} onSelect={selectToken(picker ?? "in")}
        selected={picker === "out" ? tokenOut : tokenIn} other={picker === "out" ? tokenIn : tokenOut} balanceOf={balanceOf} />

      {quote && amountIn && (
        <ConfirmSwapModal open={confirm} onClose={() => setConfirm(false)} tokenIn={tokenIn} tokenOut={tokenOut} amountIn={amountIn} quote={quote}
          minOut={minOut} impact={impact} rate={rate} invertRate={invertRate} allowance={allowance.data} usdIn={usdIn} usdOut={usdOut}
          onDone={() => { setAmount(""); refresh(); allowance.refetch(); }} />
      )}
    </div>
  );
}

export function TokenButton({ token, onClick, testId }: { token: Token; onClick: () => void; testId: string }) {
  return (
    <button onClick={onClick} data-testid={testId} aria-label={`Select token, current ${token.symbol}`}
      className="flex shrink-0 items-center gap-2 rounded-2xl border border-line-2 bg-white/6 py-2 pl-2 pr-3 text-base font-semibold transition hover:bg-white/12">
      <TokenIcon token={token} size={28} />
      {token.symbol}
      <span className="text-faint">⌄</span>
    </button>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return <div className="flex items-center justify-between gap-4"><dt className="text-muted">{k}</dt><dd className="text-right font-medium">{v}</dd></div>;
}

export function Route({ path, tokenIn, tokenOut }: { path: string[]; tokenIn: Token; tokenOut: Token }) {
  const sym = (a: string, i: number) => {
    if (i === 0) return tokenIn.symbol;
    if (i === path.length - 1) return tokenOut.symbol;
    return allTokens().find((t) => t.address.toLowerCase() === a.toLowerCase())?.symbol ?? "?";
  };
  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-1" data-testid="swap-route">
      {path.map((a, i) => (
        <span key={i} className="inline-flex items-center gap-1">
          {i > 0 && <span className="text-faint">→</span>}
          <span className="rounded-md bg-white/8 px-1.5 py-0.5 text-xs">{sym(a, i)}</span>
        </span>
      ))}
    </span>
  );
}
