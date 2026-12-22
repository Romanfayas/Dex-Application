import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bestRoute, getAmountOut, type PoolEdge } from "../src/lib/router.js";

const E18 = 10n ** 18n;
const pool = (address: string, token0: string, token1: string, r0: bigint, r1: bigint): PoolEdge => ({ address, token0, token1, reserve0: r0, reserve1: r1 });

describe("getAmountOut (Uniswap V2 formula, 0.3% fee)", () => {
  it("matches the constant-product formula", () => {
    const out = getAmountOut(1000n * E18, 100_000n * E18, 50_000n * E18);
    assert.equal(out, (1000n * E18 * 997n * 50_000n * E18) / (100_000n * E18 * 1000n + 1000n * E18 * 997n));
  });
  it("returns 0 for empty reserves or zero input", () => {
    assert.equal(getAmountOut(0n, 1n, 1n), 0n);
    assert.equal(getAmountOut(5n, 0n, 10n), 0n);
    assert.equal(getAmountOut(5n, 10n, 0n), 0n);
  });
  it("never drains the pool", () => {
    assert.ok(getAmountOut(10n ** 30n, E18, E18) < E18);
  });
  it("k never decreases after a trade", () => {
    const [rIn, rOut, amt] = [123_456n * E18, 98_765n * E18, 777n * E18];
    const out = getAmountOut(amt, rIn, rOut);
    assert.ok((rIn + amt) * (rOut - out) >= rIn * rOut);
  });
});

describe("bestRoute", () => {
  const A = "0xa", B = "0xb", C = "0xc", D = "0xd";

  it("finds the direct pool", () => {
    const r = bestRoute([pool("p1", A, B, 1000n * E18, 1000n * E18)], A, B, E18);
    assert.deepEqual(r?.path, [A, B]);
    assert.deepEqual(r?.pools, ["p1"]);
  });

  it("works regardless of token0/token1 ordering", () => {
    const r = bestRoute([pool("p1", B, A, 2000n * E18, 1000n * E18)], A, B, E18);
    assert.ok(r && r.amounts[1] > 1_990n * 10n ** 15n); // ~2 B per A minus fee/impact
  });

  it("chooses the multi-hop path when it beats the thin direct pool", () => {
    const edges = [
      pool("direct", A, C, 10n * E18, 10n * E18),          // tiny direct pool: huge slippage
      pool("a-b", A, B, 100_000n * E18, 100_000n * E18),
      pool("b-c", B, C, 100_000n * E18, 100_000n * E18),
    ];
    const r = bestRoute(edges, A, C, 5n * E18);
    assert.deepEqual(r?.path, [A, B, C]);
  });

  it("prefers the direct pool when it is deepest", () => {
    const edges = [
      pool("direct", A, C, 1_000_000n * E18, 1_000_000n * E18),
      pool("a-b", A, B, 1000n * E18, 1000n * E18),
      pool("b-c", B, C, 1000n * E18, 1000n * E18),
    ];
    assert.deepEqual(bestRoute(edges, A, C, E18)?.path, [A, C]);
  });

  it("respects maxHops", () => {
    const edges = [pool("1", A, B, 1000n * E18, 1000n * E18), pool("2", B, C, 1000n * E18, 1000n * E18), pool("3", C, D, 1000n * E18, 1000n * E18)];
    assert.equal(bestRoute(edges, A, D, E18, 2), null);
    assert.deepEqual(bestRoute(edges, A, D, E18, 3)?.path, [A, B, C, D]);
  });

  it("returns null with no route and ignores empty pools", () => {
    assert.equal(bestRoute([pool("x", A, B, 0n, 0n)], A, B, E18), null);
    assert.equal(bestRoute([pool("x", A, B, E18, E18)], A, C, E18), null);
  });

  it("does not loop through the same token twice", () => {
    const edges = [pool("1", A, B, 1000n * E18, 1000n * E18), pool("2", B, A, 1000n * E18, 1000n * E18), pool("3", B, C, 1000n * E18, 1000n * E18)];
    const r = bestRoute(edges, A, C, E18, 4);
    assert.equal(new Set(r?.path).size, r?.path.length);
  });

  it("price impact grows with trade size and is ~0 for dust", () => {
    const edges = [pool("1", A, B, 100_000n * E18, 100_000n * E18)];
    const small = bestRoute(edges, A, B, E18 / 1000n)!;
    const big = bestRoute(edges, A, B, 20_000n * E18)!;
    assert.ok(small.priceImpactBps <= 31);   // dust only pays the 0.3% fee
    assert.ok(big.priceImpactBps > 1500);
  });
});
