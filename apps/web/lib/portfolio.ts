import { formatUnits } from "viem";
import type { Position } from "./types";
import type { Token } from "./tokens";

export interface Holding { token: Token; balance: bigint; amount: number; priceUsd: number; valueUsd: number; share: number }
export interface PortfolioSummary { holdings: Holding[]; walletUsd: number; lpUsd: number; farmUsd: number; totalUsd: number; walletShare: number; lpShare: number; farmShare: number }

/** Pure aggregation of wallet balances + LP positions into net worth and allocation. */
export function buildPortfolio(
  tokens: Token[], balanceOf: (t: Token) => bigint | undefined, priceOf: (t: Token) => number, positions: Position[] = [], farmUsd = 0,
): PortfolioSummary {
  const base = tokens
    .map((token) => {
      const balance = balanceOf(token) ?? 0n;
      const amount = Number(formatUnits(balance, token.decimals));
      const priceUsd = priceOf(token);
      return { token, balance, amount, priceUsd, valueUsd: amount * priceUsd };
    })
    .filter((h) => h.balance > 0n);
  const walletUsd = base.reduce((s, h) => s + h.valueUsd, 0);
  const lpUsd = positions.reduce((s, p) => s + p.valueUsd, 0);
  const totalUsd = walletUsd + lpUsd + farmUsd; // LP tokens staked in farms leave the wallet but are still yours
  const holdings = base
    .map((h) => ({ ...h, share: totalUsd > 0 ? h.valueUsd / totalUsd : 0 }))
    .sort((a, b) => b.valueUsd - a.valueUsd);
  return { holdings, walletUsd, lpUsd, farmUsd, totalUsd, walletShare: totalUsd > 0 ? walletUsd / totalUsd : 0, lpShare: totalUsd > 0 ? lpUsd / totalUsd : 0, farmShare: totalUsd > 0 ? farmUsd / totalUsd : 0 };
}
