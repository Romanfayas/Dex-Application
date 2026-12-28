import { expect, test } from "@playwright/test";

// One app, every testnet: switching the network inside the app re-points the whole UI and every API call, without a reload
// and without another port. Read-only (no wallet, no transactions), so it is safe to run any time against the testnet app.
const API = process.env.API_URL ?? "http://127.0.0.1:4110";

test.describe("in-app network switch (CHAIN_ENV=testnet)", () => {
  test("the API serves every enabled chain from one process and names the environment", async ({ request }) => {
    const r = await (await request.get(`${API}/v1/chains`)).json();
    expect(r.env).toBe("testnet");
    const ids = r.chains.map((c: any) => c.id);
    expect(ids).toEqual(expect.arrayContaining(["sepolia", "bsc-testnet"]));
    expect(ids).not.toContain("ethereum");                                            // mainnets never appear in a testnet environment
    expect(ids).not.toContain("bsc");
    for (const id of ["sepolia", "bsc-testnet"]) {
      const cfg = await (await request.get(`${API}/v1/config?chain=${id}`)).json();
      expect(cfg.networkInfo.id).toBe(id);
      const g = await (await request.get(`${API}/v1/stats/global?chain=${id}`)).json();
      expect(g.poolCount).toBeGreaterThan(0);
    }
    const bad = await request.get(`${API}/v1/pools?chain=not-a-chain`);
    expect(bad.status()).toBe(400);
    expect((await bad.json()).error.code).toBe("unknown_chain");
  });

  test("switching network re-points the app (tokens, prices, API calls), is remembered, and needs no reload", async ({ page }) => {
    const calls: string[] = [];
    page.on("request", (q) => { if (q.url().includes(":4110/v1/")) calls.push(q.url()); });
    await page.addInitScript(() => { if (!localStorage.getItem("dex:chain")) localStorage.setItem("dex:chain", "sepolia"); });   // first visit only
    await page.goto("/swap");
    await expect(page.getByTestId("network-name")).toHaveText("Sepolia");
    await expect.poll(() => calls.some((u) => u.includes("chain=sepolia"))).toBe(true);

    const marker = await page.evaluate(() => { (window as any).__noReload = 1; return 1; });
    expect(marker).toBe(1);
    await page.getByTestId("network-switch").click();
    const menu = page.getByTestId("network-menu");
    await expect(menu).toContainText("Sepolia");
    await expect(menu).toContainText("BNB Smart Chain Testnet");
    const text = (await menu.innerText()).toLowerCase();
    for (const bad of ["ethereum mainnet", "bnb smart chain mainnet", "polygon", "arbitrum"]) expect(text).not.toContain(bad);

    calls.length = 0;
    await page.getByTestId("network-option-bsc-testnet").click();
    await expect(page.getByTestId("network-name")).toContainText("BNB");
    await expect.poll(() => calls.some((u) => u.includes("chain=bsc-testnet"))).toBe(true);
    expect(calls.filter((u) => u.includes("chain=sepolia") && !u.includes("/chains"))).toEqual([]);  // nothing still asks the old chain
    expect(await page.evaluate(() => (window as any).__noReload)).toBe(1);             // same document: no page reload happened
    await expect(page.getByText("tBNB").first()).toBeVisible();                        // native coin changed with the chain
    expect(await page.evaluate(() => localStorage.getItem("dex:chain"))).toBe("bsc-testnet");

    await page.reload();                                                                // the choice is remembered
    await expect(page.getByTestId("network-name")).toContainText("BNB");
    await page.getByTestId("network-switch").click();
    await page.getByTestId("network-option-sepolia").click();
    await expect(page.getByTestId("network-name")).toHaveText("Sepolia");
    await expect(page.getByText("tBNB")).toHaveCount(0);
  });
});
