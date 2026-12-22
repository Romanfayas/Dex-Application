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
import { useDcaPlan } from "@/hooks/useDcaPlan";
import { useDebounced } from "@/hooks/useDebounced";
import { useMounted } from "@/hooks/useMounted";
import { useQuote } from "@/hooks/useQuote";
import { useAllowance } from "@/hooks/useSwap";
import { useTokenStats } from "@/hooks/useTokenStats";
import { CHAIN_ID, CONTRACTS, activeChain } from "@/lib/config";
import { cn, formatAmount, fmtPrice, fmtUsd, parseAmount } from "@/lib/format";
import { TOKENS, type Token, bySymbol, sameToken, wrapped } from "@/lib/tokens";

const INTERVALS = [["1 min", 60, "demo"], ["1 hour", 3600, ""], ["1 day", 86_400, ""], ["1 week", 604_800, ""]] as const;
const CYCLE_PRESETS = [3, 7, 14, 30];
const FLOORS = [5, 10, 25, 50];

export function DcaCard({ onPairChange }: { onPairChange?: (a: Token, b: Token) => void }) {
  const mounted = useMounted();
  const { isConnected, chainId } = useAccount();
  const { openConnectModal } = useConnectModal();
  const { switchChain, isPending: switching } = useSwitchChain();
  const [tokenIn, setTokenIn] = useState<Token>(bySymbol("tUSDC") ?? TOKENS[1]);
  const [tokenOut, setTokenOut] = useState<Token>(bySymbol("tWBTC") ?? TOKENS[2]);
  const [amount, setAmount] = useState("");
  const [cycles, setCycles] = useState("7");
  const [interval, setIntervalSecs] = useState<number>(86_400);
  const [floor, setFloor] = useState("");
  const [picker, setPicker] = useState<"in" | "out" | null>(null);

  useEffect(() => onPairChange?.(tokenIn, tokenOut), [tokenIn, tokenOut, onPairChange]);
  const { balanceOf, refresh } = useBalances();
  const { riskOf, priceOf } = useTokenStats();
  const dca = useDcaPlan();
  const allowance = useAllowance(tokenIn, CONTRACTS.dcaVault);

  const debounced = useDebounced(amount, 350);
  const perCycle = useMemo(() => parseAmount(amount, tokenIn.decimals), [amount, tokenIn.decimals]);
  const refAmount = useMemo(() => parseAmount(debounced, tokenIn.decimals) ?? 0n, [debounced, tokenIn.decimals]);
  const oneUnit = 10n ** BigInt(tokenIn.decimals);
  const quoteQ = useQuote(tokenIn, tokenOut, refAmount > 0n ? refAmount : oneUnit);
  const q = quoteQ.data && quoteQ.data.kind === "swap" ? quoteQ.data : null;
  const refIn = Number(formatUnits(refAmount > 0n ? refAmount : oneUnit, tokenIn.decimals));
  const marketPrice = q && refIn > 0 ? Number(formatUnits(q.amountOut, tokenOut.decimals)) / refIn : 0; // tokenOut per tokenIn

  // price floor defaults to 25% below the current market once it is known; reset on pair change
  useEffect(() => { setFloor(""); }, [tokenIn.address, tokenOut.address]);
  useEffect(() => { if (!floor && marketPrice > 0) setFloor(String(Number((marketPrice * 0.75).toPrecision(6)))); }, [floor, marketPrice]);

  const nCycles = Math.max(0, Math.min(365, Math.floor(Number(cycles) || 0)));
  const floorUnits = useMemo(() => parseAmount(floor, tokenOut.decimals), [floor, tokenOut.decimals]);
  const minOut = perCycle && floorUnits ? (perCycle * floorUnits) / 10n ** BigInt(tokenIn.decimals) : 0n;
  const total = perCycle ? perCycle * BigInt(nCycles) : 0n;
  const balIn = balanceOf(tokenIn);
  const insufficient = balIn !== undefined && total > balIn;
  const samePair = wrapped(tokenIn) === wrapped(tokenOut);
  const wrongNetwork = isConnected && chainId !== CHAIN_ID;
  const needsApproval = !tokenIn.isNative && (allowance.data ?? 0n) < total;
  const busy = dca.step !== "idle";
  const vsMarket = marketPrice > 0 && Number(floor) > 0 ? (Number(floor) / marketPrice - 1) * 100 : undefined;
  const intervalLabel = INTERVALS.find((i) => i[1] === interval)?.[0] ?? "";

  const selectToken = (side: "in" | "out") => (t: Token) => {
    if (side === "in") { if (sameToken(t, tokenOut)) setTokenOut(tokenIn); setTokenIn(t); } else { if (sameToken(t, tokenIn)) setTokenIn(tokenOut); setTokenOut(t); }
  };

  type Action = { label: React.ReactNode; disabled?: boolean; onClick?: () => void };
  const action: Action = (() => {
    if (!mounted) return { label: "Loading…", disabled: true };
    if (!isConnected) return { label: "Connect wallet", onClick: () => openConnectModal?.() };
    if (wrongNetwork) return { label: switching ? "Switching…" : `Switch to ${activeChain.name}`, onClick: () => switchChain({ chainId: CHAIN_ID }), disabled: switching };
    if (samePair) return { label: "Pick two different tokens", disabled: true };
    if (!perCycle || perCycle === 0n) return { label: "Enter an amount per purchase", disabled: true };
    if (nCycles < 1) return { label: "Enter the number of purchases", disabled: true };
    if (insufficient) return { label: `Insufficient ${tokenIn.symbol} balance`, disabled: true };
    if (!floorUnits || minOut === 0n) return { label: "Enter a minimum price", disabled: true };
    if (busy) return { label: <><Spinner /> {dca.step === "approving" ? "Approving…" : "Starting plan…"}</>, disabled: true };
    return {
      label: needsApproval ? `Approve ${tokenIn.symbol} & start plan` : "Start recurring buy",
      onClick: async () => {
        const ok = await dca.create({ tokenIn, tokenOut, amountPerCycle: perCycle, cycles: nCycles, intervalSecs: interval, minOutPerCycle: minOut, allowance: allowance.data });
        if (ok) { setAmount(""); refresh(); allowance.refetch(); }
      },
    };
  })();

  return (
    <div className="card relative w-full max-w-[480px] p-3 shadow-glow sm:p-4" data-testid="dca-card">
      <div className="px-2 pb-3 pt-1"><h1 className="text-lg font-semibold">Recurring buy</h1><p className="text-xs text-muted">Spread a purchase over time (dollar-cost averaging). Runs automatically.</p></div>

      <div className="card-flat p-4 focus-within:border-brand/60">
        <div className="mb-2 flex items-center justify-between text-xs text-muted">
          <span>Spend each time</span>
          {isConnected && balIn !== undefined && <span>Balance: <span className="tabular text-ink" data-testid="dca-balance">{formatAmount(balIn, tokenIn.decimals)}</span></span>}
        </div>
        <div className="flex items-center gap-3">
          <input className="input tabular min-w-0 flex-1 text-3xl font-medium" inputMode="decimal" placeholder="0" autoComplete="off" spellCheck={false}
            value={amount} data-testid="dca-amount" aria-label="Amount per purchase"
            onChange={(e) => { const v = e.target.value.replace(/,/g, "."); if (/^\d*\.?\d*$/.test(v)) setAmount(v); }} />
          <TokenButton token={tokenIn} onClick={() => setPicker("in")} testId="dca-in-btn" />
        </div>
        <p className="tabular mt-1 h-4 text-xs text-faint">{perCycle && priceOf(tokenIn) > 0 ? fmtUsd(Number(formatUnits(perCycle, tokenIn.decimals)) * priceOf(tokenIn)) : ""}</p>
      </div>

      <div className="mt-3 card-flat flex items-center justify-between gap-3 p-4">
        <span className="text-sm text-muted">To buy</span>
        <TokenButton token={tokenOut} onClick={() => setPicker("out")} testId="dca-out-btn" />
      </div>

      <div className="mt-3 grid grid-cols-2 gap-3">
        <div className="card-flat p-3">
          <label className="label" htmlFor="dca-cycles">Number of purchases</label>
          <input id="dca-cycles" className="input tabular mt-1 w-full text-xl font-medium" inputMode="numeric" value={cycles} data-testid="dca-cycles"
            onChange={(e) => { if (/^\d{0,3}$/.test(e.target.value)) setCycles(e.target.value); }} />
          <div className="mt-2 flex flex-wrap gap-1">{CYCLE_PRESETS.map((c) => (
            <button key={c} className="rounded-md bg-white/6 px-2 py-0.5 text-xs text-muted hover:bg-white/12 hover:text-ink" onClick={() => setCycles(String(c))} data-testid={`dca-cycles-${c}`}>{c}</button>))}</div>
        </div>
        <div className="card-flat p-3">
          <span className="label">Repeat every</span>
          <div className="mt-2 flex flex-wrap gap-1" role="group" aria-label="Interval">{INTERVALS.map(([l, s, tag]) => (
            <button key={l} onClick={() => setIntervalSecs(s)} aria-pressed={interval === s} data-testid={`dca-interval-${s}`}
              className={cn("rounded-md px-2 py-1 text-xs font-semibold", interval === s ? "bg-brand/20 text-brand" : "bg-white/6 text-muted hover:text-ink")}>{l}{tag && <span className="ml-1 text-[9px] uppercase opacity-70">{tag}</span>}</button>))}</div>
        </div>
      </div>

      <div className="mt-3 card-flat p-3">
        <div className="flex items-center justify-between text-xs text-muted"><span>Skip a purchase if I would get fewer than</span><span data-testid="dca-market" data-price={marketPrice}>Market {marketPrice > 0 ? fmtPrice(marketPrice) : "-"}</span></div>
        <div className="mt-1 flex items-center gap-2">
          <input className="input tabular min-w-0 flex-1 text-xl font-medium" inputMode="decimal" value={floor} data-testid="dca-floor" aria-label="Minimum price"
            onChange={(e) => { const v = e.target.value.replace(/,/g, "."); if (/^\d*\.?\d*$/.test(v)) setFloor(v); }} />
          <span className="text-sm text-muted">{tokenOut.symbol} per {tokenIn.symbol}</span>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {FLOORS.map((p) => <button key={p} className="rounded-md bg-white/6 px-2 py-0.5 text-xs text-muted hover:bg-white/12 hover:text-ink" onClick={() => marketPrice > 0 && setFloor(String(Number((marketPrice * (1 - p / 100)).toPrecision(6))))} data-testid={`dca-floor-${p}`}>−{p}%</button>)}
          {vsMarket !== undefined && <span className="tabular ml-auto text-xs text-muted" data-testid="dca-floor-vs">{vsMarket.toFixed(1)}% vs market</span>}
        </div>
      </div>

      <div className="mt-3 space-y-1.5 rounded-2xl border border-line px-4 py-3 text-sm" data-testid="dca-summary">
        <div className="flex justify-between"><span className="text-muted">Total to deposit</span><span className="tabular font-medium" data-testid="dca-total">{total > 0n ? `${formatAmount(total, tokenIn.decimals)} ${tokenIn.symbol}` : "-"}</span></div>
        <div className="flex justify-between"><span className="text-muted">Schedule</span><span className="font-medium">{nCycles || "-"} × every {intervalLabel}, first one now</span></div>
      </div>
      <RiskWarning items={[tokenIn, tokenOut].map((t) => ({ symbol: t.symbol, address: wrapped(t), risk: riskOf(t) }))} />
      <button className="btn-primary mt-3 w-full !rounded-2xl !py-4 text-base" disabled={action.disabled} onClick={action.onClick} data-testid="dca-action">{action.label}</button>
      <p className="mt-3 px-2 text-center text-[11px] text-faint">The full amount is held in escrow. Cancel any time to get the unspent balance back.</p>

      <TokenSelect open={picker !== null} onClose={() => setPicker(null)} onSelect={selectToken(picker ?? "in")}
        selected={picker === "out" ? tokenOut : tokenIn} other={picker === "out" ? tokenIn : tokenOut} balanceOf={balanceOf} />
    </div>
  );
}
