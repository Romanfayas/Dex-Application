"use client";

import { useConnectModal } from "@rainbow-me/rainbowkit";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useAccount, useWatchAsset } from "wagmi";
import { Spinner, TokenIcon } from "@/components/ui";
import { useToast } from "@/components/ui/Toast";
import { useBalances } from "@/hooks/useBalances";
import { useMounted } from "@/hooks/useMounted";
import { useTokenStats } from "@/hooks/useTokenStats";
import { ApiError, api } from "@/lib/api";
import { IS_LOCAL, NATIVE_SYMBOL, NETWORK, net } from "@/lib/config";
import { cn, formatAmount, fmtUsd } from "@/lib/format";
import { TOKENS } from "@/lib/tokens";


function fmtCountdown(msLeft: number): string {
  const totalSec = Math.max(0, Math.ceil(msLeft / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (h > 0) return `${h}h ${pad(m)}m ${pad(s)}s`;
  if (m > 0) return `${m}m ${pad(s)}s`;
  return `${s}s`;
}

function fmtCooldownPeriod(sec: number): string {
  if (sec >= 3600 && sec % 3600 === 0) return `${sec / 3600}h`;
  if (sec >= 60 && sec % 60 === 0) return `${sec / 60}m`;
  return `${sec}s`;
}

function fmtClockTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

export default function FaucetPage() {
  const mounted = useMounted();
  const { address, isConnected } = useAccount();
  const { openConnectModal } = useConnectModal();
  const toast = useToast();
  const qc = useQueryClient();
  const { balanceOf, refresh } = useBalances();
  const { priceOf } = useTokenStats();
  const { watchAssetAsync } = useWatchAsset();
  const [busy, setBusy] = useState<string | null>(null);
  const [localNextClaim, setLocalNextClaim] = useState<Record<string, string>>({});
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Tick every second so "Next claim in ..." counts down live and auto-unlocks at 0
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const cfg = useQuery({
    queryKey: ["config"],
    queryFn: () => fetch(`${process.env.NEXT_PUBLIC_API_URL ?? "http://127.0.0.1:4110"}/v1/config`).then((r) => r.json()),
    retry: 0,
  });

  const statusQ = useQuery({
    queryKey: ["faucet-status", address?.toLowerCase()],
    queryFn: () => api.faucetStatus(address!),
    enabled: !!address,
    refetchInterval: 15_000,
    retry: 0,
  });

  const usd = Number(cfg.data?.faucet?.usdPerClaim ?? 10);
  const ethAmt = String(cfg.data?.faucet?.ethAmount ?? "0.3");
  const cooldownSec = Number(statusQ.data?.cooldownSec ?? cfg.data?.faucet?.cooldownSec ?? 86_400);

  const keyFor = (t: (typeof TOKENS)[number]) => (t.isNative ? "eth" : t.address.toLowerCase());

  const getNextClaimIso = (t: (typeof TOKENS)[number]): string | null => {
    const k = keyFor(t);
    const localIso = localNextClaim[k];
    const serverIso = statusQ.data?.claimed?.[k]?.nextClaimAt;
    if (localIso && serverIso) {
      return new Date(localIso).getTime() > new Date(serverIso).getTime() ? localIso : serverIso;
    }
    return localIso ?? serverIso ?? null;
  };

  const getMsLeft = (t: (typeof TOKENS)[number]): number => {
    const iso = getNextClaimIso(t);
    if (!iso) return 0;
    return Math.max(0, new Date(iso).getTime() - nowMs);
  };

  // exact amount one claim pays, as computed by the API at the live price: "0.021 tWBTC (≈ $1,008)"
  const drips = (cfg.data?.faucet as { drips?: { address: string; amount: string; decimals: number; usd: number }[] } | undefined)?.drips;
  const dripLabel = (t: (typeof TOKENS)[number]) => {
    if (t.isNative) return `${ethAmt} ${t.symbol}`;
    const d = drips?.find((x) => x.address.toLowerCase() === t.address.toLowerCase());
    if (d) return `${formatAmount(BigInt(d.amount), d.decimals)} ${t.symbol} (≈ ${fmtUsd(d.usd, false)})`;
    return `≈ ${fmtUsd(usd, false)} of ${t.symbol}`;
  };

  const claim = async (t: (typeof TOKENS)[number]) => {
    if (!address) return openConnectModal?.();
    if (getMsLeft(t) > 0) return;
    setBusy(t.symbol);
    const id = toast.push({ kind: "pending", title: `Sending ${dripLabel(t)}…` });
    try {
      const r = await api.faucet(address, t.symbol);
      const k = keyFor(t);
      const nextIso = r.nextClaimAt ?? new Date(Date.now() + cooldownSec * 1000).toISOString();
      setLocalNextClaim((prev) => ({ ...prev, [k]: nextIso }));
      setNowMs(Date.now());
      toast.update(id, {
        kind: "success",
        title: `Received ${formatAmount(BigInt(r.amount), r.decimals)} ${r.symbol}`,
        description: `Next claim in ${fmtCooldownPeriod(cooldownSec)}`,
        txHash: r.txHash,
      });
      refresh();
      qc.invalidateQueries({ queryKey: ["faucet-status", address.toLowerCase()] });
    } catch (e) {
      if (e instanceof ApiError && e.code === "cooldown") {
        const extra = e as ApiError & { extra?: { retryAfterSec?: number; nextClaimAt?: string } };
        const nextIso =
          extra.extra?.nextClaimAt ??
          (extra.extra?.retryAfterSec ? new Date(Date.now() + extra.extra.retryAfterSec * 1000).toISOString() : undefined);
        if (nextIso) setLocalNextClaim((prev) => ({ ...prev, [keyFor(t)]: nextIso }));
        qc.invalidateQueries({ queryKey: ["faucet-status", address.toLowerCase()] });
      }
      const msg = e instanceof ApiError ? (e.code === "network" ? "Faucet service is unreachable. Is the API running?" : e.message) : "Faucet failed";
      toast.update(id, { kind: "error", title: "Faucet error", description: msg });
    } finally {
      setBusy(null);
    }
  };

  // native-coin drip for gas: always on locally; elsewhere only when the API offers one (FAUCET_ETH_AMOUNT > 0)
  const ethDrip = IS_LOCAL || Number(cfg.data?.faucet?.ethAmount ?? 0) > 0;
  const list = [...(ethDrip ? [TOKENS[0]] : []), ...TOKENS.filter((t) => t.isTest)];

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight text-white">Faucet</h1>
        <p className="mt-1 text-sm text-muted">
          Get free test tokens on <span className="text-ink">{net.name}</span> to try the exchange. Test tokens have no real value.
          Claim every <span className="text-ink">{fmtCooldownPeriod(cooldownSec)}</span>:{" "}
          <span className="text-gold">{ethAmt} {NATIVE_SYMBOL}</span> for gas and <span className="text-ink">≈ {fmtUsd(usd)}</span> of each test token, converted at the live market price (the exact amount is shown on each card).
        </p>
      </div>

      {!IS_LOCAL && cfg.isFetched && !ethDrip && (
        <p className="card-flat px-4 py-3 text-sm text-warn">
          You also need a little {NATIVE_SYMBOL} on {net.name} for gas.{" "}
          {net.faucetUrl ? (
            <a className="text-brand hover:underline" href={net.faucetUrl} target="_blank" rel="noreferrer">
              Get some from the public faucet →
            </a>
          ) : (
            "Get it from a public faucet."
          )}
        </p>
      )}

      <div className="card divide-y divide-line overflow-hidden" data-testid="faucet-list">
        {list.map((t) => {
          const bal = balanceOf(t);
          const nextIso = getNextClaimIso(t);
          const msLeft = mounted && isConnected ? getMsLeft(t) : 0;
          const claimed = msLeft > 0;
          return (
            <div key={t.symbol} className="flex flex-wrap items-center gap-4 px-5 py-4 sm:flex-nowrap">
              <TokenIcon token={t} size={40} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-semibold text-white">
                    {t.symbol} <span className="font-normal text-muted">{t.name}</span>
                  </p>
                  <span className="rounded-full border border-line bg-white/[0.04] px-2 py-0.5 text-[10px] font-medium text-muted">
                    {dripLabel(t)}
                  </span>
                </div>
                <p className="tabular mt-0.5 text-xs text-muted">
                  {mounted && isConnected && bal !== undefined
                    ? `Balance: ${formatAmount(bal, t.decimals)}`
                    : t.isNative
                      ? `Native gas token · ${ethAmt} ${t.symbol} per claim`
                      : `${dripLabel(t)} per claim${priceOf(t) ? ` at ${fmtUsd(priceOf(t))}` : ""}`}
                </p>
                {claimed && nextIso && (
                  <p className="tabular mt-1 inline-flex items-center gap-1.5 text-[11px] font-medium text-gold" data-testid={`next-claim-${t.symbol}`}>
                    <span className="size-1.5 rounded-full bg-gold pulse-dot" />
                    Next claim in <strong className="font-semibold text-white">{fmtCountdown(msLeft)}</strong>
                    <span className="text-faint">({fmtClockTime(nextIso)})</span>
                  </p>
                )}
              </div>
              {!IS_LOCAL && !t.isNative && (
                <button
                  className="btn-ghost !px-2 text-xs"
                  title="Add to wallet"
                  onClick={() =>
                    watchAssetAsync({ type: "ERC20", options: { address: t.address, symbol: t.symbol, decimals: t.decimals } }).catch(() => {})
                  }
                >
                  ＋ Wallet
                </button>
              )}
              <button
                className={cn(
                  claimed
                    ? "inline-flex shrink-0 cursor-not-allowed flex-col items-center justify-center rounded-2xl border border-up/30 bg-up/10 px-4 py-1.5 text-xs font-semibold text-up opacity-95"
                    : "btn-primary shrink-0 !px-5"
                )}
                disabled={busy !== null || claimed}
                onClick={() => claim(t)}
                data-testid={`claim-${t.symbol}`}
                data-claimed={claimed ? "true" : "false"}
              >
                {busy === t.symbol ? (
                  <Spinner />
                ) : claimed ? (
                  <>
                    <span className="inline-flex items-center gap-1">
                      <span aria-hidden>✓</span> Claimed
                    </span>
                    <span className="tabular text-[10px] font-medium text-up/80">{fmtCountdown(msLeft)}</span>
                  </>
                ) : mounted && !isConnected ? (
                  "Connect"
                ) : (
                  "Claim"
                )}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
