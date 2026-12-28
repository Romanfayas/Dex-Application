"use client";

import { useConnectModal } from "@rainbow-me/rainbowkit";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { erc20Abi, formatUnits, maxUint256 } from "viem";
import { useAccount, usePublicClient, useReadContract, useSwitchChain } from "wagmi";
import { useWrite } from "@/hooks/useWrite";
import { routerAbi } from "@dex/abi";
import { Spinner, TokenIcon } from "@/components/ui";
import { useToast } from "@/components/ui/Toast";
import { TokenSelect } from "@/components/swap/TokenSelect";
import { useBalances } from "@/hooks/useBalances";
import { useMounted } from "@/hooks/useMounted";
import { usePair } from "@/hooks/usePair";
import { useSettings } from "@/hooks/useSettings";
import { chainDeadline } from "@/hooks/useSwap";
import { CHAIN_ID, CONTRACTS, NATIVE_SYMBOL, WRAPPED_SYMBOL, activeChain } from "@/lib/config";
import { cn, formatAmount, formatInput, friendlyError, fmtPrice, parseAmount } from "@/lib/format";
import { NATIVE, TOKENS, type Token, bySymbol, sameToken, wrapped } from "@/lib/tokens";
import { refreshWhenIndexed } from "@/lib/refreshIndexed";

function useAllowanceOf(token?: Token) {
  const { address } = useAccount();
  return useReadContract({
    chainId: CHAIN_ID,
    address: token?.address, abi: erc20Abi, functionName: "allowance", args: address ? [address, CONTRACTS.router] : undefined,
    query: { enabled: !!address && !!token && !token.isNative, refetchInterval: 15_000 },
  });
}

export function AddLiquidityCard({ initialA, initialB }: { initialA?: string | null; initialB?: string | null }) {
  const mounted = useMounted();
  const { address, isConnected, chainId } = useAccount();
  const { openConnectModal } = useConnectModal();
  const { switchChain } = useSwitchChain();
  const client = usePublicClient({ chainId: CHAIN_ID });
  const { writeContractAsync } = useWrite();
  const { settings } = useSettings();
  const toast = useToast();
  const qc = useQueryClient();

  const [tokenA, setTokenA] = useState<Token>(bySymbol(initialA) ?? NATIVE);
  const [tokenB, setTokenB] = useState<Token>(bySymbol(initialB) ?? bySymbol("tUSDC") ?? TOKENS[1]);
  const [amtA, setAmtA] = useState("");
  const [amtB, setAmtB] = useState("");
  const [picker, setPicker] = useState<"a" | "b" | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => { if (initialA && bySymbol(initialA)) setTokenA(bySymbol(initialA)!); if (initialB && bySymbol(initialB)) setTokenB(bySymbol(initialB)!); }, [initialA, initialB]);

  const { balanceOf, refresh } = useBalances();
  const pair = usePair(tokenA, tokenB);
  const allowA = useAllowanceOf(tokenA);
  const allowB = useAllowanceOf(tokenB);
  const sameWrapped = wrapped(tokenA) === wrapped(tokenB);

  const a = useMemo(() => parseAmount(amtA, tokenA.decimals), [amtA, tokenA.decimals]);
  const b = useMemo(() => parseAmount(amtB, tokenB.decimals), [amtB, tokenB.decimals]);

  // keep the pair ratio when the pool already exists
  const onA = (v: string) => {
    setAmtA(v);
    const x = parseAmount(v, tokenA.decimals);
    if (pair.exists && x !== undefined) setAmtB(x === 0n ? "" : formatInput((x * pair.reserveB) / pair.reserveA, tokenB.decimals, tokenB.decimals));
  };
  const onB = (v: string) => {
    setAmtB(v);
    const x = parseAmount(v, tokenB.decimals);
    if (pair.exists && x !== undefined) setAmtA(x === 0n ? "" : formatInput((x * pair.reserveA) / pair.reserveB, tokenA.decimals, tokenA.decimals));
  };

  const balA = balanceOf(tokenA), balB = balanceOf(tokenB);
  const needA = !!a && !tokenA.isNative && (allowA.data ?? 0n) < a;
  const needB = !!b && !tokenB.isNative && (allowB.data ?? 0n) < b;
  const gasReserve = 10n ** 16n;
  const insufficientA = a !== undefined && balA !== undefined && a + (tokenA.isNative ? gasReserve : 0n) > balA;
  const insufficientB = b !== undefined && balB !== undefined && b + (tokenB.isNative ? gasReserve : 0n) > balB;

  // estimated share of pool
  let share = 0, price = 0;
  if (a && b) {
    if (pair.exists && pair.totalSupply > 0n) {
      const liq = (a * pair.totalSupply) / pair.reserveA < (b * pair.totalSupply) / pair.reserveB ? (a * pair.totalSupply) / pair.reserveA : (b * pair.totalSupply) / pair.reserveB;
      share = Number((liq * 1_000_000n) / (pair.totalSupply + liq)) / 10_000;
    } else share = 100;
  }
  if (pair.exists) price = Number(formatUnits(pair.reserveB, tokenB.decimals)) / Number(formatUnits(pair.reserveA, tokenA.decimals));
  else if (a && b) price = Number(formatUnits(b, tokenB.decimals)) / Number(formatUnits(a, tokenA.decimals));

  const slip = BigInt(10_000 - settings.slippageBps);
  const wrongNetwork = isConnected && chainId !== CHAIN_ID;

  const approve = async (t: Token, label: string) => {
    const id = toast.push({ kind: "pending", title: `Approve ${t.symbol}`, description: "Confirm in your wallet" });
    const h = await writeContractAsync({ address: t.address, abi: erc20Abi, functionName: "approve", args: [CONTRACTS.router, maxUint256] });
    toast.update(id, { description: "Waiting for confirmation…", txHash: h });
    const r = await client!.waitForTransactionReceipt({ hash: h });
    if (r.status !== "success") throw new Error("Approval failed");
    toast.update(id, { kind: "success", title: `${t.symbol} approved`, description: label });
  };

  const supply = async () => {
    if (!address || !client || !a || !b) return;
    try {
      if (needA) { setBusy(`Approving ${tokenA.symbol}…`); await approve(tokenA, "Step 1"); await allowA.refetch(); }
      if (needB) { setBusy(`Approving ${tokenB.symbol}…`); await approve(tokenB, "Step 2"); await allowB.refetch(); }
      setBusy("Adding liquidity…");
      const id = toast.push({ kind: "pending", title: `Adding ${tokenA.symbol}/${tokenB.symbol} liquidity`, description: "Confirm in your wallet" });
      const deadline = await chainDeadline(client, settings.deadlineMin);
      const [aMin, bMin] = pair.exists ? [(a * slip) / 10_000n, (b * slip) / 10_000n] : [a, b];
      let hash: `0x${string}`;
      if (tokenA.isNative || tokenB.isNative) {
        const [tok, tAmt, tMin, eAmt, eMin] = tokenA.isNative ? [tokenB, b, bMin, a, aMin] : [tokenA, a, aMin, b, bMin];
        hash = await writeContractAsync({ address: CONTRACTS.router, abi: routerAbi, functionName: "addLiquidityETH", args: [tok.address, tAmt, tMin, eMin, address, deadline], value: eAmt });
      } else {
        hash = await writeContractAsync({ address: CONTRACTS.router, abi: routerAbi, functionName: "addLiquidity", args: [tokenA.address, tokenB.address, a, b, aMin, bMin, address, deadline] });
      }
      toast.update(id, { description: "Waiting for confirmation…", txHash: hash });
      const rc = await client.waitForTransactionReceipt({ hash });
      if (rc.status !== "success") throw new Error("Transaction reverted on-chain");
      toast.update(id, { kind: "success", title: "Liquidity added", description: `${tokenA.symbol}/${tokenB.symbol} position updated`, txHash: hash });
      setAmtA(""); setAmtB("");
      refresh(); pair.refetch();
      for (const k of ["readContract", "readContracts", "balance"]) qc.invalidateQueries({ queryKey: [k] });
      refreshWhenIndexed(qc);
    } catch (e) {
      toast.push({ kind: "error", title: "Could not add liquidity", description: friendlyError(e) });
    } finally { setBusy(null); }
  };

  const action = (() => {
    if (!mounted) return { label: "Loading…", disabled: true };
    if (!isConnected) return { label: "Connect wallet", onClick: () => openConnectModal?.() };
    if (wrongNetwork) return { label: `Switch to ${activeChain.name}`, onClick: () => switchChain({ chainId: CHAIN_ID }) };
    if (sameWrapped) return { label: `${NATIVE_SYMBOL} and ${WRAPPED_SYMBOL} are the same pool token`, disabled: true };
    if (busy) return { label: <><Spinner /> {busy}</>, disabled: true };
    if (!a || !b || a === 0n || b === 0n) return { label: "Enter amounts", disabled: true };
    if (insufficientA) return { label: `Insufficient ${tokenA.symbol} balance`, disabled: true };
    if (insufficientB) return { label: `Insufficient ${tokenB.symbol} balance`, disabled: true };
    return { label: needA || needB ? "Approve & supply" : "Supply liquidity", onClick: supply };
  })();

  return (
    <div className="card w-full p-3 sm:p-4" data-testid="add-liquidity-card">
      <div className="px-2 pb-3 pt-1">
        <h2 className="text-lg font-semibold">Add liquidity</h2>
        <p className="text-xs text-muted">Earn 0.3% of every trade, proportional to your share of the pool.</p>
      </div>

      <Field label="Token A" token={tokenA} value={amtA} onChange={onA} onPick={() => setPicker("a")} balance={balA} onMax={() => { if (balA !== undefined) onA(formatInput(tokenA.isNative ? (balA > gasReserve ? balA - gasReserve : 0n) : balA, tokenA.decimals, tokenA.decimals)); }} testId="liq-a" />
      <div className="my-1 text-center text-lg text-faint">+</div>
      <Field label="Token B" token={tokenB} value={amtB} onChange={onB} onPick={() => setPicker("b")} balance={balB} onMax={() => { if (balB !== undefined) onB(formatInput(tokenB.isNative ? (balB > gasReserve ? balB - gasReserve : 0n) : balB, tokenB.decimals, tokenB.decimals)); }} testId="liq-b" />

      <div className="mt-3 rounded-2xl border border-line px-4 py-3 text-[13px]" data-testid="liq-info">
        {pair.loading ? <span className="text-muted">Loading pool…</span> : !pair.enabled || sameWrapped ? <span className="text-muted">Select two different tokens.</span> : pair.exists ? (
          <dl className="space-y-2">
            <Row k="Pool price" v={`1 ${tokenA.symbol} = ${fmtPrice(price)} ${tokenB.symbol}`} />
            <Row k="Pool reserves" v={`${formatAmount(pair.reserveA, tokenA.decimals)} ${tokenA.symbol} · ${formatAmount(pair.reserveB, tokenB.decimals)} ${tokenB.symbol}`} />
            <Row k="Your share of pool" v={<span data-testid="pool-share">{share ? (share < 0.01 ? "<0.01" : share.toFixed(2)) : "0"}%</span>} />
          </dl>
        ) : (
          <p className="text-warn">New pool: you are the first liquidity provider. The ratio you enter sets the starting price{a && b && price ? ` (1 ${tokenA.symbol} = ${fmtPrice(price)} ${tokenB.symbol})` : ""}.</p>
        )}
      </div>

      <button className={cn("btn-primary mt-3 w-full !rounded-2xl !py-4 text-base")} disabled={action.disabled} onClick={action.onClick} data-testid="liq-action">{action.label}</button>

      <TokenSelect open={picker !== null} onClose={() => setPicker(null)} balanceOf={balanceOf}
        selected={picker === "b" ? tokenB : tokenA} other={picker === "b" ? tokenA : tokenB}
        onSelect={(t) => { if (picker === "a") { if (sameToken(t, tokenB)) setTokenB(tokenA); setTokenA(t); } else { if (sameToken(t, tokenA)) setTokenA(tokenB); setTokenB(t); } setAmtA(""); setAmtB(""); }} />
    </div>
  );
}

function Field({ label, token, value, onChange, onPick, balance, onMax, testId }: { label: string; token: Token; value: string; onChange: (v: string) => void; onPick: () => void; balance?: bigint; onMax: () => void; testId: string }) {
  return (
    <div className="card-flat p-4 focus-within:border-brand/60">
      <div className="mb-2 flex items-center justify-between text-xs text-muted">
        <span>{label}</span>
        {balance !== undefined && <span>Balance: <span className="tabular text-ink">{formatAmount(balance, token.decimals)}</span> <button className="ml-1 rounded-md bg-brand/15 px-1.5 py-0.5 font-semibold text-brand hover:bg-brand/25" onClick={onMax}>MAX</button></span>}
      </div>
      <div className="flex items-center gap-3">
        <input className="input tabular min-w-0 flex-1 text-2xl font-medium" inputMode="decimal" placeholder="0" value={value} data-testid={`${testId}-input`} aria-label={`${label} amount`}
          onChange={(e) => { const v = e.target.value.replace(/,/g, "."); if (/^\d*\.?\d*$/.test(v)) onChange(v); }} />
        <button onClick={onPick} data-testid={`${testId}-token`} className="flex shrink-0 items-center gap-2 rounded-2xl border border-line-2 bg-white/6 py-2 pl-2 pr-3 font-semibold transition hover:bg-white/12"><TokenIcon token={token} size={26} />{token.symbol}<span className="text-faint">⌄</span></button>
      </div>
    </div>
  );
}
function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return <div className="flex items-center justify-between gap-3"><dt className="text-muted">{k}</dt><dd className="tabular text-right font-medium">{v}</dd></div>;
}
