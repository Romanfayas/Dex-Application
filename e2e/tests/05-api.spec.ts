import { expect, test } from "@playwright/test";
import { createPublicClient, http } from "viem";
import { factoryAbi, pairAbi, routerAbi } from "@dex/abi";
import { API } from "./helpers";
import deployment from "../../deployments/local.json";

const client = createPublicClient({ transport: http(process.env.RPC_URL ?? "http://127.0.0.1:8545") });

test.describe("API contract + data integrity", () => {
  test("healthz reports db, rpc and indexer lag", async ({ request }) => {
    const h = await (await request.get(`${API}/healthz`)).json();
    expect(h.status).toBe("ok");
    expect(h.db.ok).toBe(true);
    expect(h.rpc.ok).toBe(true);
    expect(h.indexer.lagBlocks).toBeLessThanOrEqual(3);
  });

  test("every indexed pool's reserves equal the on-chain reserves", async ({ request }) => {
    // allow the indexer to catch up with the latest tests' transactions
    await expect.poll(async () => (await (await request.get(`${API}/healthz`)).json()).indexer.lagBlocks, { timeout: 20_000 }).toBe(0);
    const { pools } = await (await request.get(`${API}/v1/pools?limit=200`)).json();
    expect(pools.length).toBeGreaterThanOrEqual(9);
    const count = await client.readContract({ address: deployment.contracts.factory as `0x${string}`, abi: factoryAbi, functionName: "allPairsLength" });
    expect(pools.length).toBe(Number(count));
    for (const p of pools) {
      const [r0, r1] = (await client.readContract({ address: p.address, abi: pairAbi, functionName: "getReserves" })) as readonly [bigint, bigint, number];
      const supply = await client.readContract({ address: p.address, abi: pairAbi, functionName: "totalSupply" });
      expect(p.reserve0, `${p.token0.symbol}/${p.token1.symbol} reserve0`).toBe(r0.toString());
      expect(p.reserve1, `${p.token0.symbol}/${p.token1.symbol} reserve1`).toBe(r1.toString());
      expect(p.totalSupply).toBe(supply.toString());
    }
  });

  test("backend quote matches Router.getAmountsOut on-chain exactly", async ({ request }) => {
    const { tokens } = await (await request.get(`${API}/v1/tokens`)).json();
    const a = (s: string) => tokens.find((t: any) => t.symbol === s).address;
    for (const [i, o, amt] of [["WETH", "tUSDC", 10n ** 18n], ["tDAI", "tWBTC", 500n * 10n ** 18n], ["tLINK", "tUSDT", 100n * 10n ** 18n]] as const) {
      const q = await (await request.get(`${API}/v1/quote?tokenIn=${a(i)}&tokenOut=${a(o)}&amountIn=${amt}`)).json();
      const chain = (await client.readContract({ address: deployment.contracts.router as `0x${string}`, abi: routerAbi, functionName: "getAmountsOut", args: [amt, q.path] })) as bigint[];
      expect(q.amountOut, `${i}->${o}`).toBe(chain[chain.length - 1].toString());
    }
  });

  test("validation + error shapes", async ({ request }) => {
    let r = await request.get(`${API}/v1/pools/not-an-address`);
    expect(r.status()).toBe(400);
    expect((await r.json()).error.code).toBe("bad_request");
    r = await request.get(`${API}/v1/pools/0x0000000000000000000000000000000000000001`);
    expect(r.status()).toBe(404);
    r = await request.get(`${API}/v1/nope`);
    expect(r.status()).toBe(404);
    r = await request.post(`${API}/v1/faucet`, { data: { address: "0xnope", token: "tUSDC" } });
    expect(r.status()).toBe(400);
    r = await request.post(`${API}/v1/faucet`, { data: { address: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8", token: "WETH" } });
    expect(r.status()).toBe(400);
    expect((await r.json()).error.code).toBe("not_mintable");
    const { tokens } = await (await request.get(`${API}/v1/tokens`)).json();
    r = await request.get(`${API}/v1/quote?tokenIn=${tokens[0].address}&tokenOut=${tokens[0].address}&amountIn=1`);
    expect(r.status()).toBe(400);
  });

  test("candles are well-formed (ascending, OHLC consistent)", async ({ request }) => {
    const { pools } = await (await request.get(`${API}/v1/pools?sort=volume`)).json();
    for (const iv of ["15m", "1h", "1d"]) {
      const { candles } = await (await request.get(`${API}/v1/pools/${pools[0].address}/candles?interval=${iv}`)).json();
      expect(candles.length).toBeGreaterThan(3);
      for (let i = 0; i < candles.length; i++) {
        const c = candles[i];
        expect(c.high).toBeGreaterThanOrEqual(Math.max(c.open, c.close) - 1e-9);
        expect(c.low).toBeLessThanOrEqual(Math.min(c.open, c.close) + 1e-9);
        if (i > 0) expect(c.time).toBeGreaterThan(candles[i - 1].time);
      }
    }
  });

  test("CORS allows the web origin only", async ({ request }) => {
    const ok = await request.get(`${API}/v1/tokens`, { headers: { Origin: "http://localhost:3110" } });
    expect(ok.headers()["access-control-allow-origin"]).toBe("http://localhost:3110");
    const bad = await request.get(`${API}/v1/tokens`, { headers: { Origin: "https://evil.example" } });
    expect(bad.headers()["access-control-allow-origin"]).toBeUndefined();
  });
});
