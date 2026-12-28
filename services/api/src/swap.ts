import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { encodeFunctionData, erc20Abi, maxUint256 } from "viem";
import { routerAbi } from "@dex/abi";
import { pool } from "./db.js";
import { deployment, net, publicClient } from "./chains.js";
import { isAddress } from "./lib/format.js";
import { bestRoute, type PoolEdge } from "./lib/router.js";
import { ApiError, tokenMap } from "./routes.js";

const NATIVE = "0x0000000000000000000000000000000000000000";
// "ETH" (any case) or the zero address mean the chain's native coin; everything else is an ERC-20 address.
const isNativeRef = (s: string) => [net.native.symbol.toUpperCase(), "ETH", "NATIVE"].includes(s.toUpperCase());
const tokenRef = z.string().refine((s) => isNativeRef(s) || isAddress(s), "must be a token address or the chain's native coin symbol")
  .transform((s) => (isNativeRef(s) ? NATIVE : s.toLowerCase()));
const addr = z.string().refine(isAddress, "invalid address").transform((s) => s.toLowerCase() as `0x${string}`);
const optAddr = z.preprocess((v) => (v === "" ? undefined : v), addr.optional());   // `?account=` (empty) means "not given"

/**
 * Swap API for integrators: returns the best route plus a transaction that is ready to sign and broadcast.
 * The server never holds keys and never sends anything, so integrators keep custody and can verify the calldata.
 */
export async function registerSwapRoutes(app: FastifyInstance) {
  app.get("/v1/swap", async (req) => {
    const router = deployment.contracts.router as `0x${string}`;
    const weth = deployment.contracts.weth.toLowerCase();
    const q = z.object({
      tokenIn: tokenRef,
      tokenOut: tokenRef,
      amountIn: z.string().refine((s) => /^\d+$/.test(s) && BigInt(s) > 0n, "amountIn must be a positive integer in the token's smallest unit"),
      slippageBps: z.coerce.number().int().min(0).max(5000).default(50),
      recipient: optAddr,
      account: optAddr,
      deadlineSecs: z.coerce.number().int().min(30).max(86_400).default(1200),
      maxHops: z.coerce.number().int().min(1).max(4).default(3),
    }).parse(req.query);

    const inNative = q.tokenIn === NATIVE, outNative = q.tokenOut === NATIVE;
    if (inNative && outNative) throw new ApiError(400, "same_token", "tokenIn and tokenOut must differ");
    const inAddr = inNative ? weth : q.tokenIn, outAddr = outNative ? weth : q.tokenOut;
    if (inAddr === outAddr) throw new ApiError(400, "same_token", `tokenIn and tokenOut must differ (wrap or unwrap ${net.native.symbol} <-> the wrapped coin with the wrap button)`);
    const to = q.recipient ?? q.account;
    if (!to) throw new ApiError(400, "recipient_required", "Provide `recipient` (or `account`): the address that receives the output");

    const { rows } = await pool.query(`SELECT address, token0, token1, reserve0, reserve1 FROM pools`);
    const edges: PoolEdge[] = rows.map((r) => ({ address: r.address, token0: r.token0, token1: r.token1, reserve0: BigInt(r.reserve0), reserve1: BigInt(r.reserve1) }));
    const amountIn = BigInt(q.amountIn);
    const route = bestRoute(edges, inAddr, outAddr, amountIn, q.maxHops);
    if (!route) throw new ApiError(404, "no_route", "No route found between these tokens");
    // The route is picked from indexed reserves (fast), but the amounts that go into the calldata come from the
    // router itself, so they are exact for the current chain state even if the indexer is a block or two behind.
    let amounts = route.amounts, source: "chain" | "index" = "index";
    try {
      amounts = [...await publicClient.readContract({ address: router, abi: routerAbi, functionName: "getAmountsOut", args: [amountIn, route.path as `0x${string}`[]] })];
      source = "chain";
    } catch { /* RPC hiccup: fall back to the indexed estimate; minAmountOut still protects the user on-chain */ }
    const amountOut = amounts[amounts.length - 1];
    const minOut = (amountOut * BigInt(10_000 - q.slippageBps)) / 10_000n;

    const chainNow = Number((await publicClient.getBlock()).timestamp);   // chain time, not wall time
    const deadline = BigInt(chainNow + q.deadlineSecs);
    const path = route.path as `0x${string}`[];

    let data: `0x${string}`, value = 0n;
    if (inNative) {
      data = encodeFunctionData({ abi: routerAbi, functionName: "swapExactETHForTokens", args: [minOut, path, to, deadline] });
      value = amountIn;
    } else if (outNative) {
      data = encodeFunctionData({ abi: routerAbi, functionName: "swapExactTokensForETH", args: [amountIn, minOut, path, to, deadline] });
    } else {
      data = encodeFunctionData({ abi: routerAbi, functionName: "swapExactTokensForTokens", args: [amountIn, minOut, path, to, deadline] });
    }

    // ERC-20 input needs the router to be approved first
    let approval: null | { needed: boolean | null; token: string; spender: string; currentAllowance: string | null; tx: { to: string; data: string; value: "0" } } = null;
    if (!inNative) {
      let allowance: bigint | null = null;
      if (q.account) allowance = await publicClient.readContract({ address: inAddr as `0x${string}`, abi: erc20Abi, functionName: "allowance", args: [q.account, router] });
      approval = {
        needed: allowance === null ? null : allowance < amountIn,        // null = pass `account` to find out
        token: inAddr, spender: router, currentAllowance: allowance === null ? null : allowance.toString(),
        tx: { to: inAddr, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [router, maxUint256] }), value: "0" },
      };
    }

    const tokens = await tokenMap();
    const sym = (a: string) => tokens.get(a)?.symbol ?? "?";
    return {
      chainId: deployment.chainId,
      quote: {
        tokenIn: q.tokenIn, tokenOut: q.tokenOut, amountIn: q.amountIn, amountOut: amountOut.toString(), minAmountOut: minOut.toString(),
        slippageBps: q.slippageBps, priceImpactBps: Math.round(route.priceImpactBps),
        path: route.path, pools: route.pools, symbols: route.path.map(sym), amounts: amounts.map(String), source,
      },
      approval,
      tx: { to: router, data, value: value.toString(), from: q.account ?? null },
      deadline: Number(deadline),
    };
  });
}
