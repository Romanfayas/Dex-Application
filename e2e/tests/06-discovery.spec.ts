import { expect, test } from "@playwright/test";
import { API, trackErrors } from "./helpers";

const STABLES = ["tUSDC", "tUSDT", "tDAI"];

test.describe("F1 token discovery + risk", () => {
  test("discover API: all tabs, ordering and validation", async ({ request }) => {
    const get = async (tab: string) => (await (await request.get(`${API}/v1/discover?tab=${tab}&limit=50`)).json()).tokens as any[];
    const gainers = await get("gainers"), losers = await get("losers"), trending = await get("trending"), fresh = await get("new"), volume = await get("volume");
    for (const l of [gainers, losers, trending]) expect(l.some((t) => STABLES.includes(t.symbol))).toBe(false); // pegged tokens never trend/gain
    for (let i = 1; i < gainers.length; i++) expect(gainers[i - 1].priceChange24h).toBeGreaterThanOrEqual(gainers[i].priceChange24h);
    for (let i = 1; i < losers.length; i++) expect(losers[i - 1].priceChange24h).toBeLessThanOrEqual(losers[i].priceChange24h);
    for (let i = 1; i < trending.length; i++) expect(trending[i - 1].tx24h).toBeGreaterThanOrEqual(trending[i].tx24h);
    for (let i = 1; i < volume.length; i++) expect(volume[i - 1].volume24hUsd).toBeGreaterThanOrEqual(volume[i].volume24hUsd);
    for (let i = 1; i < fresh.length; i++) expect(new Date(fresh[i - 1].firstPoolAt).getTime()).toBeGreaterThanOrEqual(new Date(fresh[i].firstPoolAt).getTime());
    expect(gainers.length).toBeGreaterThanOrEqual(3);
    expect((await request.get(`${API}/v1/discover?tab=nope`)).status()).toBe(400);
    expect((await request.get(`${API}/v1/discover?tab=new&limit=1`).then((r) => r.json())).tokens).toHaveLength(1);
  });

  test("every token carries a risk assessment; test tokens are flagged info", async ({ request }) => {
    const { tokens } = await (await request.get(`${API}/v1/tokens`)).json();
    for (const t of tokens) {
      expect(["none", "info", "warn", "high"]).toContain(t.risk.level);
      if (t.isTest) expect(t.risk.flags.map((f: any) => f.code)).toContain("test_token");
    }
  });

  test("price integrity: a token's USD price comes from its deepest stablecoin pool (thin pools cannot override)", async ({ request }) => {
    const { tokens } = await (await request.get(`${API}/v1/tokens`)).json();
    const { pools } = await (await request.get(`${API}/v1/pools?limit=200`)).json();
    for (const t of tokens.filter((x: any) => !STABLES.includes(x.symbol))) {
      const stablePools = pools.filter((p: any) => (p.token0.address === t.address && p.token1.isStable) || (p.token1.address === t.address && p.token0.isStable));
      if (stablePools.length === 0) continue;
      const depth = (p: any) => p.tvlUsd;
      const deepest = stablePools.sort((a: any, b: any) => depth(b) - depth(a))[0];
      const implied = deepest.token0.address === t.address ? deepest.price0 : deepest.price1;
      expect(Math.abs(t.priceUsd - implied) / implied, `${t.symbol} price ${t.priceUsd} vs deepest stable pool ${implied}`).toBeLessThan(0.002);
    }
  });

  test("explore: discovery tabs switch the token list", async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto("/explore");
    await expect(page.getByTestId("token-row")).toHaveCount(7);
    await page.getByTestId("disc-tab-gainers").click();
    await expect(page.getByTestId("tokens-table")).toHaveAttribute("data-tab", "gainers");
    await expect(page.getByTestId("token-row").first()).toBeVisible();
    for (const s of STABLES) await expect(page.locator(`[data-testid="token-row"][data-symbol="${s}"]`)).toHaveCount(0);
    await page.getByTestId("disc-tab-new").click();
    await expect(page.getByTestId("tokens-table")).toHaveAttribute("data-tab", "new");
    await expect(page.getByTestId("token-row").first()).toBeVisible();
    await page.getByTestId("disc-tab-all").click();
    await expect(page.getByTestId("token-row")).toHaveCount(7);
    expect(errors).toEqual([]);
  });

  test("token page lists safety flags", async ({ page, request }) => {
    const { tokens } = await (await request.get(`${API}/v1/tokens`)).json();
    const link = tokens.find((t: any) => t.symbol === "tLINK");
    await page.goto(`/tokens/${link.address}`);
    await expect(page.getByTestId("token-risk")).toContainText("Test token");
  });
});
