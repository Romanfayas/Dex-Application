"use client";

import { useConnectModal } from "@rainbow-me/rainbowkit";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { useAccount } from "wagmi";
import { EmptyState, Modal, PairIcons, Skeleton, StatCard, TokenIcon } from "@/components/ui";
import { useFarm } from "@/hooks/useFarm";
import { useMounted } from "@/hooks/useMounted";
import { api } from "@/lib/api";
import { FARMS_ENABLED } from "@/lib/config";
import { cn, formatAmount, formatInput, fmtUsd, parseAmount } from "@/lib/format";
import type { ApiFarm, ApiToken } from "@/lib/types";

const big = (v: string) => BigInt(v.split(".")[0] || "0");
const fmtApr = (n: number) => (n >= 10_000 ? `${(n / 1000).toFixed(0)}k%` : `${n.toFixed(n >= 100 ? 0 : 1)}%`);
const farmName = (f: ApiFarm) => (f.kind === "lp" ? `${f.token0?.symbol} / ${f.token1?.symbol}` : `${f.token?.symbol}`);

function StakeModal({ farm, mode, onClose, reward }: { farm: ApiFarm; mode: "stake" | "unstake"; onClose: () => void; reward: ApiToken | null }) {
  const { busy, approve, deposit, withdraw } = useFarm();
  const [text, setText] = useState("");
  const u = farm.user!;
  const stake = mode === "stake";
  const max = big(stake ? u.wallet : u.staked);
  const amount = parseAmount(text, 18);
  const needsApproval = stake && amount !== undefined && big(u.allowance) < amount;
  const err = !amount || amount <= 0n ? "Enter an amount" : amount > max ? (stake ? "Insufficient balance" : "More than you have staked") : null;
  const label = farm.kind === "lp" ? "LP tokens" : farm.token?.symbol ?? "";
  const working = busy?.startsWith(`${farm.pid}:`);

  const submit = async () => {
    if (!amount || err) return;
    // First time: approve, then stake straight away (two wallet prompts) so nobody stops after the approval.
    if (needsApproval && !(await approve(farm.pid, farm.lpToken as `0x${string}`, label))) return;
    const ok = stake ? await deposit(farm.pid, amount) : await withdraw(farm.pid, amount);
    if (ok) onClose();
  };

  return (
    <Modal open onClose={onClose} title={`${stake ? "Stake" : "Unstake"} ${farmName(farm)}`}>
      <div className="space-y-4 p-5" data-testid="farm-modal">
        <div className="rounded-2xl border border-line bg-white/[0.03] p-4">
          <div className="mb-2 flex items-center justify-between text-xs text-muted">
            <span>{stake ? "Amount to stake" : "Amount to unstake"}</span>
            <button className="font-medium text-brand hover:underline" onClick={() => setText(formatInput(max, 18, 18))} data-testid="farm-max">
              {stake ? "Balance" : "Staked"}: <span className="tabular" data-testid="farm-max-value" data-value={max.toString()}>{formatAmount(max, 18, 8)}</span> · MAX
            </button>
          </div>
          <input className="tabular w-full bg-transparent text-3xl font-semibold outline-none placeholder:text-faint" inputMode="decimal" placeholder="0.0" value={text}
            onChange={(e) => /^\d*\.?\d*$/.test(e.target.value) && setText(e.target.value)} data-testid="farm-amount" autoFocus aria-label="Amount" />
        </div>
        {!stake && u.pending !== "0" && <p className="text-xs text-muted">Unstaking also pays out your pending {reward?.symbol} ({formatAmount(big(u.pending), 18)}).</p>}
        {stake && farm.kind === "lp" && max === 0n && (
          <p className="text-xs text-muted">You have no LP tokens. <Link className="text-brand hover:underline" href={`/liquidity?a=${farm.token0?.symbol}&b=${farm.token1?.symbol}`}>Add liquidity first →</Link></p>
        )}
        <button className="btn-primary w-full" disabled={!!err || !!working} onClick={submit} data-testid="farm-confirm">
          {working ? "Confirm in wallet…" : err ? err : needsApproval ? `Approve & stake ${label}` : stake ? "Stake" : "Unstake"}
        </button>
      </div>
    </Modal>
  );
}

function FarmCard({ f, reward, connected }: { f: ApiFarm; reward: ApiToken | null; connected: boolean }) {
  const { busy, harvest } = useFarm();
  const [modal, setModal] = useState<"stake" | "unstake" | null>(null);
  const u = f.user;
  const staked = u ? big(u.staked) : 0n;
  const pending = u ? big(u.pending) : 0n;
  return (
    <li className="card p-5" data-testid="farm-row" data-pid={f.pid} data-kind={f.kind} data-name={farmName(f)}>
      <div className="flex flex-wrap items-center gap-3">
        {f.kind === "lp" ? <PairIcons a={f.token0 ?? undefined} b={f.token1 ?? undefined} size={36} /> : <TokenIcon token={f.token ?? undefined} size={36} />}
        <div>
          <p className="text-lg font-semibold">{farmName(f)}</p>
          <p className="text-xs text-muted">{f.kind === "lp" ? "Stake LP tokens" : "Stake & earn the same token"} · earn {reward?.symbol}</p>
        </div>
        <div className="ml-auto text-right">
          <p className="label">APR{f.aprProjected && <span title="No one has staked yet: assumes $100k staked"> *</span>}</p>
          <p className="tabular text-2xl font-bold text-up" data-testid="farm-apr" data-value={f.apr}>{fmtApr(f.apr)}</p>
        </div>
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        <div><dt className="label">Total staked</dt><dd className="tabular mt-1 font-semibold" data-testid="farm-tvl" data-value={f.tvlUsd}>{fmtUsd(f.tvlUsd)}</dd></div>
        <div><dt className="label">Emission</dt><dd className="tabular mt-1 font-semibold">{formatAmount(BigInt(Math.round(f.rewardPerDay * 1e6)) * 10n ** 12n, 18)} {reward?.symbol}/day</dd></div>
        <div><dt className="label">Your stake</dt><dd className="tabular mt-1 font-semibold" data-testid="farm-staked" data-value={staked.toString()}>{connected ? fmtUsd(u?.stakedUsd ?? 0) : "-"}</dd></div>
        <div><dt className="label">Pending reward</dt><dd className="tabular mt-1 font-semibold" data-testid="farm-pending" data-value={pending.toString()}>{connected ? `${formatAmount(pending, 18)} ${reward?.symbol ?? ""}` : "-"}</dd></div>
      </dl>
      {f.kind === "lp" && <p className="mt-2 text-xs text-muted">Plus {f.poolApr.toFixed(1)}% trading-fee APR you already earn as a liquidity provider.</p>}

      <div className="mt-4 flex flex-wrap gap-2">
        <button className="btn-primary !py-2" disabled={!connected} onClick={() => setModal("stake")} data-testid="farm-stake-btn">Stake</button>
        <button className="btn-secondary !py-2" disabled={!connected || staked === 0n} onClick={() => setModal("unstake")} data-testid="farm-unstake-btn">Unstake</button>
        <button className="btn-secondary !py-2" disabled={!connected || pending === 0n || busy === `${f.pid}:harvest`} onClick={() => harvest(f.pid)} data-testid="farm-harvest-btn">
          {busy === `${f.pid}:harvest` ? "Harvesting…" : "Harvest"}
        </button>
        {f.kind === "lp" && <Link href={`/liquidity?a=${f.token0?.symbol}&b=${f.token1?.symbol}`} className={cn("btn-ghost !py-2 text-sm")}>Get LP tokens</Link>}
      </div>
      {modal && u && <StakeModal farm={f} mode={modal} reward={reward} onClose={() => setModal(null)} />}
    </li>
  );
}

export default function FarmsPage() {
  const mounted = useMounted();
  const { address, isConnected } = useAccount();
  const { openConnectModal } = useConnectModal();
  const q = useQuery({ queryKey: ["farms", address ?? null], queryFn: () => api.farms(address), refetchInterval: 6_000, enabled: FARMS_ENABLED });
  const d = q.data;

  if (!FARMS_ENABLED) return <div className="card"><EmptyState title="Farms are not deployed on this network" /></div>;
  const totalPendingUsd = (d?.farms ?? []).reduce((s, f) => s + (f.user?.pendingUsd ?? 0), 0);
  const totalStakedUsd = (d?.farms ?? []).reduce((s, f) => s + (f.user?.stakedUsd ?? 0), 0);

  return (
    <div className="space-y-6" data-testid="farms-page" data-ready={String(!!d)}>
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Farms</h1>
        <p className="mt-1 text-sm text-muted">Stake your LP tokens to earn {d?.rewardToken?.symbol ?? "NOVA"} on top of trading fees. Withdraw any time.</p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Total value staked" value={<span data-testid="farms-total-tvl" data-value={d?.totalTvlUsd ?? 0}>{fmtUsd(d?.totalTvlUsd)}</span>} loading={!d} />
        <StatCard label="Rewards emitted" value={<span data-testid="farms-emission">{d ? formatAmount(BigInt(Math.round(d.rewardPerDay)) * 10n ** 18n, 18) : "-"} {d?.rewardToken?.symbol}/day</span>} sub={d?.rewardToken ? `${fmtUsd(d.rewardPerDay * d.rewardToken.priceUsd)} per day` : undefined} loading={!d} />
        <StatCard label="Your staked value" value={<span data-testid="farms-my-staked" data-value={totalStakedUsd}>{mounted && isConnected ? fmtUsd(totalStakedUsd) : "-"}</span>} loading={!d} />
        <StatCard label="Unclaimed rewards" value={<span data-testid="farms-my-pending" data-value={totalPendingUsd}>{mounted && isConnected ? fmtUsd(totalPendingUsd) : "-"}</span>} loading={!d} />
      </div>

      {mounted && !isConnected && (
        <div className="card flex flex-wrap items-center justify-between gap-3 p-4 text-sm"><span className="text-muted">Connect your wallet to stake and see your rewards.</span><button className="btn-primary !py-2" onClick={() => openConnectModal?.()}>Connect wallet</button></div>
      )}

      {!d ? <Skeleton className="h-56" /> : d.farms.length === 0 ? <div className="card"><EmptyState title="No farms yet" /></div> : (
        <ul className="space-y-3" data-testid="farm-list">
          {d.farms.map((f) => <FarmCard key={f.pid} f={f} reward={d.rewardToken} connected={mounted && isConnected} />)}
        </ul>
      )}
    </div>
  );
}
