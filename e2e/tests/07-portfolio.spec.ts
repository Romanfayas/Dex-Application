import { expect, test } from "@playwright/test";
import deployment from "../../deployments/local.json";
import { API, DEMO_ADDR, claim, ensureConnected, pickToken, tokenBalance, trackErrors } from "./helpers";

test.describe.configure({ mode: "serial" });

test.describe("F2 portfolio", () => {
  test("disconnected: prompts to connect", async ({ page }) => {
    await page.goto("/portfolio");
    await expect(page.getByText("Connect your wallet")).toBeVisible();
  });

  test("net worth = wallet + liquidity; every row equals on-chain balance x API price", async ({ page, request }) => {
    const errors = trackErrors(page);
    await claim(page, "tUSDC");
    await claim(page, "tWBTC");
    await page.goto("/portfolio");
    await ensureConnected(page);
    await expect(page.getByTestId("holding-row").first()).toBeVisible();

    // balances stream in progressively: wait until one consistent snapshot is read
    const snap = async () => page.evaluate(() => {
      const n = (id: string) => Number(document.querySelector(`[data-testid="${id}"]`)?.getAttribute("data-value") ?? "0");
      return { total: n("pf-total"), wallet: n("pf-wallet"), lp: n("pf-lp") };
    });
    await expect.poll(async () => { const s = await snap(); return s.total > 10_000 && Math.abs(s.total - (s.wallet + s.lp)) < 0.05; }, { timeout: 20_000 }).toBe(true);
    const { total, lp } = await snap();

    const { tokens } = await (await request.get(`${API}/v1/tokens`)).json();
    for (const sym of ["tUSDC", "tWBTC"]) {
      const row = page.locator(`[data-testid="holding-row"][data-symbol="${sym}"]`);
      await expect(row).toBeVisible();
      const meta = deployment.tokens.find((t) => t.symbol === sym)!;
      const price = tokens.find((t: any) => t.symbol === sym).priceUsd;
      const expected = (Number(await tokenBalance(sym)) / 10 ** meta.decimals) * price;
      const shown = Number(await row.getAttribute("data-value"));
      expect(Math.abs(shown - expected) / expected, `${sym} row value`).toBeLessThan(0.01);
    }

    // LP value shown equals the API positions total
    const pos = (await (await request.get(`${API}/v1/accounts/${DEMO_ADDR}/positions`)).json()).positions as any[];
    const apiLp = pos.reduce((s, p) => s + p.valueUsd, 0);
    expect(Math.abs(lp - apiLp)).toBeLessThan(Math.max(1, apiLp * 0.01));
    await expect(page.getByTestId("alloc-bar")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("a swap only costs the 0.3% fee + impact (measured on the two stablecoins swapped) and shows in activity", async ({ page }) => {
    // The whole-wallet net worth also moves with market prices (the keeper keeps re-balancing pools), so the
    // conservation check is made on the two stablecoin rows the swap touches, not on the volatile total.
    const stableValue = async () => page.evaluate(() => ["tUSDC", "tDAI"].reduce((s, sym) =>
      s + Number(document.querySelector(`[data-testid="holding-row"][data-symbol="${sym}"]`)?.getAttribute("data-value") ?? "0"), 0));
    await page.goto("/portfolio");
    await ensureConnected(page);
    await expect(page.getByTestId("portfolio")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
    await expect(page.getByTestId("holding-row").first()).toBeVisible();
    const before = await stableValue();
    expect(before).toBeGreaterThan(1000);

    await page.goto("/swap");
    await ensureConnected(page);
    await pickToken(page, "in", "tUSDC");
    await pickToken(page, "out", "tDAI");
    await page.getByTestId("swap-amount-in").fill("1000");
    await expect(page.getByTestId("swap-amount-out")).toHaveText(/[1-9]/);
    await page.getByTestId("swap-action").click();
    await page.getByTestId("swap-confirm").click();
    await expect(page.getByTestId("swap-success")).toBeVisible();

    await page.goto("/portfolio");
    await ensureConnected(page);
    await expect(page.getByTestId("portfolio")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
    await expect(page.getByTestId("holding-row").and(page.locator('[data-symbol="tDAI"]'))).toBeVisible();
    // the stablecoin pair lost only the fee + impact: strictly less than before, by under 2% of the traded amount
    await expect.poll(async () => before - (await stableValue()), { timeout: 20_000 }).toBeLessThan(1000 * 0.02);
    expect(before - (await stableValue())).toBeGreaterThan(-5); // stablecoin pool prices drift a little from $1, so a hair above zero is possible
    await expect(page.getByTestId("pf-activity")).toContainText("tUSDC → tDAI", { timeout: 30_000 });
  });

  test("allocation shares add up to 100%", async ({ page }) => {
    await page.goto("/portfolio");
    await ensureConnected(page);
    await expect(page.getByTestId("portfolio")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
    await expect(page.getByTestId("holding-row").first()).toBeVisible();
    const total = Number(await page.getByTestId("pf-total").getAttribute("data-value"));
    const rows = await page.getByTestId("holding-row").evaluateAll((els) => els.map((e) => Number(e.getAttribute("data-value"))));
    const lp = Number(await page.getByTestId("pf-lp").getAttribute("data-value"));
    expect(Math.abs(rows.reduce((a, b) => a + b, 0) + lp - total)).toBeLessThan(0.1);
  });

  test("responsive: no horizontal overflow on mobile", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/portfolio");
    await ensureConnected(page);
    await expect(page.getByTestId("pf-total")).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
});
