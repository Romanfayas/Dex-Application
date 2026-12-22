// Server-side route finder over indexed pools (the "router seam": swap for an aggregator in Phase 2).
export interface PoolEdge {
  address: string; token0: string; token1: string; reserve0: bigint; reserve1: bigint;
}

export function getAmountOut(amountIn: bigint, reserveIn: bigint, reserveOut: bigint): bigint {
  if (amountIn <= 0n || reserveIn <= 0n || reserveOut <= 0n) return 0n;
  const withFee = amountIn * 997n;
  return (withFee * reserveOut) / (reserveIn * 1000n + withFee);
}

export interface Route { path: string[]; pools: string[]; amounts: bigint[]; priceImpactBps: number }

/** Find the best path (<= maxHops) for an exact-input trade by brute-force DFS over the pool graph. */
export function bestRoute(edges: PoolEdge[], tokenIn: string, tokenOut: string, amountIn: bigint, maxHops = 3): Route | null {
  const adj = new Map<string, PoolEdge[]>();
  for (const e of edges) {
    if (e.reserve0 <= 0n || e.reserve1 <= 0n) continue;
    (adj.get(e.token0) ?? adj.set(e.token0, []).get(e.token0)!).push(e);
    (adj.get(e.token1) ?? adj.set(e.token1, []).get(e.token1)!).push(e);
  }
  let best: Route | null = null;

  const dfs = (cur: string, path: string[], pools: string[], amounts: bigint[], spot: number) => {
    if (cur === tokenOut && path.length > 1) {
      const out = amounts[amounts.length - 1];
      if (!best || out > best.amounts[best.amounts.length - 1]) {
        // price impact vs. the ideal (fee-free, infinite-liquidity) spot product along the path
        const ideal = Number(amountIn) * spot;
        const impact = ideal > 0 ? Math.max(0, (1 - Number(out) / ideal) * 10000) : 0;
        best = { path: [...path], pools: [...pools], amounts: [...amounts], priceImpactBps: impact };
      }
      return;
    }
    if (path.length - 1 >= maxHops) return;
    for (const e of adj.get(cur) ?? []) {
      const next = e.token0 === cur ? e.token1 : e.token0;
      if (path.includes(next)) continue;
      const [rIn, rOut] = e.token0 === cur ? [e.reserve0, e.reserve1] : [e.reserve1, e.reserve0];
      const out = getAmountOut(amounts[amounts.length - 1], rIn, rOut);
      if (out <= 0n) continue;
      const hopSpot = Number(rOut) / Number(rIn);
      path.push(next); pools.push(e.address); amounts.push(out);
      dfs(next, path, pools, amounts, spot * hopSpot);
      path.pop(); pools.pop(); amounts.pop();
    }
  };
  dfs(tokenIn, [tokenIn], [], [amountIn], 1);
  return best;
}
