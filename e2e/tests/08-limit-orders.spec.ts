import { expect, test, type Page } from "@playwright/test";
import { API, DEMO_ADDR, balanceOfAddr, claim, ensureConnected, ethBalance, hh, marketSwap, rpcCall, trackErrors, waitForOrder } from "./helpers";

test.describe.configure({ mode: "serial" });
const BOOK = hh.limitOrderBook;
const marketPrice = async (page: Page) => {
  await expect.poll(async () => Number(await page.getByTestId("limit-market").getAttribute("data-price")), { timeout: 20_000 }).toBeGreaterThan(0);
  return Number(await page.getByTestId("limit-market").getAttribute("data-price"));
};
async function openLimit(page: Page) {
  await page.goto("/swap");
  await ensureConnected(page);
  await page.getByTestId("tab-limit").click();
  await expect(page.getByTestId("limit-card")).toBeVisible();
}
const pickLimitToken = async (page: Page, side: "in" | "out", symbol: string) => {
  await page.getByTestId(side === "in" ? "limit-in-btn" : "limit-out-btn").click();
  await page.getByTestId(`token-option-${symbol}`).click();
};

test.describe("F3 limit orders", () => {
  test("tabs: Swap | Limit switch cards; limit card shows empty order list", async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto("/swap");
    await ensureConnected(page);
    await expect(page.getByTestId("swap-card")).toBeVisible();
    await page.getByTestId("tab-limit").click();
    await expect(page.getByTestId("limit-card")).toBeVisible();
    await expect(page.getByTestId("swap-card")).toHaveCount(0);
    await expect(page.getByTestId("limit-action")).toHaveText("Enter an amount");
    await page.getByTestId("tab-swap").click();
    await expect(page.getByTestId("swap-card")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("form validation and price helpers", async ({ page }) => {
    await claim(page, "tDAI");
    await openLimit(page);
    const m = await marketPrice(page);
    expect(m).toBeGreaterThan(0.9); expect(m).toBeLessThan(1.1); // tDAI -> tUSDC ~1:1
    await page.getByTestId("limit-amount").fill("99999999");
    await expect(page.getByTestId("limit-action")).toHaveText("Insufficient tDAI balance");
    await page.getByTestId("limit-amount").fill("100");
    await expect(page.getByTestId("limit-action")).toHaveText("Enter a limit price");
    await page.getByTestId("limit-preset-5").click();
    const typed = Number(await page.getByTestId("limit-price").inputValue());
    expect(typed / m).toBeCloseTo(1.05, 2);
    await expect(page.getByTestId("limit-vs-market")).toContainText("+5.00% vs market");
    const receive = await page.getByTestId("limit-receive").textContent();
    expect(Number((receive ?? "").replace(/[^0-9.]/g, ""))).toBeCloseTo(100 * typed, 1);
    await expect(page.getByTestId("limit-instant-warning")).toHaveCount(0);
    await page.getByTestId("limit-price").fill(String(m * 0.98));
    await expect(page.getByTestId("limit-instant-warning")).toBeVisible();
    // picking the same token on both sides flips instead of breaking
    await pickLimitToken(page, "in", "tUSDC");
    await expect(page.getByTestId("limit-out-btn")).toContainText("tDAI");
  });

  test("place an order above market: tokens go into escrow, order is indexed and shown as open", async ({ page, request }) => {
    const errors = trackErrors(page);
    await openLimit(page);
    await marketPrice(page);
    const daiBefore = await balanceOfAddr("tDAI", DEMO_ADDR);
    const escrowBefore = await balanceOfAddr("tDAI", BOOK);
    await page.getByTestId("limit-amount").fill("500");
    await page.getByTestId("limit-preset-10").click();
    await expect(page.getByTestId("limit-action")).toContainText(/Approve tDAI & place order|Place limit order/);
    await page.getByTestId("limit-action").click();
    await expect(page.getByText("Limit order placed").first()).toBeVisible({ timeout: 45_000 });

    expect(daiBefore - (await balanceOfAddr("tDAI", DEMO_ADDR))).toBe(500n * 10n ** 18n);
    expect((await balanceOfAddr("tDAI", BOOK)) - escrowBefore).toBe(500n * 10n ** 18n);

    const o = await waitForOrder(request, "open");
    expect(o.tokenIn.symbol).toBe("tDAI"); expect(o.tokenOut.symbol).toBe("tUSDC");
    expect(BigInt(o.amountIn)).toBe(500n * 10n ** 18n);
    expect(o.limitPrice).toBeGreaterThan(1.05);
    await expect(page.getByTestId("order-row").first()).toHaveAttribute("data-status", "open");
    await expect(page.getByTestId("order-gap").first()).toContainText("market needs +");
    await page.waitForTimeout(6000); // keeper runs every 2.5s: an order above market must NOT be filled
    expect((await waitForOrder(request, "open", o.id, 3000)).status).toBe("open");
    expect(errors).toEqual([]);
  });

  test("cancel returns the exact escrow to the wallet", async ({ page, request }) => {
    await openLimit(page);
    const open = await waitForOrder(request, "open");
    const before = await balanceOfAddr("tDAI", DEMO_ADDR);
    await page.locator(`[data-testid="order-row"][data-id="${open.id}"] [data-testid="order-cancel"]`).click();
    await expect(page.getByText("Order cancelled").first()).toBeVisible({ timeout: 45_000 });
    expect((await balanceOfAddr("tDAI", DEMO_ADDR)) - before).toBe(BigInt(open.amountIn));
    await waitForOrder(request, "cancelled", open.id);
    await expect(page.locator(`[data-testid="order-row"][data-id="${open.id}"]`)).toHaveAttribute("data-status", "cancelled");
  });

  test("an order priced below market is filled automatically by the keeper; maker gets the whole output", async ({ page, request }) => {
    await openLimit(page);
    const m = await marketPrice(page);
    const usdcBefore = await balanceOfAddr("tUSDC", DEMO_ADDR);
    const keeperUsdc = await balanceOfAddr("tUSDC", "0x8626f6940E2eb28930eFb4CeF49B2d1F2C9C1199");
    await page.getByTestId("limit-amount").fill("300");
    await page.getByTestId("limit-price").fill(String(Number((m * 0.99).toPrecision(6))));
    await expect(page.getByTestId("limit-instant-warning")).toBeVisible();
    await page.getByTestId("limit-action").click();
    await expect(page.getByText("Limit order placed").first()).toBeVisible({ timeout: 45_000 });

    const filled = await waitForOrder(request, "filled", undefined, 40_000);
    expect(BigInt(filled.amountOut)).toBeGreaterThanOrEqual(BigInt(filled.minAmountOut));
    expect((await balanceOfAddr("tUSDC", DEMO_ADDR)) - usdcBefore).toBe(BigInt(filled.amountOut)); // exact: nothing skimmed
    expect(await balanceOfAddr("tUSDC", "0x8626f6940E2eb28930eFb4CeF49B2d1F2C9C1199")).toBe(keeperUsdc); // keeper earned no tokens
    await expect(page.locator(`[data-testid="order-row"][data-id="${filled.id}"]`)).toHaveAttribute("data-status", "filled", { timeout: 20_000 });
  });

  test("a resting order fills automatically when the market moves to its price", async ({ page, request }) => {
    await openLimit(page);
    const m = await marketPrice(page);
    await page.getByTestId("limit-amount").fill("200");
    await page.getByTestId("limit-price").fill(String(Number((m * 1.03).toPrecision(6))));   // wants 3% above market
    await page.getByTestId("limit-action").click();
    await expect(page.getByText("Limit order placed").first()).toBeVisible({ timeout: 45_000 });
    const resting = await waitForOrder(request, "open");
    await page.waitForTimeout(5000);
    expect((await waitForOrder(request, "open", resting.id, 3000)).status).toBe("open");

    // someone buys a lot of DAI: its price (in USDC) rises ~5-10%
    await marketSwap("tUSDC", "tDAI", 12_000);
    const filled = await waitForOrder(request, "filled", resting.id, 40_000);
    expect(BigInt(filled.amountOut)).toBeGreaterThanOrEqual(BigInt(filled.minAmountOut));
    // put the market back for the other tests
    await marketSwap("tDAI", "tUSDC", 11_000);
  });

  test("selling native ETH escrows WETH and a cancel refunds ETH", async ({ page, request }) => {
    await openLimit(page);
    await pickLimitToken(page, "in", "ETH");
    await pickLimitToken(page, "out", "tUSDC");
    await marketPrice(page);
    await page.getByTestId("limit-amount").fill("0.5");
    await page.getByTestId("limit-preset-10").click();
    const ethBefore = await ethBalance(DEMO_ADDR);
    await page.getByTestId("limit-action").click();
    await expect(page.getByText("Limit order placed").first()).toBeVisible({ timeout: 45_000 });
    const o = await waitForOrder(request, "open");
    expect(o.nativeIn).toBe(true);
    expect(ethBefore - (await ethBalance(DEMO_ADDR))).toBeGreaterThanOrEqual(5n * 10n ** 17n);
    await page.locator(`[data-testid="order-row"][data-id="${o.id}"] [data-testid="order-cancel"]`).click();
    await expect(page.getByText("Order cancelled").first()).toBeVisible({ timeout: 45_000 });
    expect(ethBefore - (await ethBalance(DEMO_ADDR))).toBeLessThan(5n * 10n ** 15n); // only gas lost
  });

  test("an expired order is refunded automatically by the keeper", async ({ page, request }) => {
    await openLimit(page);
    await marketPrice(page);
    const before = await balanceOfAddr("tDAI", DEMO_ADDR);
    await page.getByTestId("limit-amount").fill("150");
    await page.getByTestId("limit-preset-10").click();
    await page.getByTestId("limit-expiry-1h").click();
    await page.getByTestId("limit-action").click();
    await expect(page.getByText("Limit order placed").first()).toBeVisible({ timeout: 45_000 });
    const o = await waitForOrder(request, "open");
    expect(before - (await balanceOfAddr("tDAI", DEMO_ADDR))).toBe(150n * 10n ** 18n);
    await rpcCall("evm_increaseTime", [3 * 3600]);   // jump the chain clock 3h
    await rpcCall("evm_mine");
    await waitForOrder(request, "expired", o.id, 40_000);
    expect(await balanceOfAddr("tDAI", DEMO_ADDR)).toBe(before);
  });

  test("orders stats endpoint reports keeper activity", async ({ request }) => {
    const s = await (await request.get(`${API}/v1/orders/stats`)).json();
    expect(s.byStatus.filled).toBeGreaterThanOrEqual(2);
    expect(s.byStatus.cancelled).toBeGreaterThanOrEqual(2);
    expect(s.byStatus.expired).toBeGreaterThanOrEqual(1);
    expect(s.keeper.running).toBe(true);
    expect(s.keeper.filled).toBeGreaterThanOrEqual(2);
  });
});
