"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { erc20Abi } from "viem";
import { ConnectButton } from "@rainbow-me/rainbowkit";
import { useAccount, useReadContract, useWriteContract } from "wagmi";
import { lpFarmAbi } from "@dex/abi";
import { PairIcons, Select, Skeleton, TokenIcon, type SelectOption } from "@/components/ui";
import { useAdminData, useAdminTx } from "@/hooks/useAdminData";
import type { AdminOverview } from "@/lib/admin";
import { api } from "@/lib/api";
import { useChainConfig } from "@/hooks/useAdminSession";
import { formatAmount, fmtUsd, parseAmount } from "@/lib/format";
import type { ApiFarm } from "@/lib/types";

const name = (f: ApiFarm) => (f.kind === "lp" ? `${f.token0?.symbol} / ${f.token1?.symbol}` : f.token?.symbol ?? "?");

function AllocRow({ f, onSave, disabled }: { f: ApiFarm; onSave: (pid: number, v: number) => Promise<boolean>; disabled: boolean }) {
  const [v, setV] = useState(f.allocPoint);
  return (
    <tr className="transition hover:bg-white/[0.025]" data-testid="adm-farm-row" data-pid={f.pid} data-alloc={f.allocPoint} data-name={name(f)}>
      <td className="td"><span className="flex items-center gap-2">{f.kind === "lp" ? <PairIcons a={f.token0 ?? undefined} b={f.token1 ?? undefined} size={24} /> : <TokenIcon token={f.token ?? undefined} size={24} />}<span className="font-medium">{name(f)}</span></span></td>
      <td className="td tabular text-right text-muted">{(f.allocShare * 100).toFixed(1)}%</td>
      <td className="td tabular text-right text-muted">{fmtUsd(f.tvlUsd)}</td>
      <td className="td tabular text-right text-muted">{f.apr >= 10_000 ? `${(f.apr / 1000).toFixed(0)}k` : f.apr.toFixed(1)}%</td>
      <td className="td text-right">
        <span className="inline-flex items-center gap-2">
          <input className="input tabular !w-20 !py-1 text-right" inputMode="numeric" value={v} onChange={(e) => /^\d*$/.test(e.target.value) && setV(e.target.value)} data-testid={`adm-alloc-input-${f.pid}`} aria-label={`Allocation points for ${name(f)}`} />
          <button className="btn-secondary !px-3 !py-1 text-xs" disabled={disabled || v === "" || v === f.allocPoint} onClick={() => onSave(f.pid, Number(v))} data-testid={`adm-alloc-save-${f.pid}`}>Save</button>
        </span>
      </td>
    </tr>
  );
}

export function FarmAdmin({ token, onExpire }: { token: string; onExpire: () => void }) {
  const { address } = useAccount();
  const ov = useAdminData<AdminOverview>("/v1/admin/overview", token, onExpire);
  const farms = useQuery({ queryKey: ["farms", address ?? null], queryFn: () => api.farms(address), refetchInterval: 6000 });
  const pools = useQuery({ queryKey: ["pools", "admin"], queryFn: () => api.pools({ limit: 100 }) });
  const tx = useAdminTx(token);
  const { contracts } = useChainConfig();
  const { writeContractAsync } = useWriteContract();
  const [emission, setEmission] = useState("");
  const [fund, setFund] = useState("");
  const [addPair, setAddPair] = useState("");
  const [addAlloc, setAddAlloc] = useState("10");
  const reward = farms.data?.rewardToken;
  const bal = useReadContract({ address: reward?.address as `0x${string}`, abi: erc20Abi, functionName: "balanceOf", args: [address!], query: { enabled: !!reward && !!address, refetchInterval: 8000 } });

  const f = ov.data?.farm;
  if (!f || !farms.data) return <Skeleton className="h-72" />;
  const isOwner = !!address && address.toLowerCase() === f.owner;
  const inFarm = new Set(farms.data.farms.map((x) => x.lpToken));
  const candidates = (pools.data?.pools ?? []).filter((p) => !inFarm.has(p.address));
  const amt = parseAmount(emission, 18), fundAmt = parseAmount(fund, 18);
  const send = <A extends "setRewardPerSecond" | "setAllocPoint" | "addPool">(fn: A, args: any) =>
    () => writeContractAsync({ address: contracts.farm, abi: lpFarmAbi, functionName: fn as any, args } as any);

  const poolOptions: SelectOption[] = candidates.map((p) => ({
    value: p.address,
    label: `${p.token0.symbol} / ${p.token1.symbol}`,
    description: p.address.slice(0, 10) + "…" + p.address.slice(-4),
    searchText: `${p.token0.symbol} ${p.token1.symbol} ${p.address}`,
    icon: <PairIcons a={p.token0} b={p.token1} size={22} />,
    meta: <span className="tabular text-xs font-semibold text-muted">{fmtUsd(p.tvlUsd)}</span>,
  }));

  return (
    <div className="space-y-6" data-testid="admin-farms">
      {!address && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand/30 bg-brand/10 px-4 py-3 text-sm" data-testid="adm-connect-wallet">
          <p>Farm changes are on-chain transactions. Connect the owner wallet ({f.owner.slice(0, 8)}…) to make them.</p>
          <ConnectButton label="Connect wallet" showBalance={false} />
        </div>
      )}
      {address && !isOwner && (
        <p className="rounded-xl border border-warn/30 bg-warn/10 px-4 py-3 text-sm text-warn" data-testid="adm-owner-warning">
          The connected wallet is not the farm owner ({f.owner.slice(0, 8)}…). Changes will be rejected by the contract. Connect the owner wallet.
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card space-y-3 p-5">
          <h2 className="font-semibold">Emission rate</h2>
          <p className="text-sm text-muted">Now paying <span className="tabular text-ink" data-testid="adm-emission-current" data-value={f.rewardPerDay}>{f.rewardPerDay.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span> {reward?.symbol}/day, split across pools by allocation.</p>
          <div className="flex gap-2">
            <input className="input tabular" placeholder="New amount per day" inputMode="decimal" value={emission} onChange={(e) => /^\d*\.?\d*$/.test(e.target.value) && setEmission(e.target.value)} data-testid="adm-emission-input" />
            <button className="btn-primary !py-2" disabled={!isOwner || amt === undefined} data-testid="adm-emission-save"
              onClick={async () => { if (await tx("Updating emission", "Emission updated", "farm_set_emission", { perDay: emission }, send("setRewardPerSecond", [(amt ?? 0n) / 86400n]))) setEmission(""); }}>Update</button>
          </div>
          {f.runwayDays !== null && f.runwayDays < 30 && <p className="text-xs text-warn">Low runway: fund the farm or lower the rate.</p>}
        </section>

        <section className="card space-y-3 p-5">
          <h2 className="font-semibold">Fund the farm</h2>
          <p className="text-sm text-muted">Holds <span className="tabular text-ink" data-testid="adm-avail" data-value={f.availableRewards}>{formatAmount(BigInt(f.availableRewards), 18)}</span> {reward?.symbol} for rewards. Your balance: <span className="tabular" data-testid="adm-admin-bal">{formatAmount(bal.data as bigint | undefined, 18)}</span>.</p>
          <div className="flex gap-2">
            <input className="input tabular" placeholder={`${reward?.symbol ?? "Reward"} to add`} inputMode="decimal" value={fund} onChange={(e) => /^\d*\.?\d*$/.test(e.target.value) && setFund(e.target.value)} data-testid="adm-fund-amount" />
            <button className="btn-primary !py-2" disabled={fundAmt === undefined || fundAmt <= 0n || ((bal.data as bigint | undefined) ?? 0n) < fundAmt} data-testid="adm-fund-btn"
              onClick={async () => { if (await tx("Funding farm", "Farm funded", "farm_fund", { amount: fund }, () => writeContractAsync({ address: reward!.address as `0x${string}`, abi: erc20Abi, functionName: "transfer", args: [contracts.farm, fundAmt!] }))) setFund(""); }}>Add</button>
          </div>
        </section>
      </div>

      <section className="card overflow-x-auto">
        <h2 className="border-b border-line px-5 py-3 font-semibold">Farms and allocation</h2>
        <table className="w-full min-w-[640px]">
          <thead className="border-b border-line"><tr><th className="th">Farm</th><th className="th text-right">Share</th><th className="th text-right">Staked</th><th className="th text-right">APR</th><th className="th text-right">Allocation points</th></tr></thead>
          <tbody className="divide-y divide-line">
            {farms.data.farms.map((x) => (
              <AllocRow key={`${x.pid}:${x.allocPoint}`} f={x} disabled={!isOwner}
                onSave={(pid, v) => tx(`Updating allocation #${pid}`, "Allocation updated", "farm_set_alloc", { pid, allocPoint: v }, send("setAllocPoint", [BigInt(pid), BigInt(v)]))} />
            ))}
          </tbody>
        </table>
        <p className="border-t border-line px-5 py-3 text-xs text-muted">A pool&apos;s share = its points divided by the total. Set a pool to 0 to stop its rewards without removing it.</p>
      </section>

      <section className="card space-y-3 p-5">
        <h2 className="font-semibold">Add a farm</h2>
        {candidates.length === 0 ? <p className="text-sm text-muted" data-testid="adm-add-none">Every pool already has a farm.</p> : (
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-[240px] flex-1 space-y-1.5 sm:max-w-sm">
              <span className="label block">Liquidity pool</span>
              <Select
                value={addPair}
                onChange={setAddPair}
                options={poolOptions}
                placeholder="Choose a pool…"
                menuTitle="Eligible LP pools"
                searchable
                searchPlaceholder="Search pair…"
                testId="adm-add-select"
                minMenuWidth={300}
              />
            </div>
            <div className="w-32 space-y-1.5">
              <span className="label block">Alloc points</span>
              <input className="input tabular min-h-[42px]" inputMode="numeric" value={addAlloc} onChange={(e) => /^\d*$/.test(e.target.value) && setAddAlloc(e.target.value)} aria-label="Allocation points" data-testid="adm-add-alloc" />
            </div>
            <button className="btn-primary min-h-[42px] px-5" disabled={!isOwner || !addPair || addAlloc === ""} data-testid="adm-add-btn"
              onClick={async () => { if (await tx("Adding farm", "Farm added", "farm_add_pool", { pool: addPair, allocPoint: Number(addAlloc) }, send("addPool", [addPair, BigInt(addAlloc)]))) setAddPair(""); }}>Add farm</button>
          </div>
        )}
      </section>
    </div>
  );
}
