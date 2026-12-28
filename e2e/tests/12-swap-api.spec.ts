import { expect, test, type APIRequestContext } from "@playwright/test";
import { createPublicClient, createWalletClient, decodeFunctionData, erc20Abi, http, parseEther } from "viem";
import { API, DEMO_ADDR, balanceOfAddr, ensureConnected, ethBalance, hh, marketSwap, resetAllowance, sym } from "./helpers";

test.describe.configure({ mode: "serial" });

const rpc = process.env.RPC_URL ?? "http://127.0.0.1:8545";
const pub = createPublicClient({ transport: http(rpc) });
const wallet = createWalletClient({ account: DEMO_ADDR as `0x${string}`, transport: http(rpc) });
const TRADER = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8" as const;      // hardhat #1: funded + pre-approved by the seed
const traderWallet = createWalletClient({ account: TRADER, transport: http(rpc) });

const swapAbi = [{ type: "function", name: "swapExactTokensForTokens", stateMutability: "nonpayable", inputs: [{ name: "amountIn", type: "uint256" }, { name: "amountOutMin", type: "uint256" }, { name: "path", type: "address[]" }, { name: "to", type: "address" }, { name: "deadline", type: "uint256" }], outputs: [{ type: "uint256[]" }] }] as const;
const swapUrl = (p: Record<string, string | number>) => `${API}/v1/swap?${new URLSearchParams(Object.fromEntries(Object.entries(p).map(([k, v]) => [k, String(v)])))}`;
const get = async (request: APIRequestContext, p: Record<string, string | number>) => { const r = await request.get(swapUrl(p)); return { status: r.status(), body: await r.json() }; };
const units = (human: number, symbol: string) => BigInt(Math.round(human * 10 ** sym(symbol).decimals));
const send = async (w: typeof wallet, tx: { to: string; data: string; value?: string }) => {
  const hash = await w.sendTransaction({ chain: null, to: tx.to as `0x${string}`, data: tx.data as `0x${string}`, value: BigInt(tx.value ?? "0") });
  return pub.waitForTransactionReceipt({ hash });
};
const fund = async (request: APIRequestContext, token: string) => {
  for (let i = 0; i < 8; i++) {
    const r = await request.post(`${API}/v1/faucet`, { data: { address: DEMO_ADDR, token } });
    if (r.status() === 200) return;
    await new Promise((res) => setTimeout(res, 1500));
  }
};

test.describe("F7 swap API for integrators", () => {
  test("rejects bad input with clear errors", async ({ request }) => {
    const ok = { tokenIn: "ETH", tokenOut: sym("tUSDC").address, amountIn: "1000000000000000000", recipient: DEMO_ADDR };
    expect((await get(request, { ...ok, recipient: "" })).body.error.code).toBe("recipient_required");
    expect((await get(request, { ...ok, tokenOut: "ETH" })).body.error.code).toBe("same_token");
    expect((await get(request, { ...ok, tokenOut: hh.weth })).body.error.code).toBe("same_token");       // ETH -> WETH is a wrap, not a swap
    expect((await get(request, { ...ok, amountIn: "1.5" })).status).toBe(400);
    expect((await get(request, { ...ok, amountIn: "0" })).status).toBe(400);
    expect((await get(request, { ...ok, slippageBps: 9999 })).status).toBe(400);
    expect((await get(request, { ...ok, tokenOut: "notanaddress" })).status).toBe(400);
    expect((await get(request, { ...ok, recipient: "0x123" })).status).toBe(400);
    const none = await get(request, { ...ok, tokenOut: "0x00000000000000000000000000000000000000aa" });
    expect(none.status).toBe(404);
    expect(none.body.error.code).toBe("no_route");
  });

  test("quote matches /v1/quote and the calldata decodes to exactly what was asked", async ({ request }) => {
    const amountIn = units(500, "tUSDC");
    const r = await get(request, { tokenIn: sym("tUSDC").address, tokenOut: sym("tWBTC").address, amountIn: amountIn.toString(), recipient: DEMO_ADDR, slippageBps: 100 });
    expect(r.status).toBe(200);
    const q = await (await request.get(`${API}/v1/quote?tokenIn=${sym("tUSDC").address}&tokenOut=${sym("tWBTC").address}&amountIn=${amountIn}`)).json();
    expect(r.body.quote.amountOut).toBe(q.amountOut);
    expect(BigInt(r.body.quote.minAmountOut)).toBe((BigInt(q.amountOut) * 9900n) / 10000n);   // 1% slippage applied
    expect(r.body.tx.to.toLowerCase()).toBe(hh.router.toLowerCase());
    expect(r.body.tx.value).toBe("0");
    expect(r.body.chainId).toBe(31337);
    expect(r.body.quote.source).toBe("chain");                                                  // priced by the router itself, not the indexer
    const dec = decodeFunctionData({ abi: swapAbi, data: r.body.tx.data });
    expect(dec.functionName).toBe("swapExactTokensForTokens");
    const [amt, minOut, path, to] = dec.args as any;
    expect(amt).toBe(amountIn);
    expect(minOut).toBe(BigInt(r.body.quote.minAmountOut));
    expect((path as string[]).map((a) => a.toLowerCase())).toEqual(r.body.quote.path);
    expect((to as string).toLowerCase()).toBe(DEMO_ADDR.toLowerCase());                       // output goes to the requested recipient
  });

  test("ERC-20 swap: approval is reported, then the returned transactions execute and deliver the quoted amount", async ({ request }) => {
    await fund(request, "tUSDC");
    await resetAllowance("tUSDC");                                                             // force the approval step
    const amountIn = units(1000, "tUSDC");
    const p = { tokenIn: sym("tUSDC").address, tokenOut: sym("tWBTC").address, amountIn: amountIn.toString(), account: DEMO_ADDR, slippageBps: 50 };

    const a = await get(request, p);
    expect(a.status).toBe(200);
    expect(a.body.approval.needed).toBe(true);
    expect(a.body.approval.spender.toLowerCase()).toBe(hh.router.toLowerCase());
    expect(a.body.approval.currentAllowance).toBe("0");
    expect(a.body.tx.from.toLowerCase()).toBe(DEMO_ADDR.toLowerCase());
    expect((await get(request, { ...p, account: "" as any, recipient: DEMO_ADDR })).body.approval.needed).toBeNull();   // unknown without an account

    await send(wallet, a.body.approval.tx);
    const b = await get(request, p);                                                           // same request, fresh quote
    expect(b.body.approval.needed).toBe(false);

    const usdc0 = await balanceOfAddr("tUSDC", DEMO_ADDR), btc0 = await balanceOfAddr("tWBTC", DEMO_ADDR);
    const rc = await send(wallet, b.body.tx);
    expect(rc.status).toBe("success");
    expect(usdc0 - (await balanceOfAddr("tUSDC", DEMO_ADDR))).toBe(amountIn);                  // spent exactly what we asked
    const got = (await balanceOfAddr("tWBTC", DEMO_ADDR)) - btc0;
    expect(got).toBe(BigInt(b.body.quote.amountOut));                                          // quote was exact (no one moved the market)
    expect(got).toBeGreaterThanOrEqual(BigInt(b.body.quote.minAmountOut));
  });

  test("native ETH in (value attached) and native ETH out (delivered as ETH)", async ({ request }) => {
    const inAmt = parseEther("0.5");
    const a = await get(request, { tokenIn: "ETH", tokenOut: sym("tUSDC").address, amountIn: inAmt.toString(), recipient: DEMO_ADDR });
    expect(a.body.approval).toBeNull();                                                        // no approval for native ETH
    expect(a.body.tx.value).toBe(inAmt.toString());
    const usdc0 = await balanceOfAddr("tUSDC", DEMO_ADDR);
    await send(wallet, a.body.tx);
    expect((await balanceOfAddr("tUSDC", DEMO_ADDR)) - usdc0).toBe(BigInt(a.body.quote.amountOut));

    // token -> ETH: delivered to a fresh address so gas costs cannot muddy the balance
    const fresh = "0x00000000000000000000000000000000deadbeef";
    const out = await get(request, { tokenIn: sym("tUSDC").address, tokenOut: "ETH", amountIn: units(2000, "tUSDC").toString(), account: DEMO_ADDR, recipient: fresh });
    expect(out.body.tx.value).toBe("0");
    const eth0 = await ethBalance(fresh);
    await send(wallet, out.body.tx);
    expect((await ethBalance(fresh)) - eth0).toBe(BigInt(out.body.quote.amountOut));
    expect((await ethBalance(fresh)) - eth0).toBeGreaterThan(0n);
  });

  test("slippage protection is enforced on-chain: calldata reverts if the market moves against it", async ({ request }) => {
    const amountIn = units(20_000, "tUSDC");
    const r = await get(request, { tokenIn: sym("tUSDC").address, tokenOut: sym("tWBTC").address, amountIn: amountIn.toString(), account: TRADER, slippageBps: 0 });
    expect(r.body.quote.minAmountOut).toBe(r.body.quote.amountOut);
    // someone trades first on the first hop of the quoted route (direct or via WETH): our price is now worse
    const hop: string[] = r.body.quote.symbols;
    await marketSwap(hop[0], hop[1], 50_000);
    await expect(traderWallet.sendTransaction({ chain: null, to: r.body.tx.to, data: r.body.tx.data })).rejects.toThrow(/INSUFFICIENT_OUTPUT_AMOUNT/);
    // with a tolerant slippage the very same swap goes through
    const ok = await get(request, { tokenIn: sym("tUSDC").address, tokenOut: sym("tWBTC").address, amountIn: amountIn.toString(), account: TRADER, slippageBps: 300 });
    expect((await send(traderWallet, ok.body.tx)).status).toBe("success");
  });

  test("a short deadline expires (deadline comes from the chain clock)", async ({ request }) => {
    const r = await get(request, { tokenIn: sym("tUSDC").address, tokenOut: sym("tDAI").address, amountIn: units(100, "tUSDC").toString(), account: TRADER, deadlineSecs: 30 });
    const latest = Number((await pub.getBlock()).timestamp);
    expect(r.body.deadline - latest).toBeGreaterThan(25);
    expect(r.body.deadline - latest).toBeLessThanOrEqual(31);
    await fetch(rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "evm_increaseTime", params: [120] }) });
    await fetch(rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "evm_mine", params: [] }) });
    await expect(traderWallet.sendTransaction({ chain: null, to: r.body.tx.to, data: r.body.tx.data })).rejects.toThrow(/EXPIRED/);
  });
});
