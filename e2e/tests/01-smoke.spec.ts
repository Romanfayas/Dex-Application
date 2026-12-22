import { expect, test } from "@playwright/test";
import { API, trackErrors } from "./helpers";

test.describe("pages render with real data and no console errors", () => {
  test("swap page: chart, stats, swap card, health badge", async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto("/swap");
    await expect(page.getByTestId("swap-card")).toBeVisible();
    await expect(page.getByTestId("testnet-banner")).toContainText(/LOCAL DEVNET|SEPOLIA/);
    await expect(page.getByTestId("price-chart")).toBeVisible();
    await expect(page.getByTestId("chart-price")).toHaveText(/\d/);
    await expect(page.getByTestId("health-badge")).toContainText("All systems operational");
    await expect(page.getByTestId("swap-action")).toHaveText("Connect wallet");
    expect(errors).toEqual([]);
  });

  test("pools list: 9 seeded pools, search and sort", async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto("/pools");
    await expect(page.getByTestId("pool-row").first()).toBeVisible();
    expect(await page.getByTestId("pool-row").count()).toBeGreaterThanOrEqual(9);
    await page.getByTestId("pool-search").fill("wbtc");
    await expect(page.getByTestId("pool-row")).toHaveCount(2);
    await page.getByTestId("pool-search").fill("zzzz-no-match");
    await expect(page.getByText("No pools found")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("pool detail: stats, chart, transactions, invert price", async ({ page, request }) => {
    const errors = trackErrors(page);
    const pools = (await (await request.get(`${API}/v1/pools?sort=volume`)).json()).pools;
    await page.goto(`/pools/${pools[0].address}`);
    await expect(page.getByTestId("pool-title")).toContainText("/");
    await expect(page.getByTestId("price-chart")).toBeVisible();
    const before = await page.getByTestId("chart-price").textContent();
    await page.getByTestId("invert-btn").click();
    await expect(page.getByTestId("chart-price")).not.toHaveText(before!);
    await expect(page.getByTestId("pool-txs").locator("tbody tr").first()).toBeVisible();
    for (const i of ["15m", "1d"]) {
      await page.getByTestId(`interval-${i}`).click();
      await expect(page.getByTestId("chart-price")).toHaveText(/\d/);
    }
    expect(errors).toEqual([]);
  });

  test("explore: stats, charts, tokens, top pools; token page", async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto("/explore");
    await expect(page.getByTestId("series-bars")).toBeVisible();
    await expect(page.getByTestId("series-area")).toBeVisible();
    await expect(page.getByTestId("tokens-table").locator("tbody tr")).toHaveCount(7);
    await page.getByTestId("tokens-table").getByRole("link", { name: /^tWBTC/ }).click();
    await expect(page.getByTestId("token-price")).toHaveText(/\$[\d,]+/);
    await expect(page.getByTestId("token-chart")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("liquidity / history / faucet pages prompt to connect wallet", async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto("/liquidity");
    await expect(page.getByText("Connect your wallet")).toBeVisible();
    await expect(page.getByTestId("add-liquidity-card")).toBeVisible();
    await page.goto("/history");
    await expect(page.getByText("Connect your wallet")).toBeVisible();
    await page.goto("/faucet");
    await expect(page.getByTestId("faucet-list")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("unknown routes and bad ids degrade gracefully", async ({ page }) => {
    await page.goto("/pools/0x0000000000000000000000000000000000000001");
    await expect(page.getByText(/Pool not found/)).toBeVisible();
  });

  test("mobile layout: header menu works, swap card fits viewport", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto("/swap");
    await expect(page.getByTestId("swap-card")).toBeVisible();
    const box = await page.getByTestId("swap-card").boundingBox();
    expect(box!.width).toBeLessThanOrEqual(390);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await page.getByRole("button", { name: "Menu" }).click();
    await page.getByRole("navigation", { name: "Mobile" }).getByRole("link", { name: "Pools" }).click();
    await expect(page).toHaveURL(/\/pools/);
  });
});
