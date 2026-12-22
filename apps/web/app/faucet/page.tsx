"use client";

import { useConnectModal } from "@rainbow-me/rainbowkit";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useAccount, useWatchAsset } from "wagmi";
import { Spinner, TokenIcon } from "@/components/ui";
import { useToast } from "@/components/ui/Toast";
import { useBalances } from "@/hooks/useBalances";
import { useMounted } from "@/hooks/useMounted";
import { useTokenStats } from "@/hooks/useTokenStats";
import { ApiError, api } from "@/lib/api";
import { IS_LOCAL, NETWORK } from "@/lib/config";
import { formatAmount, fmtUsd } from "@/lib/format";
import { TOKENS } from "@/lib/tokens";

export default function FaucetPage() {
  const mounted = useMounted();
  const { address, isConnected } = useAccount();
  const { openConnectModal } = useConnectModal();
  const toast = useToast();
  const { balanceOf, refresh } = useBalances();
  const { priceOf } = useTokenStats();
  const { watchAssetAsync } = useWatchAsset();
  const [busy, setBusy] = useState<string | null>(null);
  const cfg = useQuery({ queryKey: ["config"], queryFn: () => fetch(`${process.env.NEXT_PUBLIC_API_URL ?? "http://127.0.0.1:4110"}/v1/config`).then((r) => r.json()), retry: 0 });
  const usd = cfg.data?.faucet?.usdPerClaim ?? 10_000;

  const claim = async (symbol: string) => {
    if (!address) return openConnectModal?.();
    setBusy(symbol);
    const id = toast.push({ kind: "pending", title: `Minting ${symbol}…` });
    try {
      const r = await api.faucet(address, symbol);
      const t = TOKENS.find((x) => x.symbol === r.symbol);
      toast.update(id, { kind: "success", title: `Received ${formatAmount(BigInt(r.amount), r.decimals)} ${r.symbol}`, description: t ? "Your balance has been updated" : undefined, txHash: r.txHash });
      refresh();
    } catch (e) {
      const msg = e instanceof ApiError ? (e.code === "network" ? "Faucet service is unreachable. Is the API running?" : e.message) : "Faucet failed";
      toast.update(id, { kind: "error", title: "Faucet error", description: msg });
    } finally { setBusy(null); }
  };

  // ETH drip for gas: always on locally; elsewhere only when the API offers one (FAUCET_ETH_AMOUNT > 0)
  const ethDrip = IS_LOCAL || Number(cfg.data?.faucet?.ethAmount ?? 0) > 0;
  const list = [...(ethDrip ? [TOKENS[0]] : []), ...TOKENS.filter((t) => t.isTest)];

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Faucet</h1>
        <p className="mt-1 text-sm text-muted">Get free test tokens on <span className="text-ink">{NETWORK}</span> to try the exchange. Test tokens have no real value. Each claim is worth about {fmtUsd(usd, true)}.</p>
      </div>
      {!IS_LOCAL && cfg.isFetched && !ethDrip && <p className="card-flat px-4 py-3 text-sm text-warn">You also need a little Sepolia ETH for gas. Get it from a public Sepolia faucet.</p>}
      <div className="card divide-y divide-line overflow-hidden" data-testid="faucet-list">
        {list.map((t) => {
          const bal = balanceOf(t);
          return (
            <div key={t.symbol} className="flex items-center gap-4 px-5 py-4">
              <TokenIcon token={t} size={40} />
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{t.symbol} <span className="font-normal text-muted">{t.name}</span></p>
                <p className="tabular text-xs text-muted">{mounted && isConnected && bal !== undefined ? `Balance: ${formatAmount(bal, t.decimals)}` : t.isNative ? "Native gas token" : `≈ ${fmtUsd(usd, true)} per claim${priceOf(t) ? ` at ${fmtUsd(priceOf(t))}` : ""}`}</p>
              </div>
              {!IS_LOCAL && !t.isNative && (
                <button className="btn-ghost !px-2 text-xs" title="Add to wallet" onClick={() => watchAssetAsync({ type: "ERC20", options: { address: t.address, symbol: t.symbol, decimals: t.decimals } }).catch(() => {})}>＋ Wallet</button>
              )}
              <button className="btn-primary !px-5" disabled={busy !== null} onClick={() => claim(t.symbol)} data-testid={`claim-${t.symbol}`}>
                {busy === t.symbol ? <Spinner /> : mounted && !isConnected ? "Connect" : "Claim"}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
