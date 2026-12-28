import { expect, test } from "@playwright/test";
import { API, trackErrors } from "./helpers";

// One app serves every network of its CHAIN_ENV. The automated suite runs CHAIN_ENV=local (a single dev chain), so the
// in-app switch between Sepolia and BNB testnet is covered by sepolia/chain-switch.spec.ts against the testnet app.
test.describe("networks", () => {
  test("the header shows the current network; the local environment offers only its own dev chain, never a mainnet or another port", async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto("/swap");
    await expect(page.getByTestId("network-name")).toHaveText("Hardhat Local");
    await page.getByTestId("network-switch").click();
    const menu = page.getByTestId("network-menu");
    await expect(menu).toBeVisible();
    await expect(page.getByTestId("network-current")).toContainText("Hardhat Local");
    await expect(menu).toContainText("Developer network");
    expect(await menu.locator("a").count()).toBe(0);                                  // no links to other stacks/ports any more
    expect(await menu.getByRole("menuitem").count()).toBe(1);                         // the local environment has exactly one chain
    const text = (await menu.innerText()).toLowerCase();
    for (const bad of ["mainnet", "polygon", "arbitrum", "optimism", "sepolia", "bnb"]) expect(text).not.toContain(bad);
    await page.keyboard.press("Escape");
    expect(errors).toEqual([]);
  });

  test("the menu closes when you click elsewhere and fits a phone screen", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto("/swap");
    await page.getByTestId("network-switch").click();
    const box = await page.getByTestId("network-menu").boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(390);                              // not clipped by the screen edge
    await page.mouse.click(200, 700);
    await expect(page.getByTestId("network-menu")).toHaveCount(0);
  });

  test("the API describes its network: chain, native coin, wrapped coin and explorer", async ({ request }) => {
    const chains = await (await request.get(`${API}/v1/chains`)).json();
    expect(chains.env).toBe("local");
    expect(chains.chains.map((c: any) => c.id)).toEqual(["local"]);
    const cfg = await (await request.get(`${API}/v1/config`)).json();
    expect(cfg.networkInfo).toMatchObject({ id: "local", chainId: 31337, testnet: true });
    expect(cfg.networkInfo.native.symbol).toBe("ETH");
    expect(cfg.networkInfo.wrapped.symbol).toBe("WETH");
    expect(cfg.chainId).toBe(cfg.networkInfo.chainId);
  });

  test("the faucet and swap API accept the chain's own coin by symbol, as ETH, or as NATIVE", async ({ request }) => {
    const addr = "0x90f79bf6eb2c4f870365e785982e1f101e93b906";
    for (const token of ["ETH", "native", "NATIVE"]) {
      const r = await request.post(`${API}/v1/faucet`, { data: { address: addr, token } });
      expect([200, 429], `${token}: ${await r.text()}`).toContain(r.status());          // 429 = cooldown, still recognised
      if (r.status() === 200) expect((await r.json()).symbol).toBe("ETH");
    }
    const usdc = ((await (await request.get(`${API}/v1/tokens`)).json()).tokens as any[]).find((t) => t.symbol === "tUSDC").address;
    for (const ref of ["ETH", "NATIVE"]) {
      const r = await request.get(`${API}/v1/swap?tokenIn=${ref}&tokenOut=${usdc}&amountIn=1000000000000000&recipient=${addr}`);
      expect(r.status(), ref).toBe(200);
    }
    expect((await request.get(`${API}/v1/swap?tokenIn=BTC&tokenOut=${usdc}&amountIn=1&recipient=${addr}`)).status()).toBe(400);
  });
});
