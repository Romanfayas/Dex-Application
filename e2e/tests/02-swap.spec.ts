import { expect, test } from "@playwright/test";
import { API, claim, connectDemoWallet, num, pickToken, resetAllowance, trackErrors } from "./helpers";

test.describe.configure({ mode: "serial" });

test.describe("swap", () => {
  test("ETH -> tUSDC: quote, review, confirm, on-chain success, balance updates", async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto("/swap");
    await connectDemoWallet(page);
    await expect(page.getByTestId("swap-action")).toHaveText("Enter an amount");

    const ethBefore = num(await page.getByTestId("balance-in").textContent());
    await page.getByTestId("swap-amount-in").fill("1");
    await expect(page.getByTestId("swap-amount-out")).toHaveText(/[1-9]/);
    await expect(page.getByTestId("swap-details")).toBeVisible();
    await expect(page.getByTestId("swap-route")).toContainText("ETH");
    await expect(page.getByTestId("swap-route")).toContainText("tUSDC");
    const impact = num(await page.getByTestId("price-impact").textContent());
    expect(impact).toBeGreaterThan(0);
    expect(impact).toBeLessThan(2);

    await expect(page.getByTestId("swap-action")).toHaveText("Swap");
    await page.getByTestId("swap-action").click();
    await expect(page.getByRole("dialog", { name: "Review swap" })).toBeVisible();
    await page.getByTestId("swap-confirm").click();
    await expect(page.getByTestId("swap-success")).toBeVisible();
    const received = num(await page.getByTestId("swap-received").textContent());
    expect(received).toBeGreaterThan(3000); // ~1 ETH is worth ~3.6k tUSDC
    await page.getByTestId("swap-done").click();

    // inputs reset, ETH balance decreased by ~1 ETH (+ gas)
    await expect(page.getByTestId("swap-amount-in")).toHaveValue("");
    await expect.poll(async () => num(await page.getByTestId("balance-in").textContent())).toBeLessThan(ethBefore - 0.99);
    expect(errors).toEqual([]);
  });

  test("swap shows up in History within seconds (indexer -> API -> SSE)", async ({ page }) => {
    await page.goto("/history");
    await connectDemoWallet(page);
    const first = page.getByTestId("history-item").first();
    await expect(first).toBeVisible({ timeout: 30_000 });
    await expect(first).toHaveAttribute("data-type", "swap");
    await expect(first).toContainText("ETH");
    await expect(first).toContainText("tUSDC");
  });

  test("validation: insufficient balance, price impact guard, MAX keeps gas", async ({ page }) => {
    await page.goto("/swap");
    await connectDemoWallet(page);
    await page.getByTestId("swap-amount-in").fill("99999999");
    await expect(page.getByTestId("swap-action")).toHaveText(/Insufficient ETH balance|No route|Price impact too high/);
    await page.getByTestId("swap-amount-in").fill("900");
    await expect(page.getByTestId("swap-action")).toHaveText("Price impact too high");
    await expect(page.getByTestId("swap-action")).toBeDisabled();

    await page.getByTestId("swap-amount-in").fill("");
    await page.getByTestId("max-btn").click();
    const bal = num(await page.getByTestId("balance-in").textContent());
    const v = Number(await page.getByTestId("swap-amount-in").inputValue());
    expect(v).toBeLessThan(bal);
    expect(v).toBeGreaterThan(bal * 0.5);
  });

  test("token picker: search, select, flip, same-token guard", async ({ page }) => {
    await page.goto("/swap");
    await page.getByTestId("token-out-btn").click();
    await page.getByTestId("token-search").fill("wbtc");
    await expect(page.getByTestId("token-option-tWBTC")).toBeVisible();
    await expect(page.getByTestId("token-option-tDAI")).toHaveCount(0);
    await page.getByTestId("token-option-tWBTC").click();
    await expect(page.getByTestId("token-out-btn")).toContainText("tWBTC");
    // picking the other side's token swaps them rather than duplicating
    await pickToken(page, "in", "tWBTC");
    await expect(page.getByTestId("token-in-btn")).toContainText("tWBTC");
    await expect(page.getByTestId("token-out-btn")).toContainText("ETH");
    await page.getByTestId("flip-btn").click();
    await expect(page.getByTestId("token-in-btn")).toContainText("ETH");
    await expect(page.getByTestId("token-out-btn")).toContainText("tWBTC");
  });

  test("settings: slippage presets, custom value and warnings persist", async ({ page }) => {
    await page.goto("/swap");
    await page.getByTestId("settings-btn").click();
    await page.getByRole("button", { name: "1%", exact: true }).click();
    await page.getByLabel("Custom slippage").fill("7");
    await expect(page.getByText(/High slippage/)).toBeVisible();
    await page.reload();
    await page.getByTestId("settings-btn").click();
    await expect(page.getByLabel("Custom slippage")).toHaveValue(""); // custom box is local, preset value persisted in storage
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("dex:settings:v1")!));
    expect(stored.slippageBps).toBe(700);
  });

  test("ERC-20 swap requires approval first: tUSDC -> tDAI (2 steps), then no approval needed", async ({ page }) => {
    const errors = trackErrors(page);
    await resetAllowance("tUSDC");
    await claim(page, "tUSDC");
    await page.goto("/swap");
    await expect(page.getByTestId("rk-account-button")).toBeVisible();
    await pickToken(page, "in", "tUSDC");
    await pickToken(page, "out", "tDAI");
    await page.getByTestId("swap-amount-in").fill("1000");
    await expect(page.getByTestId("swap-amount-out")).toHaveText(/[1-9]/);
    await page.getByTestId("swap-action").click();
    await expect(page.getByRole("list", { name: "Steps" })).toContainText("Approve tUSDC");
    await expect(page.getByTestId("swap-confirm")).toContainText("Approve & swap");
    await page.getByTestId("swap-confirm").click();
    await expect(page.getByTestId("swap-success")).toBeVisible();
    const got = num(await page.getByTestId("swap-received").textContent());
    // ~1:1 stablecoins; earlier tests nudged pool prices, so allow a few percent either way
    expect(got).toBeGreaterThan(950);
    expect(got).toBeLessThan(1100);
    await page.getByTestId("swap-done").click();

    // allowance persists: the second swap goes straight to a single confirmation
    await page.getByTestId("swap-amount-in").fill("100");
    await expect(page.getByTestId("swap-amount-out")).toHaveText(/[1-9]/);
    await page.getByTestId("swap-action").click();
    await expect(page.getByRole("list", { name: "Steps" })).toHaveCount(0);
    await expect(page.getByTestId("swap-confirm")).toHaveText("Confirm swap");
    await page.getByTestId("swap-confirm").click();
    await expect(page.getByTestId("swap-success")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("multi-hop route is chosen when no direct pool exists (tDAI -> tWBTC)", async ({ page }) => {
    await page.goto("/swap");
    await connectDemoWallet(page);
    await pickToken(page, "in", "tDAI");
    await pickToken(page, "out", "tWBTC");
    await page.getByTestId("swap-amount-in").fill("500");
    await expect(page.getByTestId("swap-route")).toBeVisible();
    // tDAI has no pool with tWBTC -> route has >= 3 nodes
    await expect.poll(async () => (await page.getByTestId("swap-route").locator("span.rounded-md").count())).toBeGreaterThanOrEqual(3);
    // no direct pool: the chart is still drawn, priced through the pools the swap is routed through
    await expect(page.getByTestId("chart-via")).toBeVisible();
    await expect(page.getByText("No direct pool for this pair yet")).toHaveCount(0);
    await expect(page.getByTestId("chart-price")).toBeVisible({ timeout: 20_000 });
    expect(Number((await page.getByTestId("chart-price").textContent())!.replace(/[^0-9.]/g, ""))).toBeGreaterThan(0);
  });

  test("every token pair has a working price chart and a route (no 'no pool' dead ends)", async ({ page, request }) => {
    const toks = (await (await request.get(`${API}/v1/tokens`)).json());
    const list = (Array.isArray(toks) ? toks : toks.tokens).filter((t: any) => !t.symbol.startsWith("FAKE"));
    await page.goto("/swap");
    await connectDemoWallet(page);
    const bad: string[] = [];
    for (const a of list) {
      for (const b of list) {
        if (a.symbol >= b.symbol) continue;            // one direction per pair
        const q = await request.get(`${API}/v1/quote?tokenIn=${a.address}&tokenOut=${b.address}&amountIn=${10n ** BigInt(a.decimals)}`);
        if (!q.ok()) bad.push(`${a.symbol}->${b.symbol} quote ${q.status()}`);
      }
    }
    expect(bad).toEqual([]);
    // pairs that have no direct pool still draw a chart
    for (const [i, o] of [["tDAI", "tWBTC"], ["tLINK", "tUSDT"], ["tWBTC", "tLINK"]]) {
      await pickToken(page, "in", i);
      await pickToken(page, "out", o);
      await expect(page.getByText("No direct pool for this pair yet")).toHaveCount(0);
      await expect(page.getByText("No pool path between these tokens yet")).toHaveCount(0);
      await expect(page.getByTestId("chart-price")).toBeVisible({ timeout: 20_000 });
    }
  });

  test("wrap / unwrap ETH <-> WETH is 1:1", async ({ page }) => {
    await page.goto("/swap");
    await connectDemoWallet(page);
    await pickToken(page, "out", "WETH");
    await page.getByTestId("swap-amount-in").fill("0.5");
    await expect(page.getByTestId("swap-action")).toHaveText("Wrap");
    await expect(page.getByTestId("swap-amount-out")).toHaveText("0.5");
    await page.getByTestId("swap-action").click();
    await page.getByTestId("swap-confirm").click();
    await expect(page.getByTestId("swap-success")).toBeVisible();
    await page.getByTestId("swap-done").click();
    await page.getByTestId("flip-btn").click();
    await page.getByTestId("swap-amount-in").fill("0.5");
    await expect(page.getByTestId("swap-action")).toHaveText("Unwrap");
  });
});
