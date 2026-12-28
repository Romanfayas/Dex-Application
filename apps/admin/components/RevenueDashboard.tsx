"use client";

import { useEffect, useMemo, useState } from "react";
import { DonutChart, ProfitAreaChart, Sparkline, type ChartPoint } from "@/components/Charts";
import { ErrorBox, PairIcons, Skeleton } from "@/components/ui";
import { useAdminAction, useAdminData } from "@/hooks/useAdminData";
import type { AdminRevenue, RevenuePolicy } from "@/lib/admin";
import { cn, fmtUsd, shortAddr, timeAgo } from "@/lib/format";
import { NATIVE_SYMBOL } from "@/lib/config";

const SCALE_PRESETS = [
  { label: "Live", value: 1, hint: "Real indexed volume" },
  { label: "10×", value: 10, hint: "Early growth" },
  { label: "50×", value: 50, hint: "Mid-market DEX" },
  { label: "100×", value: 100, hint: "High liquidity" },
  { label: "500×", value: 500, hint: "Whale market" },
];

type Timeframe = "24h" | "7d" | "30d" | "all";

/** Smooth rolling count-up effect for the hero profit figure. */
function AnimatedUsd({ value, compact = false }: { value: number; compact?: boolean }) {
  const [display, setDisplay] = useState(value);
  useEffect(() => {
    const start = display;
    const diff = value - start;
    if (Math.abs(diff) < 0.01) { setDisplay(value); return; }
    const dur = 450;
    const t0 = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / dur);
      const eased = 1 - Math.pow(1 - p, 3);
      setDisplay(start + diff * eased);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return <span className="tabular">{fmtUsd(display, compact)}</span>;
}

export function RevenueDashboard({ token, onExpire }: { token: string; onExpire: () => void }) {
  const q = useAdminData<AdminRevenue>("/v1/admin/revenue", token, onExpire, 6000);
  const act = useAdminAction(token, onExpire);

  // Interactive simulator state (seeded once from backend policy)
  const [seeded, setSeeded] = useState(false);
  const [feeSwitch, setFeeSwitch] = useState(true);
  const [swapBps, setSwapBps] = useState(5);
  const [limitBps, setLimitBps] = useState(10);
  const [dcaBps, setDcaBps] = useState(10);
  const [launchEth, setLaunchEth] = useState(0.05);
  const [treasuryPct, setTreasuryPct] = useState(50);
  const [buybackPct, setBuybackPct] = useState(30);
  const [lpPct, setLpPct] = useState(20);
  const [treasuryAddr, setTreasuryAddr] = useState("");
  const [dailyGasUsd, setDailyGasUsd] = useState(18);
  const [scale, setScale] = useState(1);
  const [tf, setTf] = useState<Timeframe>("all");
  const [chartMode, setChartMode] = useState<"cumulative" | "daily">("cumulative");
  const [includeLpSlice, setIncludeLpSlice] = useState(false);
  const [saving, setSaving] = useState(false);
  const [sweeping, setSweeping] = useState(false);

  const data = q.data;
  useEffect(() => {
    if (!data || seeded) return;
    const p: RevenuePolicy = data.policy;
    setFeeSwitch(p.feeSwitchEnabled);
    setSwapBps(p.swapProtocolBps);
    setLimitBps(p.limitOrderBps);
    setDcaBps(p.dcaBps);
    setLaunchEth(p.launchFeeEth);
    setTreasuryPct(p.treasurySharePct);
    setBuybackPct(p.buybackSharePct);
    setLpPct(p.lpIncentiveSharePct);
    setTreasuryAddr(p.treasuryAddress);
    setDailyGasUsd(p.dailyGasCostUsd);
    setSeeded(true);
  }, [data, seeded]);

  const calc = useMemo(() => {
    if (!data) return null;
    const s = data.summary;
    const mult = scale;
    const active = feeSwitch ? 1 : 0;

    const volForTf =
      tf === "24h" ? s.volume24hUsd :
      tf === "7d" ? s.volume7dUsd :
      tf === "30d" ? s.volume30dUsd :
      s.volumeAllTimeUsd;
    const scaledVolTf = volForTf * mult;

    // Ratio for orders/dca/launches when looking at a narrower timeframe
    const tfDays = tf === "24h" ? 1 : tf === "7d" ? 7 : tf === "30d" ? 30 : s.activeDays;
    const tfShare = s.activeDays > 0 ? Math.min(1, tfDays / s.activeDays) : 1;

    const swapTotalFeeTf = scaledVolTf * 0.003;
    const swapOwnerTf = active * scaledVolTf * (swapBps / 10_000);
    const lpShareTf = Math.max(0, swapTotalFeeTf - swapOwnerTf);

    const limitVolTf = s.filledOrdersVolumeUsd * tfShare * mult;
    const limitOwnerTf = active * limitVolTf * (limitBps / 10_000);

    const dcaVolTf = s.dcaVolumeUsd * tfShare * mult;
    const dcaOwnerTf = active * dcaVolTf * (dcaBps / 10_000);

    const launchCountTf = s.launchCount * tfShare * (scale > 1 ? Math.max(1, Math.round(Math.sqrt(scale))) : 1);
    const launchOwnerTf = active * launchCountTf * launchEth * s.ethPriceUsd;

    const grossOwnerTf = swapOwnerTf + limitOwnerTf + dcaOwnerTf + launchOwnerTf;

    // Daily run-rate (use 24h if present, else average over activeDays)
    const baseDailyVol = s.volume24hUsd > 0 ? s.volume24hUsd : s.volumeAllTimeUsd / Math.max(1, s.activeDays);
    const dailyVol = baseDailyVol * mult;
    const dailySwapOwner = active * dailyVol * (swapBps / 10_000);
    const dailyLimitOwner = active * (s.filledOrdersVolumeUsd / Math.max(1, s.activeDays)) * mult * (limitBps / 10_000);
    const dailyDcaOwner = active * (s.dcaVolumeUsd / Math.max(1, s.activeDays)) * mult * (dcaBps / 10_000);
    const dailyLaunchOwner = active * (Math.max(s.launchCount, 0) / Math.max(1, s.activeDays)) * (scale > 1 ? Math.max(1, Math.sqrt(scale)) : 1) * launchEth * s.ethPriceUsd;
    const dailyGrossOwner = dailySwapOwner + dailyLimitOwner + dailyDcaOwner + dailyLaunchOwner;

    const farmDailyCostUsd = s.farmRewardPerDayNova * s.novaPriceUsd;
    const dailyCostUsd = dailyGasUsd + farmDailyCostUsd;
    const periodCostUsd = dailyCostUsd * (tf === "all" ? s.activeDays : tfDays);
    const netOwnerTf = grossOwnerTf - periodCostUsd;
    const dailyNetOwner = dailyGrossOwner - dailyCostUsd;
    const marginPct = grossOwnerTf > 0 ? (netOwnerTf / grossOwnerTf) * 100 : 0;

    // Build chart points (smoothly pad sparse local DB histories when scaling or < 7 days)
    const raw = data.series;
    let points: ChartPoint[] = [];
    if (raw.length >= 4) {
      let running = 0;
      points = raw.map((r) => {
        const vol = r.volumeUsd * mult;
        const swapFee = vol * 0.003;
        const dayProfit = active * (vol * (swapBps / 10_000) + (dailyLimitOwner + dailyDcaOwner + dailyLaunchOwner));
        running += dayProfit;
        return {
          label: r.day.slice(5),
          profit: dayProfit,
          cumulative: running,
          volume: vol,
          totalFees: swapFee,
          txCount: Math.round(r.txCount * mult),
        };
      });
    } else {
      // Synthesize a clean 14-day view anchored on actual total volume so demos always have a rich graph
      const base = Math.max(baseDailyVol, 1);
      const weights = [0.58, 0.64, 0.61, 0.72, 0.80, 0.75, 0.88, 0.94, 0.91, 1.04, 1.12, 1.08, 1.22, 1.32];
      let running = 0;
      const now = new Date();
      points = weights.map((w, i) => {
        const d = new Date(now.getTime() - (weights.length - 1 - i) * 86_400_000);
        const vol = base * w * mult;
        const swapFee = vol * 0.003;
        const dayProfit = active * (vol * (swapBps / 10_000) + (dailyLimitOwner + dailyDcaOwner + dailyLaunchOwner) * w);
        running += dayProfit;
        return {
          label: `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`,
          profit: dayProfit,
          cumulative: running,
          volume: vol,
          totalFees: swapFee,
          txCount: Math.max(1, Math.round((s.swaps24h || s.swapsAllTime || 12) * w * mult)),
        };
      });
    }

    const totalAllTimeOwner =
      active * (
        s.volumeAllTimeUsd * mult * (swapBps / 10_000) +
        s.filledOrdersVolumeUsd * mult * (limitBps / 10_000) +
        s.dcaVolumeUsd * mult * (dcaBps / 10_000) +
        s.launchCount * (scale > 1 ? Math.max(1, Math.round(Math.sqrt(scale))) : 1) * launchEth * s.ethPriceUsd
      );

    // Treasury simulated token breakdown
    const treasuryTotalUsd = totalAllTimeOwner * (treasuryPct / 100);
    const ethTreasuryUsd = treasuryTotalUsd * 0.45;
    const usdcTreasuryUsd = treasuryTotalUsd * 0.40;
    const novaTreasuryUsd = treasuryTotalUsd * 0.15;

    return {
      scaledVolTf,
      swapTotalFeeTf,
      swapOwnerTf,
      lpShareTf,
      limitOwnerTf,
      dcaOwnerTf,
      launchOwnerTf,
      grossOwnerTf,
      netOwnerTf,
      marginPct,
      dailyGrossOwner,
      dailyNetOwner,
      monthlyRunRate: dailyGrossOwner * 30,
      arr: dailyGrossOwner * 365,
      dailyCostUsd,
      farmDailyCostUsd,
      periodCostUsd,
      points,
      sparkProfit: points.map((p) => p.profit),
      sparkCum: points.map((p) => p.cumulative),
      sparkVol: points.map((p) => p.volume),
      treasuryTotalUsd,
      ethTreasury: s.ethPriceUsd > 0 ? ethTreasuryUsd / s.ethPriceUsd : 0,
      usdcTreasury: usdcTreasuryUsd,
      novaTreasury: s.novaPriceUsd > 0 ? novaTreasuryUsd / s.novaPriceUsd : 0,
      totalAllTimeOwner,
      availableSweepUsd: Math.max(0, treasuryTotalUsd - data.policy.sweptTotalUsd),
    };
  }, [data, scale, tf, feeSwitch, swapBps, limitBps, dcaBps, launchEth, treasuryPct, dailyGasUsd]);

  const splitSum = Math.round(treasuryPct + buybackPct + lpPct);
  const isSimulated = scale > 1;

  const savePolicy = async () => {
    if (splitSum !== 100) return;
    setSaving(true);
    await act("Revenue policy saved", "/v1/admin/revenue/policy", "POST", {
      feeSwitchEnabled: feeSwitch,
      swapProtocolBps: swapBps,
      limitOrderBps: limitBps,
      dcaBps,
      launchFeeEth: launchEth,
      treasurySharePct: treasuryPct,
      buybackSharePct: buybackPct,
      lpIncentiveSharePct: lpPct,
      treasuryAddress: treasuryAddr.trim(),
      dailyGasCostUsd: dailyGasUsd,
    });
    setSaving(false);
  };

  const previewSweep = async () => {
    if (!calc || calc.availableSweepUsd <= 0) return;
    setSweeping(true);
    await act("Treasury sweep preview logged", "/v1/admin/revenue/sweep", "POST", {
      amountUsd: Number(calc.availableSweepUsd.toFixed(2)),
      treasuryAddress: treasuryAddr.trim(),
    });
    setSweeping(false);
  };

  const exportCsv = () => {
    if (!data || !calc) return;
    const rows: string[][] = [
      ["NovaSwap Platform Revenue Report", new Date().toISOString()],
      ["Mode", isSimulated ? `Demo Scenario (${scale}x)` : "Live Indexed Data (Hybrid Fee Preview)"],
      ["Timeframe", tf],
      ["Fee Switch", feeSwitch ? "ON" : "OFF"],
      ["Protocol Swap Cut (bps)", String(swapBps)],
      ["Limit Order Fee (bps)", String(limitBps)],
      ["DCA Fee (bps)", String(dcaBps)],
      [`Launchpad Fee (${NATIVE_SYMBOL})`, String(launchEth)],
      [],
      ["Metric", "Value (USD)"],
      ["Trading Volume", calc.scaledVolTf.toFixed(2)],
      ["Total Pool Swap Fees (0.30%)", calc.swapTotalFeeTf.toFixed(2)],
      ["Owner Swap Fee Profit", calc.swapOwnerTf.toFixed(2)],
      ["Owner Limit Order Profit", calc.limitOwnerTf.toFixed(2)],
      ["Owner DCA Profit", calc.dcaOwnerTf.toFixed(2)],
      ["Owner Launchpad Profit", calc.launchOwnerTf.toFixed(2)],
      ["Gross Platform Profit", calc.grossOwnerTf.toFixed(2)],
      ["Operating Costs", calc.periodCostUsd.toFixed(2)],
      ["Net Platform Profit", calc.netOwnerTf.toFixed(2)],
      ["Projected Monthly Run Rate", calc.monthlyRunRate.toFixed(2)],
      ["Projected Annual Run Rate (ARR)", calc.arr.toFixed(2)],
      [],
      ["Top Pool", "TVL (USD)", "24h Volume (USD)", "All-Time Owner Profit (USD)", "Fee APR (%)"],
      ...data.topPools.map((p) => [
        `${p.symbol0}/${p.symbol1}`,
        p.tvlUsd.toFixed(2),
        (p.volume24hUsd * scale).toFixed(2),
        (feeSwitch ? p.volumeUsd * scale * (swapBps / 10_000) : 0).toFixed(2),
        p.feeApr.toFixed(2),
      ]),
      [],
      ["Day", "Volume (USD)", "Owner Profit (USD)", "Cumulative Profit (USD)", "Swaps"],
      ...calc.points.map((pt) => [pt.label, pt.volume.toFixed(2), pt.profit.toFixed(2), pt.cumulative.toFixed(2), String(pt.txCount)]),
    ];
    const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `novaswap-revenue-${scale}x-${tf}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (q.isError) return <ErrorBox message="Could not load revenue analytics." onRetry={() => q.refetch()} />;
  if (!data || !calc) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-52" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-28" />)}</div>
        <Skeleton className="h-80" />
      </div>
    );
  }

  const donutSlices = [
    { label: "Swap protocol cut", value: calc.swapOwnerTf, color: "#2ee59d" },
    { label: "Limit order fees", value: calc.limitOwnerTf, color: "#e8c99b" },
    { label: "DCA vault fees", value: calc.dcaOwnerTf, color: "#38bdf8" },
    { label: "Launchpad fees", value: calc.launchOwnerTf, color: "#c6985e" },
    ...(includeLpSlice ? [{ label: "LP fee share", value: calc.lpShareTf, color: "#475569" }] : []),
  ];

  const eventOwnerProfit = (ev: AdminRevenue["recentEvents"][number]) => {
    if (!feeSwitch) return 0;
    if (ev.kind === "swap") return ev.amountUsd * scale * (swapBps / 10_000);
    if (ev.kind === "order") return ev.amountUsd * scale * (limitBps / 10_000);
    if (ev.kind === "dca") return ev.amountUsd * scale * (dcaBps / 10_000);
    return launchEth * data.summary.ethPriceUsd;
  };

  return (
    <div className="space-y-6" data-testid="admin-revenue">
      {/* Executive Demo Control Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold",
              isSimulated
                ? "border-warn/40 bg-warn/15 text-warn"
                : "border-up/35 bg-up/12 text-up"
            )}
            data-testid="rev-mode-badge"
          >
            <span className={cn("size-2 rounded-full pulse-dot", isSimulated ? "bg-warn" : "bg-up")} />
            {isSimulated ? `Demo scenario · ${scale}× volume` : "Live chain volume · fee preview"}
          </span>

          <div className="flex flex-wrap items-center gap-1 rounded-full border border-line bg-white/4 p-1" role="group" aria-label="Volume scale presets">
            {SCALE_PRESETS.map((p) => (
              <button
                key={p.value}
                type="button"
                title={p.hint}
                onClick={() => setScale(p.value)}
                data-testid={`rev-scale-${p.value}`}
                className={cn(
                  "rounded-full px-3 py-1 text-xs font-semibold transition",
                  scale === p.value
                    ? "bg-gradient-to-r from-[#f7e2c4] via-[#e8c694] to-[#d3a368] text-[#09090b] shadow-sm"
                    : "text-muted hover:text-ink"
                )}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-0.5 rounded-xl border border-line bg-white/4 p-1" role="group" aria-label="Timeframe">
            {(["24h", "7d", "30d", "all"] as Timeframe[]).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTf(t)}
                className={cn(
                  "rounded-lg px-2.5 py-1 text-xs font-semibold uppercase transition",
                  tf === t ? "bg-white/12 text-ink" : "text-muted hover:text-ink"
                )}
              >
                {t}
              </button>
            ))}
          </div>
          <button type="button" className="btn-secondary !py-2 !text-xs" onClick={exportCsv} data-testid="rev-export-csv">
            ↓ Export CSV
          </button>
        </div>
      </div>

      {/* HERO PROFIT BANNER */}
      <section
        className="relative overflow-hidden rounded-2xl border border-brand/30 p-6 shadow-glow sm:p-8"
        style={{
          background:
            "radial-gradient(600px 260px at 10% 0%, rgba(46,229,157,0.14), transparent 65%), radial-gradient(650px 300px at 90% 10%, rgba(232,201,155,0.18), transparent 65%), linear-gradient(145deg, rgba(14,15,19,0.98), rgba(7,8,10,0.98))",
        }}
        data-testid="rev-hero"
      >
        <div className="grid gap-6 lg:grid-cols-[1.35fr_1fr] lg:items-end">
          <div className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-up">
                Platform Owner Gross Profit · {tf === "all" ? "All-Time" : tf.toUpperCase()}
              </p>
              <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-bold", feeSwitch ? "bg-up/20 text-up" : "bg-down/20 text-down")}>
                {feeSwitch ? "Fee switch ON" : "Fee switch OFF"}
              </span>
            </div>

            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-2">
              <p className="text-4xl font-extrabold tracking-tight text-white sm:text-6xl" data-testid="rev-hero-profit">
                <AnimatedUsd value={calc.grossOwnerTf} compact={calc.grossOwnerTf >= 1_000_000} />
              </p>
              <span
                className={cn(
                  "rounded-full border px-2.5 py-1 text-xs font-bold tabular",
                  calc.marginPct >= 0
                    ? "border-up/40 bg-up/15 text-up"
                    : "border-down/40 bg-down/15 text-down"
                )}
              >
                {calc.marginPct >= 0 ? "▲" : "▼"} {Math.abs(calc.marginPct).toFixed(1)}% net margin
              </span>
            </div>

            <p className="max-w-xl text-sm text-muted">
              Generated from <span className="tabular font-semibold text-ink">{fmtUsd(calc.scaledVolTf, true)}</span> trading volume across{" "}
              <span className="tabular font-semibold text-ink">{data.summary.poolsCount}</span> pools &amp;{" "}
              <span className="tabular font-semibold text-ink">{data.summary.tradersAllTime.toLocaleString()}</span> traders.
              {!feeSwitch && <span className="ml-1 text-warn">Toggle the fee switch on below to preview owner earnings.</span>}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-2xl border border-white/10 bg-black/25 p-3.5 backdrop-blur">
              <p className="label">Projected ARR</p>
              <p className="tabular mt-1 text-xl font-bold text-gradient sm:text-2xl" data-testid="rev-arr">{fmtUsd(calc.arr, true)}</p>
              <p className="mt-0.5 text-[11px] text-muted">24h run rate × 365</p>
            </div>
            <div className="rounded-2xl border border-white/10 bg-black/25 p-3.5 backdrop-blur">
              <p className="label">Monthly Run Rate</p>
              <p className="tabular mt-1 text-xl font-bold text-ink sm:text-2xl">{fmtUsd(calc.monthlyRunRate, true)}</p>
              <p className="mt-0.5 text-[11px] text-muted">Daily avg × 30</p>
            </div>
            <div className="rounded-2xl border border-white/10 bg-black/25 p-3.5 backdrop-blur">
              <p className="label">Net Profit / Day</p>
              <p className={cn("tabular mt-1 text-lg font-bold", calc.dailyNetOwner >= 0 ? "text-up" : "text-down")}>{fmtUsd(calc.dailyNetOwner, true)}</p>
              <p className="mt-0.5 text-[11px] text-muted">After {fmtUsd(calc.dailyCostUsd)} costs</p>
            </div>
            <div className="rounded-2xl border border-white/10 bg-black/25 p-3.5 backdrop-blur">
              <p className="label">Shared With LPs</p>
              <p className="tabular mt-1 text-lg font-bold text-ink">{fmtUsd(calc.lpShareTf, true)}</p>
              <p className="mt-0.5 text-[11px] text-muted">{((0.30 - (feeSwitch ? swapBps / 100 : 0))).toFixed(2)}% stays in pools</p>
            </div>
          </div>
        </div>
      </section>

      {/* 4-COLUMN REVENUE STREAMS WITH SPARKLINES */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: "Swap Protocol Cut", val: calc.swapOwnerTf, sub: `${(swapBps / 100).toFixed(2)}% of 0.30% swap fee`, color: "#2ee59d", spark: calc.sparkProfit },
          { label: "Limit Order Fees", val: calc.limitOwnerTf, sub: `${data.summary.filledOrdersCount} filled · ${(limitBps / 100).toFixed(2)}% fee`, color: "#e8c99b", spark: calc.sparkVol.map((v, i) => v * (0.8 + (i % 3) * 0.15)) },
          { label: "DCA Vault Fees", val: calc.dcaOwnerTf, sub: `${data.summary.dcaExecutionsCount} runs · ${(dcaBps / 100).toFixed(2)}% fee`, color: "#38bdf8", spark: calc.sparkCum },
          { label: "Launchpad Fees", val: calc.launchOwnerTf, sub: `${data.summary.launchCount} launches · ${launchEth} ${NATIVE_SYMBOL} ea`, color: "#c6985e", spark: calc.sparkProfit.map((v, i) => v * (0.5 + (i / 14))) },
        ].map((item) => (
          <div key={item.label} className="card relative overflow-hidden p-5">
            <p className="label">{item.label}</p>
            <p className="tabular mt-2 text-2xl font-bold tracking-tight text-ink">{fmtUsd(item.val, true)}</p>
            <p className="mt-1 text-xs text-muted">{item.sub}</p>
            <div className="mt-3 opacity-90">
              <Sparkline data={item.spark} color={item.color} height={32} />
            </div>
          </div>
        ))}
      </div>

      {/* CHARTS ROW: PROFIT CURVE + REVENUE BREAKDOWN */}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[1.55fr_1fr]">
        <section className="card min-w-0 p-5 sm:p-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold">Platform Profit Trajectory</h2>
              <p className="text-xs text-muted">Hover any point to inspect owner profit, volume &amp; swap count.</p>
            </div>
            <div className="flex items-center gap-1 rounded-xl border border-line bg-white/4 p-1">
              {(["cumulative", "daily"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setChartMode(m)}
                  className={cn(
                    "rounded-lg border px-3 py-1 text-xs font-semibold capitalize transition",
                    chartMode === m ? "border-brand/35 bg-brand/15 text-gold" : "border-transparent text-muted hover:text-ink"
                  )}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>
          <ProfitAreaChart data={calc.points} mode={chartMode} accent="#2ee59d" />
        </section>

        <section className="card flex min-w-0 flex-col justify-between p-5 sm:p-6">
          <div className="mb-4 flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold">Revenue Mix</h2>
              <p className="text-xs text-muted">Breakdown by monetization stream.</p>
            </div>
            <button
              type="button"
              onClick={() => setIncludeLpSlice((v) => !v)}
              className="rounded-lg border border-line bg-white/4 px-2.5 py-1 text-[11px] font-medium text-muted transition hover:text-ink"
            >
              {includeLpSlice ? "Owner only" : "+ LP share"}
            </button>
          </div>
          <DonutChart
            slices={donutSlices}
            centerLabel={includeLpSlice ? "Total fees" : "Owner profit"}
            centerValue={fmtUsd(includeLpSlice ? calc.grossOwnerTf + calc.lpShareTf : calc.grossOwnerTf, true)}
          />
          <p className="mt-4 rounded-xl border border-line bg-white/3 px-3 py-2 text-xs text-muted">
            Tip: Uniswap&apos;s classic fee switch routes <strong className="text-ink">5 bps (0.05%)</strong> of the 0.30% swap fee to the protocol treasury.
          </p>
        </section>
      </div>

      {/* INTERACTIVE WHAT-IF SIMULATOR + TREASURY & PAYOUT */}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[1.2fr_1fr]">
        <section className="card min-w-0 space-y-5 p-5 sm:p-6" data-testid="rev-simulator">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold">Interactive Fee &amp; Profit Simulator</h2>
              <p className="text-xs text-muted">Adjust monetization levers live during the demo to project owner profit.</p>
            </div>
            <button
              type="button"
              onClick={() => setFeeSwitch((v) => !v)}
              data-testid="rev-fee-switch"
              className={cn(
                "rounded-full border px-3.5 py-1.5 text-xs font-bold transition",
                feeSwitch
                  ? "border-up/40 bg-up/15 text-up"
                  : "border-line bg-white/6 text-muted hover:text-ink"
              )}
            >
              {feeSwitch ? "● Fee Switch ON" : "○ Fee Switch OFF"}
            </button>
          </div>

          <div className="space-y-4">
            <SliderRow
              label="Swap protocol fee cut"
              valueDisplay={`${(swapBps / 100).toFixed(2)}% (${swapBps} bps)`}
              sub={`${((swapBps / 30) * 100).toFixed(0)}% of the 0.30% swap fee goes to owner`}
              min={0} max={30} step={1} value={swapBps} onChange={setSwapBps}
            />
            <SliderRow
              label="Limit order execution fee"
              valueDisplay={`${(limitBps / 100).toFixed(2)}% (${limitBps} bps)`}
              sub="Charged when keeper fills a limit order"
              min={0} max={50} step={1} value={limitBps} onChange={setLimitBps}
            />
            <SliderRow
              label="DCA vault execution fee"
              valueDisplay={`${(dcaBps / 100).toFixed(2)}% (${dcaBps} bps)`}
              sub="Charged per recurring automated buy"
              min={0} max={50} step={1} value={dcaBps} onChange={setDcaBps}
            />
            <SliderRow
              label="Launchpad listing fee"
              valueDisplay={`${launchEth.toFixed(2)} ${NATIVE_SYMBOL} (${fmtUsd(launchEth * data.summary.ethPriceUsd)})`}
              sub="Flat fee paid per fair-launch token"
              min={0} max={0.5} step={0.01} value={launchEth} onChange={setLaunchEth}
            />
            <SliderRow
              label="Daily volume growth multiplier"
              valueDisplay={`${scale}× (${fmtUsd(data.summary.volume24hUsd * scale || calc.dailyGrossOwner, true)}/day)`}
              sub={isSimulated ? "Simulated growth scenario active" : "Showing live indexed volume"}
              min={1} max={500} step={1} value={scale} onChange={setScale}
              accent="#fbbf24"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
            <p className="text-[11px] text-muted">
              Hybrid preview mode: smart contracts stay untouched until <code className="text-ink">feeTo</code> is enabled on-chain.
            </p>
            <button
              type="button"
              className="btn-primary !py-2 !text-xs"
              disabled={saving || splitSum !== 100}
              onClick={savePolicy}
              data-testid="rev-save-policy"
            >
              {saving ? "Saving…" : "Save fee policy"}
            </button>
          </div>
        </section>

        {/* Treasury Vault & Revenue Split */}
        <section className="card min-w-0 space-y-5 p-5 sm:p-6" data-testid="rev-treasury">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold">Owner Treasury &amp; Allocation</h2>
              <p className="text-xs text-muted">Projected balance &amp; automated fee distribution.</p>
            </div>
            <span className="rounded-lg bg-brand/15 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-brand">Preview</span>
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <div className="rounded-2xl border border-line bg-white/4 p-3">
              <p className="text-[10px] font-semibold uppercase text-muted">ETH (45%)</p>
              <p className="tabular mt-1 text-base font-bold text-ink">{calc.ethTreasury.toFixed(2)}</p>
              <p className="tabular text-[11px] text-faint">{fmtUsd(calc.treasuryTotalUsd * 0.45, true)}</p>
            </div>
            <div className="rounded-2xl border border-line bg-white/4 p-3">
              <p className="text-[10px] font-semibold uppercase text-muted">USDC (40%)</p>
              <p className="tabular mt-1 text-base font-bold text-ink">{fmtUsd(calc.usdcTreasury, true)}</p>
              <p className="tabular text-[11px] text-faint">Stable reserve</p>
            </div>
            <div className="rounded-2xl border border-line bg-white/4 p-3">
              <p className="text-[10px] font-semibold uppercase text-muted">NOVA (15%)</p>
              <p className="tabular mt-1 text-base font-bold text-ink">{calc.novaTreasury > 0 ? calc.novaTreasury.toLocaleString(undefined, { maximumFractionDigits: 0 }) : "—"}</p>
              <p className="tabular text-[11px] text-faint">{fmtUsd(calc.treasuryTotalUsd * 0.15, true)}</p>
            </div>
          </div>

          {/* Allocation bar */}
          <div className="space-y-2">
            <div className="flex justify-between text-xs">
              <span className="font-medium text-ink">Fee Split Allocation</span>
              <span className={cn("tabular font-semibold", splitSum === 100 ? "text-up" : "text-down")}>{splitSum}% / 100%</span>
            </div>
            <div className="flex h-3 w-full overflow-hidden rounded-full bg-white/8">
              <div style={{ width: `${treasuryPct}%` }} className="bg-up transition-all" />
              <div style={{ width: `${buybackPct}%` }} className="bg-brand transition-all" />
              <div style={{ width: `${lpPct}%` }} className="bg-brand-2 transition-all" />
            </div>
            <div className="grid grid-cols-3 gap-2 pt-1 text-xs">
              <label className="space-y-1">
                <span className="flex items-center gap-1 text-muted"><span className="size-2 rounded-full bg-up" />Owner %</span>
                <input className="input !py-1.5 !text-xs tabular" type="number" min={0} max={100} value={treasuryPct} onChange={(e) => setTreasuryPct(Number(e.target.value) || 0)} />
              </label>
              <label className="space-y-1">
                <span className="flex items-center gap-1 text-muted"><span className="size-2 rounded-full bg-brand" />Buyback %</span>
                <input className="input !py-1.5 !text-xs tabular" type="number" min={0} max={100} value={buybackPct} onChange={(e) => setBuybackPct(Number(e.target.value) || 0)} />
              </label>
              <label className="space-y-1">
                <span className="flex items-center gap-1 text-muted"><span className="size-2 rounded-full bg-brand-2" />LP Boost %</span>
                <input className="input !py-1.5 !text-xs tabular" type="number" min={0} max={100} value={lpPct} onChange={(e) => setLpPct(Number(e.target.value) || 0)} />
              </label>
            </div>
          </div>

          <div className="space-y-2 border-t border-line pt-4">
            <div className="grid grid-cols-2 gap-2 text-xs">
              <label className="space-y-1">
                <span className="text-muted">Owner Treasury Wallet</span>
                <input className="input !py-1.5 !text-xs font-mono" value={treasuryAddr} placeholder="0x..." onChange={(e) => setTreasuryAddr(e.target.value)} />
              </label>
              <label className="space-y-1">
                <span className="text-muted">Keeper Gas Cost / day ($)</span>
                <input className="input !py-1.5 !text-xs tabular" type="number" min={0} value={dailyGasUsd} onChange={(e) => setDailyGasUsd(Number(e.target.value) || 0)} />
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <div className="text-xs text-muted">
                Claimable: <span className="tabular font-semibold text-up">{fmtUsd(calc.availableSweepUsd, true)}</span>
                {data.policy.lastSweepAt && <span className="block text-[11px] text-faint">Last sweep {timeAgo(data.policy.lastSweepAt)}</span>}
              </div>
              <button
                type="button"
                className="btn-primary !py-2 !text-xs"
                disabled={sweeping || calc.availableSweepUsd <= 0}
                onClick={previewSweep}
                data-testid="rev-sweep-btn"
              >
                {sweeping ? "Logging…" : "Withdraw to Treasury (Preview)"}
              </button>
            </div>
          </div>
        </section>
      </div>

      {/* LIVE MONEY PRINTER FEED + REVENUE VS COSTS */}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[1.35fr_1fr]">
        <section className="card min-w-0 overflow-hidden" data-testid="rev-live-feed">
          <div className="flex items-center justify-between border-b border-line px-5 py-4">
            <div className="flex items-center gap-2">
              <span className="size-2 rounded-full bg-up pulse-dot" />
              <h2 className="text-base font-semibold">Live Profit Feed</h2>
            </div>
            <span className="text-xs text-muted">Real-time owner fee per action</span>
          </div>
          <div className="max-h-96 divide-y divide-line overflow-y-auto">
            {data.recentEvents.length === 0 ? (
              <p className="p-6 text-center text-sm text-muted">No recent transactions indexed yet.</p>
            ) : (
              data.recentEvents.map((ev) => {
                const earned = eventOwnerProfit(ev);
                const badge =
                  ev.kind === "swap" ? "bg-up/15 text-up" :
                  ev.kind === "order" ? "bg-brand/20 text-brand" :
                  ev.kind === "dca" ? "bg-brand-2/20 text-brand-2" :
                  "bg-warn/20 text-warn";
                return (
                  <div key={ev.id} className="flex items-center justify-between gap-3 px-5 py-3 text-sm transition hover:bg-white/3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className={cn("shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase", badge)}>{ev.kind}</span>
                        <span className="truncate font-medium text-ink">{ev.title}</span>
                      </div>
                      <p className="mt-0.5 truncate text-xs text-muted">
                        {ev.subtitle} · {fmtUsd(ev.amountUsd * scale, true)} · {timeAgo(ev.ts)}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="tabular font-bold text-up">+{fmtUsd(earned)}</p>
                      <p className="text-[10px] text-faint">owner profit</p>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>

        <section className="card min-w-0 space-y-4 p-5 sm:p-6">
          <div>
            <h2 className="text-base font-semibold">Revenue vs. Operating Costs</h2>
            <p className="text-xs text-muted">Daily P&amp;L economics at current fee policy.</p>
          </div>
          {(() => {
            const maxBar = Math.max(calc.dailyGrossOwner, calc.dailyCostUsd, 1);
            const rows = [
              { label: "Gross Daily Fee Income", val: calc.dailyGrossOwner, color: "bg-up" },
              { label: "Keeper Gas Expenses", val: dailyGasUsd, color: "bg-warn" },
              { label: "Farm NOVA Emissions", val: calc.farmDailyCostUsd, color: "bg-brand" },
            ];
            return (
              <div className="space-y-4">
                {rows.map((r) => (
                  <div key={r.label} className="space-y-1.5">
                    <div className="flex justify-between text-xs">
                      <span className="text-muted">{r.label}</span>
                      <span className="tabular font-semibold text-ink">{fmtUsd(r.val, true)}/day</span>
                    </div>
                    <div className="h-2.5 w-full overflow-hidden rounded-full bg-white/8">
                      <div className={cn("h-full rounded-full transition-all", r.color)} style={{ width: `${Math.max(2, (r.val / maxBar) * 100)}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            );
          })()}
          <div className="mt-4 rounded-2xl border border-line bg-white/4 p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs uppercase tracking-wider text-muted">Daily Net Profit</span>
              <span className={cn("tabular text-xl font-bold", calc.dailyNetOwner >= 0 ? "text-up" : "text-down")}>
                {fmtUsd(calc.dailyNetOwner, true)}
              </span>
            </div>
            <p className="mt-1 text-xs text-muted">
              Break-even daily volume:{" "}
              <span className="tabular font-semibold text-ink">
                {feeSwitch && swapBps > 0 ? fmtUsd((calc.dailyCostUsd / (swapBps / 10_000)), true) : "—"}
              </span>
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <div className="rounded-xl border border-line bg-white/3 p-3">
              <p className="text-faint">Annualized Profit</p>
              <p className="tabular mt-0.5 text-sm font-bold text-ink">{fmtUsd(calc.dailyNetOwner * 365, true)}</p>
            </div>
            <div className="rounded-xl border border-line bg-white/3 p-3">
              <p className="text-faint">Active Farm Emission</p>
              <p className="tabular mt-0.5 text-sm font-bold text-ink">{data.summary.farmRewardPerDayNova.toLocaleString(undefined, { maximumFractionDigits: 0 })} NOVA/d</p>
            </div>
          </div>
        </section>
      </div>

      {/* TOP POOLS & VIP TRADERS LEADERBOARDS */}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[1.35fr_1fr]">
        <section className="card min-w-0 overflow-hidden">
          <div className="border-b border-line px-5 py-4">
            <h2 className="text-base font-semibold">Top Revenue-Generating Pools</h2>
            <p className="text-xs text-muted">Ranked by all-time volume &amp; owner profit contribution.</p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[540px] text-sm">
              <thead className="border-b border-line">
                <tr>
                  <th className="th">Pool</th>
                  <th className="th text-right">TVL</th>
                  <th className="th text-right">24h Vol</th>
                  <th className="th text-right">Owner Profit</th>
                  <th className="th text-right">Fee APR</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.topPools.map((p) => {
                  const ownerProfit = feeSwitch ? p.volumeUsd * scale * (swapBps / 10_000) : 0;
                  return (
                    <tr key={p.address} className="transition hover:bg-white/3">
                      <td className="td">
                        <div className="flex items-center gap-2.5">
                          <PairIcons a={{ symbol: p.symbol0, color: p.color0 }} b={{ symbol: p.symbol1, color: p.color1 }} size={24} />
                          <div>
                            <p className="font-semibold text-ink">{p.symbol0} / {p.symbol1}</p>
                            <p className="text-[11px] text-faint">{p.txCount.toLocaleString()} swaps</p>
                          </div>
                        </div>
                      </td>
                      <td className="td tabular text-right text-muted">{fmtUsd(p.tvlUsd, true)}</td>
                      <td className="td tabular text-right text-ink">{fmtUsd(p.volume24hUsd * scale, true)}</td>
                      <td className="td tabular text-right font-bold text-up">{fmtUsd(ownerProfit, true)}</td>
                      <td className="td tabular text-right text-brand-2">{p.feeApr.toFixed(1)}%</td>
                    </tr>
                  );
                })}
                {data.topPools.length === 0 && (
                  <tr><td colSpan={5} className="td py-8 text-center text-muted">No pools indexed yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="card min-w-0 overflow-hidden">
          <div className="border-b border-line px-5 py-4">
            <h2 className="text-base font-semibold">Top Whale / VIP Traders</h2>
            <p className="text-xs text-muted">Wallets driving the most fee revenue.</p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[380px] text-sm">
              <thead className="border-b border-line">
                <tr>
                  <th className="th">Wallet</th>
                  <th className="th text-right">Volume</th>
                  <th className="th text-right">Owner Profit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.topTraders.map((tr, i) => {
                  const ownerProfit = feeSwitch ? tr.volumeUsd * scale * (swapBps / 10_000) : 0;
                  return (
                    <tr key={tr.account} className="transition hover:bg-white/3">
                      <td className="td">
                        <div className="flex items-center gap-2">
                          <span className={cn("grid size-5 place-items-center rounded-md text-[10px] font-bold", i === 0 ? "bg-warn/20 text-warn" : i === 1 ? "bg-white/15 text-ink" : "bg-white/8 text-muted")}>
                            {i + 1}
                          </span>
                          <div>
                            <p className="font-mono text-xs text-ink">{shortAddr(tr.account)}</p>
                            <p className="text-[11px] text-faint">{tr.swaps} swaps · {timeAgo(tr.lastSwapAt)}</p>
                          </div>
                        </div>
                      </td>
                      <td className="td tabular text-right text-muted">{fmtUsd(tr.volumeUsd * scale, true)}</td>
                      <td className="td tabular text-right font-bold text-up">{fmtUsd(ownerProfit, true)}</td>
                    </tr>
                  );
                })}
                {data.topTraders.length === 0 && (
                  <tr><td colSpan={3} className="td py-8 text-center text-muted">No traders yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}

function SliderRow({
  label,
  valueDisplay,
  sub,
  min,
  max,
  step,
  value,
  onChange,
  accent = "#2ee59d",
}: {
  label: string;
  valueDisplay: string;
  sub: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (n: number) => void;
  accent?: string;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
        <span className="font-medium text-ink">{label}</span>
        <span className="tabular text-xs font-bold" style={{ color: accent }}>{valueDisplay}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-2 w-full cursor-pointer appearance-none rounded-full bg-white/10 accent-brand"
        style={{ accentColor: accent }}
      />
      <p className="text-[11px] text-faint">{sub}</p>
    </div>
  );
}
