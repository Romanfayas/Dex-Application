"use client";

import { useEffect, useState } from "react";
import { Modal, Spinner, TokenIcon } from "@/components/ui";
import { Route } from "./SwapCard";
import { useSwap } from "@/hooks/useSwap";
import type { Quote } from "@/hooks/useQuote";
import { useSettings } from "@/hooks/useSettings";
import { txUrl } from "@/lib/config";
import { cn, formatAmount, fmtPrice, fmtUsd } from "@/lib/format";
import type { Token } from "@/lib/tokens";

export function ConfirmSwapModal(p: {
  open: boolean; onClose: () => void; tokenIn: Token; tokenOut: Token; amountIn: bigint; quote: Quote; minOut: bigint;
  impact: number; rate: number; invertRate: boolean; allowance?: bigint; usdIn: number; usdOut: number; onDone: () => void;
}) {
  const { settings } = useSettings();
  const { step, error, txHash, received, execute, reset } = useSwap();
  // freeze what the user agreed to: the live quote keeps refreshing (and changes after the trade)
  const [frozen, setFrozen] = useState<{ amountIn: bigint; amountOut: bigint } | null>(null);
  const needsApproval = p.quote.kind === "swap" && !p.tokenIn.isNative && (p.allowance ?? 0n) < p.amountIn;
  const busy = step === "approving" || step === "swapping";

  useEffect(() => { if (!p.open) { reset(); setFrozen(null); } }, [p.open, reset]);

  const close = () => {
    if (busy) return;
    if (step === "success") p.onDone();
    p.onClose();
  };
  const run = () => { setFrozen({ amountIn: p.amountIn, amountOut: p.quote.amountOut }); return execute({ tokenIn: p.tokenIn, tokenOut: p.tokenOut, amountIn: p.amountIn, quote: p.quote, allowance: p.allowance }); };

  const verb = p.quote.kind === "wrap" ? "Wrap" : p.quote.kind === "unwrap" ? "Unwrap" : "Swap";

  return (
    <Modal open={p.open} onClose={close} title={step === "success" ? `${verb} complete` : `Review ${verb.toLowerCase()}`}>
      {step === "success" ? (
        <div className="grid place-items-center gap-4 p-8 text-center" data-testid="swap-success">
          <div className="grid size-16 place-items-center rounded-full border border-up/40 bg-up/15 text-3xl text-up">✓</div>
          <div>
            <p className="text-lg font-semibold">{verb} confirmed</p>
            <p className="mt-1 text-sm text-muted">
              {formatAmount(frozen?.amountIn ?? p.amountIn, p.tokenIn.decimals)} {p.tokenIn.symbol} → <span data-testid="swap-received">{formatAmount(received ?? frozen?.amountOut ?? p.quote.amountOut, p.tokenOut.decimals)}</span> {p.tokenOut.symbol}
            </p>
          </div>
          {txHash && (txUrl(txHash)
            ? <a className="text-sm text-brand-2 hover:underline" href={txUrl(txHash)!} target="_blank" rel="noreferrer">View on Etherscan ↗</a>
            : <p className="font-mono text-xs text-faint break-all">tx {txHash}</p>)}
          <button className="btn-primary w-full !py-3" onClick={close} data-testid="swap-done">Done</button>
        </div>
      ) : (
        <div className="space-y-4 p-5">
          <div className="space-y-2">
            <Leg label="You pay" token={p.tokenIn} amount={formatAmount(p.amountIn, p.tokenIn.decimals, 8)} usd={p.usdIn} />
            <div className="-my-1 text-center text-faint">↓</div>
            <Leg label="You receive (estimated)" token={p.tokenOut} amount={formatAmount(p.quote.amountOut, p.tokenOut.decimals, 8)} usd={p.usdOut} />
          </div>

          {p.quote.kind === "swap" && (
            <dl className="card-flat space-y-2 p-4 text-[13px]">
              <R k="Rate" v={`1 ${p.invertRate ? p.tokenOut.symbol : p.tokenIn.symbol} = ${fmtPrice(p.rate)} ${p.invertRate ? p.tokenIn.symbol : p.tokenOut.symbol}`} />
              <R k="Price impact" v={<span className={cn(p.impact > 5 ? "text-down" : p.impact > 1 ? "text-warn" : "text-up")}>{p.impact < 0.01 ? "<0.01" : p.impact.toFixed(2)}%</span>} />
              <R k={`Min. received (${settings.slippageBps / 100}%)`} v={`${formatAmount(p.minOut, p.tokenOut.decimals)} ${p.tokenOut.symbol}`} />
              <R k="Route" v={<Route path={p.quote.path} tokenIn={p.tokenIn} tokenOut={p.tokenOut} />} />
            </dl>
          )}

          {needsApproval && (
            <ol className="card-flat space-y-2 p-4 text-sm" aria-label="Steps">
              <Step n={1} active={step === "approving"} done={step === "swapping"} label={`Approve ${p.tokenIn.symbol} spending`} />
              <Step n={2} active={step === "swapping"} done={false} label="Confirm swap" />
            </ol>
          )}
          {!needsApproval && busy && <p className="flex items-center gap-2 text-sm text-muted"><Spinner /> Confirm in your wallet…</p>}

          {error && <p className="rounded-xl border border-down/30 bg-down/10 px-3 py-2 text-sm text-down" role="alert" data-testid="swap-error">{error}</p>}

          <button className={cn("w-full !rounded-2xl !py-4 text-base", p.impact > 5 ? "btn-danger" : "btn-primary")} disabled={busy} onClick={run} data-testid="swap-confirm">
            {busy ? <><Spinner /> {step === "approving" ? "Approving…" : "Swapping…"}</> : error ? "Try again" : needsApproval ? `Approve & ${verb.toLowerCase()}` : `Confirm ${verb.toLowerCase()}`}
          </button>
        </div>
      )}
    </Modal>
  );
}

function Leg({ label, token, amount, usd }: { label: string; token: Token; amount: string; usd: number }) {
  return (
    <div className="card-flat flex items-center justify-between gap-3 p-4">
      <div className="min-w-0">
        <p className="label">{label}</p>
        <p className="tabular mt-1 truncate text-2xl font-semibold">{amount}</p>
        {usd > 0 && <p className="tabular text-xs text-faint">{fmtUsd(usd)}</p>}
      </div>
      <div className="flex items-center gap-2 text-lg font-semibold"><TokenIcon token={token} size={32} />{token.symbol}</div>
    </div>
  );
}
function R({ k, v }: { k: string; v: React.ReactNode }) {
  return <div className="flex items-center justify-between gap-3"><dt className="text-muted">{k}</dt><dd className="tabular text-right font-medium">{v}</dd></div>;
}
function Step({ n, active, done, label }: { n: number; active: boolean; done: boolean; label: string }) {
  return (
    <li className="flex items-center gap-3">
      <span className={cn("grid size-6 place-items-center rounded-full border text-xs font-bold", done ? "border-up/40 bg-up/15 text-up" : active ? "border-brand bg-brand/20 text-brand" : "border-line text-faint")}>
        {done ? "✓" : active ? <Spinner /> : n}
      </span>
      <span className={cn(active || done ? "text-ink" : "text-muted")}>{label}</span>
    </li>
  );
}
