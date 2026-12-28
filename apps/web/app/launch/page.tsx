"use client";

import { useConnectModal } from "@rainbow-me/rainbowkit";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useMemo, useState } from "react";
import { formatUnits, parseEther } from "viem";
import { useAccount } from "wagmi";
import { EmptyState, Skeleton, TokenIcon } from "@/components/ui";
import { useBalances } from "@/hooks/useBalances";
import { useLaunch, type LaunchResult } from "@/hooks/useLaunch";
import { useMounted } from "@/hooks/useMounted";
import { useTokenStats } from "@/hooks/useTokenStats";
import { api } from "@/lib/api";
import { IS_LOCAL, LAUNCHPAD_ENABLED, NATIVE_SYMBOL } from "@/lib/config";
import { cn, formatAmount, fmtUsd, parseAmount, shortAddr } from "@/lib/format";
import { NATIVE, colorFor } from "@/lib/tokens";
import type { ApiLaunch } from "@/lib/types";

const LIQ = [50, 70, 80, 90, 100];
const LOCKS = [{ d: 7, label: "7 days" }, { d: 30, label: "30 days" }, { d: 90, label: "90 days" }, { d: 365, label: "1 year" }];
const DAY = 86_400;
/** Left in the wallet for the transaction fee (test networks charge a few millionths of a coin). */
const FEE_RESERVE = parseEther("0.0001");
const dur = (s: number) => (s <= 0 ? "unlockable now" : s >= DAY ? `${Math.floor(s / DAY)}d ${Math.floor((s % DAY) / 3600)}h` : s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m` : `${Math.max(1, Math.ceil(s / 60))}m`);

function LaunchRow({ l, mine, busy, onUnlock, onExtend }: { l: ApiLaunch; mine: boolean; busy: string | null; onUnlock: (id: string) => void; onExtend: (l: ApiLaunch) => void }) {
  const locked = l.lock.locked && l.lock.secondsLeft > 0;
  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm" data-testid="launch-row" data-symbol={l.symbol} data-lock-id={l.lockId} data-locked={String(l.lock.locked)} data-token={l.token}>
      <TokenIcon token={{ symbol: l.symbol, color: colorFor(l.token) }} size={32} />
      <div className="min-w-0 flex-1">
        <Link href={`/tokens/${l.token}`} className="font-semibold hover:underline">{l.symbol}</Link>
        <p className="truncate text-xs text-muted">{l.name} · {shortAddr(l.token)}</p>
      </div>
      <div className="text-right text-xs text-muted">
        <p className="tabular text-sm text-ink">{l.priceUsd > 0 ? fmtUsd(l.priceUsd) : "-"}</p>
        <p>liquidity {fmtUsd(l.tvlUsd)}</p>
      </div>
      <div className="text-right text-xs">
        <p className={cn("rounded-md px-1.5 py-0.5 font-semibold", l.lock.withdrawn ? "bg-white/10 text-muted" : locked ? "bg-up/15 text-up" : "bg-warn/15 text-warn")} data-testid="launch-lock-status">
          {l.lock.withdrawn ? "LP withdrawn" : locked ? `🔒 ${dur(l.lock.secondsLeft)}` : "Unlockable"}
        </p>
      </div>
      {mine && !l.lock.withdrawn && (
        <div className="flex gap-2">
          <button className="btn-secondary !px-3 !py-1 text-xs" disabled={locked || !!busy} onClick={() => onUnlock(l.lockId)} data-testid="launch-unlock">Unlock</button>
          <button className="btn-secondary !px-3 !py-1 text-xs" disabled={!!busy} onClick={() => onExtend(l)} data-testid="launch-extend">+30 days</button>
        </div>
      )}
    </li>
  );
}

export default function LaunchPage() {
  const mounted = useMounted();
  const { address, isConnected } = useAccount();
  const { openConnectModal } = useConnectModal();
  const { balanceOf } = useBalances();
  const { priceOf } = useTokenStats();
  const { busy, launch, unlock, extend } = useLaunch();
  const [name, setName] = useState("");
  const [symbol, setSymbol] = useState("");
  const [supplyTxt, setSupplyTxt] = useState("1000000");
  const [liq, setLiq] = useState(80);
  const [ethTxt, setEthTxt] = useState(IS_LOCAL ? "1" : "0.001");
  const [lockDays, setLockDays] = useState(30);
  const [result, setResult] = useState<LaunchResult | null>(null);

  const mine = useQuery({ queryKey: ["launches", address], queryFn: () => api.launches(address!), enabled: !!address && LAUNCHPAD_ENABLED, refetchInterval: 8_000 });
  const recent = useQuery({ queryKey: ["launches", "all"], queryFn: () => api.launches(), enabled: LAUNCHPAD_ENABLED, refetchInterval: 10_000 });

  const supply = parseAmount(supplyTxt, 18);
  const eth = parseAmount(ethTxt, 18);
  const ethBal = balanceOf(NATIVE) ?? 0n;
  const ethUsd = priceOf(NATIVE);
  const pv = useMemo(() => {
    if (!supply || !eth || supply <= 0n || eth <= 0n) return null;
    const toPool = (supply * BigInt(liq)) / 100n;
    const toYou = supply - toPool;
    const priceEth = Number(formatUnits(eth, 18)) / Number(formatUnits(toPool, 18));
    return { toPool, toYou, priceEth, priceUsd: priceEth * ethUsd, fdvUsd: priceEth * ethUsd * Number(formatUnits(supply, 18)), liqUsd: 2 * Number(formatUnits(eth, 18)) * ethUsd };
  }, [supply, eth, liq, ethUsd]);

  const sym = symbol.trim();
  const err =
    name.trim().length === 0 ? "Enter a token name"
    : sym.length === 0 ? "Enter a symbol"
    : !supply || supply < parseEther("1000") ? "Supply must be at least 1,000"
    : supply > parseEther("1000000000000") ? "Supply is too large (max 1 trillion)"
    : !eth || eth < parseEther("0.001") ? `Add at least 0.001 ${NATIVE_SYMBOL} of liquidity`
    : eth > ethBal ? `Insufficient ${NATIVE_SYMBOL} balance`
    : eth + FEE_RESERVE > ethBal ? `Keep a little ${NATIVE_SYMBOL} for the network fee` : null;

  const submit = async () => {
    if (err || !supply || !eth) return;
    const r = await launch({ name: name.trim(), symbol: sym, supply, liquidityBps: liq * 100, lockSeconds: lockDays * DAY, eth });
    if (r) { setResult(r); setName(""); setSymbol(""); }
  };

  if (!LAUNCHPAD_ENABLED) return <div className="card"><EmptyState title="The launchpad is not deployed on this network" /></div>;
  const unlockAt = Math.floor(Date.now() / 1000) + lockDays * DAY;

  return (
    <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_460px]" data-testid="launch-page">
      <section className="order-2 space-y-6 lg:order-1">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Launch a token</h1>
          <p className="mt-1 text-sm text-muted">Create a fixed-supply token and its trading pool in one transaction. The pool&apos;s liquidity is locked, so buyers know you can&apos;t pull it out.</p>
        </div>

        {result && (
          <div className="card space-y-3 border-up/30 p-5" data-testid="launch-result" data-token={result.token} data-pair={result.pair}>
            <p className="text-lg font-semibold text-up">🎉 {result.symbol} is live</p>
            <p className="break-all text-xs text-muted">Token contract: <span className="tabular text-ink" data-testid="launch-result-token">{result.token}</span></p>
            <div className="flex flex-wrap gap-2">
              <Link className="btn-primary !py-2" href={`/tokens/${result.token}`} data-testid="launch-result-token-link">View token</Link>
              <Link className="btn-secondary !py-2" href={`/pools/${result.pair}`}>View pool</Link>
              <button className="btn-ghost !py-2 text-sm" onClick={() => setResult(null)}>Dismiss</button>
            </div>
          </div>
        )}

        <div>
          <h2 className="mb-3 text-lg font-semibold">Your launches</h2>
          {!mounted ? <Skeleton className="h-24" /> : !isConnected ? (
            <div className="card"><EmptyState title="Connect your wallet" hint="Your launched tokens and their liquidity locks appear here." action={<button className="btn-primary mt-2" onClick={() => openConnectModal?.()}>Connect wallet</button>} /></div>
          ) : mine.isLoading ? <Skeleton className="h-24" /> : mine.data?.length ? (
            <ul className="card divide-y divide-line" data-testid="my-launches">
              {mine.data.map((l) => <LaunchRow key={l.lockId} l={l} mine busy={busy} onUnlock={unlock} onExtend={(x) => extend(x.lockId, Math.max(x.lock.unlockTime, Math.floor(Date.now() / 1000)) + 30 * DAY)} />)}
            </ul>
          ) : <div className="card" data-testid="no-launches"><EmptyState title="No launches yet" hint="Fill in the form to launch your first token." /></div>}
        </div>

        <div>
          <h2 className="mb-3 text-lg font-semibold">Recent launches</h2>
          {recent.data?.length ? (
            <ul className="card divide-y divide-line" data-testid="recent-launches">
              {recent.data.slice(0, 8).map((l) => <LaunchRow key={l.lockId} l={l} mine={false} busy={null} onUnlock={() => {}} onExtend={() => {}} />)}
            </ul>
          ) : <div className="card"><EmptyState title="Nothing launched yet" /></div>}
        </div>
      </section>

      <div className="order-1 lg:order-2">
        <div className="card space-y-5 p-5" data-testid="launch-card">
          <div className="grid grid-cols-[1fr_120px] gap-3">
            <label className="block"><span className="label">Name</span>
              <input className="input mt-1 rounded-xl border border-line-2 bg-white/[0.05] px-3 py-2.5 text-ink placeholder:text-muted focus:border-brand/60" placeholder="Moon Coin" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} data-testid="launch-name" /></label>
            <label className="block"><span className="label">Symbol</span>
              <input className="input mt-1 uppercase rounded-xl border border-line-2 bg-white/[0.05] px-3 py-2.5 text-ink placeholder:text-muted focus:border-brand/60" placeholder="MOON" maxLength={11} value={symbol} onChange={(e) => setSymbol(e.target.value.replace(/[^A-Za-z0-9]/g, "").toUpperCase())} data-testid="launch-symbol" /></label>
          </div>
          <label className="block"><span className="label">Total supply</span>
            <input className="input tabular mt-1 rounded-xl border border-line-2 bg-white/[0.05] px-3 py-2.5 text-ink placeholder:text-muted focus:border-brand/60" inputMode="decimal" value={supplyTxt} onChange={(e) => /^\d*\.?\d*$/.test(e.target.value) && setSupplyTxt(e.target.value)} data-testid="launch-supply" /></label>

          <div>
            <span className="label">Share of supply for the pool</span>
            <div className="mt-1 flex gap-2">
              {LIQ.map((p) => <button key={p} className={cn("chip flex-1 justify-center !py-1.5", liq === p && "!border-brand !text-ink")} onClick={() => setLiq(p)} data-testid={`launch-liq-${p}`}>{p}%</button>)}
            </div>
          </div>

          <label className="block"><span className="label">{NATIVE_SYMBOL} to add to the pool</span>
            <div className="relative mt-1">
              <input className="input tabular rounded-xl border border-line-2 bg-white/[0.05] px-3 py-2.5 text-ink placeholder:text-muted focus:border-brand/60 pr-24" inputMode="decimal" value={ethTxt} onChange={(e) => /^\d*\.?\d*$/.test(e.target.value) && setEthTxt(e.target.value)} data-testid="launch-eth" />
              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted">Bal {formatAmount(ethBal, 18, 4)}</span>
            </div></label>

          <div>
            <span className="label">Lock the liquidity for</span>
            <div className="mt-1 flex gap-2">
              {LOCKS.map((l) => <button key={l.d} className={cn("chip flex-1 justify-center !py-1.5", lockDays === l.d && "!border-brand !text-ink")} onClick={() => setLockDays(l.d)} data-testid={`launch-lock-${l.d}`}>{l.label}</button>)}
            </div>
          </div>

          {pv && (
            <dl className="space-y-2 rounded-2xl border border-line bg-white/[0.03] p-4 text-sm" data-testid="launch-preview">
              <div className="flex justify-between"><dt className="text-muted">Into the pool</dt><dd className="tabular" data-testid="pv-pool-tokens" data-value={pv.toPool.toString()}>{formatAmount(pv.toPool, 18)} {sym || "tokens"} + {ethTxt} ETH</dd></div>
              <div className="flex justify-between"><dt className="text-muted">You keep</dt><dd className="tabular" data-testid="pv-creator-tokens" data-value={pv.toYou.toString()}>{formatAmount(pv.toYou, 18)} {sym || "tokens"}</dd></div>
              <div className="flex justify-between"><dt className="text-muted">Starting price</dt><dd className="tabular" data-testid="pv-price" data-value={pv.priceEth}>{pv.priceEth < 0.0001 ? pv.priceEth.toExponential(2) : pv.priceEth.toFixed(6)} ETH{pv.priceUsd > 0 ? ` (${fmtUsd(pv.priceUsd)})` : ""}</dd></div>
              <div className="flex justify-between"><dt className="text-muted">Fully diluted value</dt><dd className="tabular" data-testid="pv-fdv" data-value={pv.fdvUsd}>{fmtUsd(pv.fdvUsd)}</dd></div>
              <div className="flex justify-between"><dt className="text-muted">Starting liquidity</dt><dd className="tabular" data-testid="pv-liquidity" data-value={pv.liqUsd}>{fmtUsd(pv.liqUsd)}</dd></div>
              <div className="flex justify-between"><dt className="text-muted">Liquidity locked until</dt><dd className="tabular" data-testid="pv-unlock" suppressHydrationWarning>{new Date(unlockAt * 1000).toLocaleDateString()}</dd></div>
            </dl>
          )}
          <p className="text-xs text-muted">The token is a plain ERC-20 with 18 decimals: no owner, no minting, no taxes. You can&apos;t change it after launch.</p>

          {mounted && !isConnected ? (
            <button className="btn-primary w-full" onClick={() => openConnectModal?.()} data-testid="launch-action">Connect wallet</button>
          ) : (
            <button className="btn-primary w-full" disabled={!!err || busy === "launch"} onClick={submit} data-testid="launch-action">
              {busy === "launch" ? "Launching…" : err ?? `Launch ${sym}`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
