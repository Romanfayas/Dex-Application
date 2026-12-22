import { expect, test } from "@playwright/test";
import { API, trackErrors } from "./helpers";

test.describe("landing page", () => {
  test("renders the pitch, live numbers that match the API, live markets and every feature link", async ({ page, request }) => {
    const errors = trackErrors(page);
    await page.goto("/");
    await expect(page.getByTestId("landing")).toBeVisible();
    await expect(page.getByTestId("landing-headline")).toContainText("Trade, earn and launch");

    // the four headline numbers are the real ones from the API, not decoration
    const g = await (await request.get(`${API}/v1/stats/global`)).json();
    await expect(page.getByTestId("landing-stat-pools")).toHaveText(String(g.poolCount));
    await expect(page.getByTestId("landing-stat-traders")).toHaveText(String(g.traders));
    await expect(page.getByTestId("landing-stat-tvl")).toContainText(/^\$[\d.,]+[KMB]?$/);
    await expect(page.getByTestId("landing-stat-volume")).toContainText(/^\$/);

    // live markets: the biggest pools by TVL, each linking to its pool page
    const rows = page.getByTestId("landing-market-row");
    await expect(rows.first()).toBeVisible();
    expect(await rows.count()).toBeGreaterThanOrEqual(3);
    const pools = (await (await request.get(`${API}/v1/pools?limit=100`)).json()).pools as any[];
    const topPool = [...pools].sort((a, b) => b.tvlUsd - a.tvlUsd)[0];
    await expect(rows.first()).toHaveAttribute("href", `/pools/${topPool.address}`);
    await expect(rows.first()).toContainText(`${topPool.token0.symbol} / ${topPool.token1.symbol}`);

    // six features, none of them dead links
    const feats = page.getByTestId("landing-feature");
    await expect(feats).toHaveCount(6);
    for (const href of await feats.evaluateAll((els) => els.map((e) => e.getAttribute("href")!))) {
      expect(href, "feature link").toMatch(/^\/(swap|liquidity|farms|launch|portfolio)$/);
    }
    await expect(page.getByTestId("landing-step")).toHaveCount(3);
    expect(errors).toEqual([]);
  });

  test("Launch app opens the swap; the menu has Swap but no API link; /developers is gone", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "API" })).toHaveCount(0);
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Swap" })).toBeVisible();
    await page.getByTestId("landing-launch-app").click();
    await expect(page).toHaveURL(/\/swap$/);
    await expect(page.getByTestId("swap-card")).toBeVisible();
    await page.getByRole("link", { name: /home$/ }).first().click();         // the logo goes back to the landing page
    await expect(page.getByTestId("landing")).toBeVisible();
    expect((await page.request.get("/developers")).status()).toBe(404);
  });

  test("the other calls to action go where they say", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("landing-faucet").click();
    await expect(page).toHaveURL(/\/faucet$/);
    await page.goto("/");
    await page.getByTestId("landing-explore").click();
    await expect(page).toHaveURL(/\/explore$/);
    await page.goto("/");
    await page.getByTestId("landing-cta-launch").click();
    await expect(page).toHaveURL(/\/swap$/);
  });

  test("still presentable when the API is down (pitch and buttons work, no blank screen)", async ({ page }) => {
    await page.route(/127\.0\.0\.1:4110|localhost:4110/, (r) => r.abort());
    await page.goto("/");
    await expect(page.getByTestId("landing-headline")).toBeVisible();
    await expect(page.getByTestId("landing-launch-app")).toBeVisible();
    await expect(page.getByTestId("landing-feature")).toHaveCount(6);
    await page.getByTestId("landing-launch-app").click();
    await expect(page.getByTestId("swap-card")).toBeVisible();
  });

  test("mobile: no horizontal overflow and the main button is reachable", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto("/");
    await expect(page.getByTestId("landing-launch-app")).toBeVisible();
    await expect(page.getByTestId("landing-market-row").first()).toBeVisible();
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  });

  test("the landing page never mentions the admin console", async ({ page }) => {
    await page.goto("/");
    const html = (await page.content()).toLowerCase();
    expect(html).not.toContain("operator console");
    expect(html).not.toContain("/v1/admin");
  });
});
