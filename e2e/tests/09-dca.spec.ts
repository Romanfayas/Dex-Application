import { expect, test, type Page } from "@playwright/test";
import { API, DEMO_ADDR, balanceOfAddr, claim, ensureConnected, ethBalance, hh, skipChainTime, trackErrors, waitForPlan, plans } from "./helpers";

test.describe.configure({ mode: "serial" });
const VAULT = hh.dcaVault;

async function openDca(page: Page) {
  await page.goto("/swap");
  await ensureConnected(page);
  await page.getByTestId("tab-dca").click();
  await expect(page.getByTestId("dca-card")).toBeVisible();
  await expect.poll(async () => Number(await page.getByTestId("dca-market").getAttribute("data-price")), { timeout: 20_000 }).toBeGreaterThan(0);
}
const pick = async (page: Page, side: "in" | "out", symbol: string) => {
  await page.getByTestId(side === "in" ? "dca-in-btn" : "dca-out-btn").click();
  await page.getByTestId(`token-option-${symbol}`).click();
};

test.describe("F4 recurring buys (DCA)", () => {
  test("tab shows the form, an empty list, and sensible defaults", async ({ page }) => {
    const errors = trackErrors(page);
    await claim(page, "tUSDC");
    await openDca(page);
    await expect(page.getByTestId("plans-empty")).toBeVisible();
    await expect(page.getByTestId("dca-action")).toHaveText("Enter an amount per purchase");
    const market = Number(await page.getByTestId("dca-market").getAttribute("data-price"));
    const floor = Number(await page.getByTestId("dca-floor").inputValue());
    expect(floor / market).toBeCloseTo(0.75, 2);                 // default price floor: 25% below market
    await page.getByTestId("dca-amount").fill("100");
    await page.getByTestId("dca-cycles").fill("4");
    await expect(page.getByTestId("dca-total")).toContainText("400 tUSDC");
    await page.getByTestId("dca-amount").fill("99999999");
    await expect(page.getByTestId("dca-action")).toHaveText("Insufficient tUSDC balance");
    await page.getByTestId("dca-amount").fill("100");
    await page.getByTestId("dca-cycles").fill("0");
    await expect(page.getByTestId("dca-action")).toHaveText("Enter the number of purchases");
    await page.getByTestId("dca-floor-10").click();
    await expect(page.getByTestId("dca-floor-vs")).toContainText("-10.0% vs market");
    expect(errors).toEqual([]);
  });

  test("a 3-purchase plan runs automatically on schedule, ends completed, and the numbers add up", async ({ page, request }) => {
    const errors = trackErrors(page);
    await openDca(page);
    const usdc0 = await balanceOfAddr("tUSDC", DEMO_ADDR), btc0 = await balanceOfAddr("tWBTC", DEMO_ADDR);
    await page.getByTestId("dca-amount").fill("100");
    await page.getByTestId("dca-cycles").fill("3");
    await page.getByTestId("dca-interval-60").click();
    await expect(page.getByTestId("dca-action")).toContainText(/Approve tUSDC & start plan|Start recurring buy/);
    await page.getByTestId("dca-action").click();
    await expect(page.getByText("Recurring buy started").first()).toBeVisible({ timeout: 45_000 });
    expect(usdc0 - (await balanceOfAddr("tUSDC", DEMO_ADDR))).toBeGreaterThanOrEqual(0n); // escrowed (first buy may already have run)

    // purchase 1 happens right away
    const p1 = await waitForPlan(request, (p) => p.cyclesDone >= 1);
    await expect(page.locator(`[data-testid="plan-row"][data-id="${p1.id}"]`)).toHaveAttribute("data-done", /[1-9]/, { timeout: 20_000 });
    // not before the interval: still 1 after a few keeper ticks
    await page.waitForTimeout(6000);
    expect((await plans(request)).find((p) => p.id === p1.id).cyclesDone).toBe(1);

    await skipChainTime(61);
    await waitForPlan(request, (p) => p.cyclesDone >= 2, p1.id);
    await skipChainTime(61);
    const done = await waitForPlan(request, (p) => p.status === "completed", p1.id);

    expect(done.cyclesDone).toBe(3); expect(done.executions).toHaveLength(3);
    expect(BigInt(done.totalIn)).toBe(300n * 10n ** 6n);                                       // spent exactly 3 x 100
    expect(usdc0 - (await balanceOfAddr("tUSDC", DEMO_ADDR))).toBe(300n * 10n ** 6n);
    expect((await balanceOfAddr("tWBTC", DEMO_ADDR)) - btc0).toBe(BigInt(done.totalOut));      // received == indexed total
    expect(done.executions.reduce((s: bigint, e: any) => s + BigInt(e.amountOut), 0n)).toBe(BigInt(done.totalOut));
    expect(await balanceOfAddr("tUSDC", VAULT)).toBe(0n);                                       // nothing left in escrow
    const hOut = Number(done.totalOut) / 1e8, hIn = Number(done.totalIn) / 1e6;
    expect(done.avgPrice).toBeCloseTo(hOut / hIn, 12);
    await expect(page.locator(`[data-testid="plan-row"][data-id="${done.id}"]`)).toHaveAttribute("data-status", "completed", { timeout: 20_000 });
    await expect(page.getByTestId("plan-progress").first()).toHaveAttribute("style", /width: 100%/);
    expect(errors).toEqual([]);
  });

  test("cancelling mid-way refunds exactly the unspent part", async ({ page, request }) => {
    await openDca(page);
    await page.getByTestId("dca-amount").fill("100");
    await page.getByTestId("dca-cycles").fill("4");
    await page.getByTestId("dca-interval-3600").click();
    await page.getByTestId("dca-action").click();
    await expect(page.getByText("Recurring buy started").first()).toBeVisible({ timeout: 45_000 });
    const p = await waitForPlan(request, (x) => x.status === "active" && x.cyclesDone >= 1 && x.cyclesTotal === 4);
    const usdcBefore = await balanceOfAddr("tUSDC", DEMO_ADDR);
    await page.locator(`[data-testid="plan-row"][data-id="${p.id}"] [data-testid="plan-cancel"]`).click();
    await expect(page.getByText("Plan cancelled").first()).toBeVisible({ timeout: 45_000 });
    expect((await balanceOfAddr("tUSDC", DEMO_ADDR)) - usdcBefore).toBe(300n * 10n ** 6n);       // 3 unexecuted cycles
    const c = await waitForPlan(request, (x) => x.status === "cancelled", p.id);
    expect(BigInt(c.refund)).toBe(300n * 10n ** 6n);
    expect(await balanceOfAddr("tUSDC", VAULT)).toBe(0n);
    // a cancelled plan never runs again
    await skipChainTime(3700);
    await page.waitForTimeout(6000);
    expect((await plans(request)).find((x) => x.id === p.id).cyclesDone).toBe(1);
  });

  test("the price floor is respected: a plan whose floor is above market never executes", async ({ page, request }) => {
    await openDca(page);
    const market = Number(await page.getByTestId("dca-market").getAttribute("data-price"));
    await page.getByTestId("dca-amount").fill("100");
    await page.getByTestId("dca-cycles").fill("2");
    await page.getByTestId("dca-floor").fill(String(Number((market * 1.5).toPrecision(6)))); // wants 50% more than market gives
    await page.getByTestId("dca-action").click();
    await expect(page.getByText("Recurring buy started").first()).toBeVisible({ timeout: 45_000 });
    const p = await waitForPlan(request, (x) => x.status === "active" && x.cyclesTotal === 2 && x.cyclesDone === 0);
    await page.waitForTimeout(8000);
    expect((await plans(request)).find((x) => x.id === p.id).cyclesDone).toBe(0);
    const before = await balanceOfAddr("tUSDC", DEMO_ADDR);
    await page.locator(`[data-testid="plan-row"][data-id="${p.id}"] [data-testid="plan-cancel"]`).click();
    await expect(page.getByText("Plan cancelled").first()).toBeVisible({ timeout: 45_000 });
    expect((await balanceOfAddr("tUSDC", DEMO_ADDR)) - before).toBe(200n * 10n ** 6n);          // everything returned
  });

  test("paying with native ETH: two 0.1 ETH purchases, cancel returns the unspent ETH", async ({ page, request }) => {
    await openDca(page);
    await pick(page, "in", "ETH");
    await pick(page, "out", "tUSDC");
    await expect.poll(async () => Number(await page.getByTestId("dca-market").getAttribute("data-price")), { timeout: 20_000 }).toBeGreaterThan(1000);
    const usdc0 = await balanceOfAddr("tUSDC", DEMO_ADDR);
    await page.getByTestId("dca-amount").fill("0.1");
    await page.getByTestId("dca-cycles").fill("2");
    await page.getByTestId("dca-interval-3600").click();
    await expect(page.getByTestId("dca-action")).toHaveText("Start recurring buy");              // ETH needs no approval
    const eth0 = await ethBalance(DEMO_ADDR);
    await page.getByTestId("dca-action").click();
    await expect(page.getByText("Recurring buy started").first()).toBeVisible({ timeout: 45_000 });
    const p = await waitForPlan(request, (x) => x.nativeIn && x.status === "active" && x.cyclesDone >= 1);
    expect((await balanceOfAddr("tUSDC", DEMO_ADDR)) - usdc0).toBeGreaterThan(300n * 10n ** 6n);  // 0.1 ETH ~ 365 USDC
    await page.locator(`[data-testid="plan-row"][data-id="${p.id}"] [data-testid="plan-cancel"]`).click();
    await expect(page.getByText("Plan cancelled").first()).toBeVisible({ timeout: 45_000 });
    const spentEth = eth0 - (await ethBalance(DEMO_ADDR));
    expect(spentEth).toBeGreaterThanOrEqual(10n ** 17n);                                           // paid the first 0.1 ETH
    expect(spentEth).toBeLessThan(10n ** 17n + 5n * 10n ** 15n);                                   // plus gas only; the 2nd 0.1 came back
  });

  test("stats endpoint counts plans and DCA executions", async ({ request }) => {
    const stats = async () => (await (await request.get(`${API}/v1/orders/stats`)).json());
    await expect.poll(async () => (await stats()).dcaByStatus?.cancelled ?? 0, { timeout: 20_000 }).toBeGreaterThanOrEqual(3); // indexer may lag the last cancel
    const s = await stats();
    expect(s.dcaByStatus.completed).toBeGreaterThanOrEqual(1);
    expect(s.keeper.dcaExecuted).toBeGreaterThanOrEqual(5);
  });
});
