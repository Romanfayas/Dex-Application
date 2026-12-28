import { expect, test } from "@playwright/test";
import { API, DEMO_ADDR, connectDemoWallet, ensureConnected, fundDemo, pickToken, tokenBalance, trackErrors } from "./helpers";

test.describe.configure({ mode: "serial" });

const positions = async (request: any) => (await (await request.get(`${API}/v1/accounts/${DEMO_ADDR}/positions`)).json()).positions as any[];

test.describe("liquidity", () => {
  test("faucet: mint, cooldown message, balance updates", async ({ page }) => {
    const before = await tokenBalance("tUSDT");
    await page.goto("/faucet");
    await connectDemoWallet(page);
    await page.getByTestId("claim-tUSDT").click();
    await expect(page.getByText(/Received .* tUSDT/).first()).toBeVisible();
    // after a claim the button turns into a disabled "Claimed" state with the next-claim countdown (no second mint is possible)
    await expect(page.getByTestId("claim-tUSDT")).toHaveAttribute("data-claimed", "true");
    await expect(page.getByTestId("claim-tUSDT")).toBeDisabled();
    await expect(page.getByTestId("next-claim-tUSDT")).toContainText("Next claim in");
    // one claim = exactly 10 stablecoins (6 decimals); nothing else was minted
    expect((await tokenBalance("tUSDT")) - before).toBe(10n * 10n ** 6n);
    await expect(page.getByTestId("faucet-list")).toContainText("Balance:");
  });

  test("add liquidity to an existing pool: ratio auto-fills, shows share, creates position", async ({ page, request }) => {
    const errors = trackErrors(page);
    await fundDemo("tUSDC", 5_000n); await fundDemo("tUSDT", 5_000n); // the faucet only drips 10 stablecoins
    await page.goto("/liquidity?a=tUSDC&b=tUSDT");
    await ensureConnected(page);
    await page.getByTestId("liq-a-input").fill("1000");
    await expect(page.getByTestId("liq-b-input")).not.toHaveValue("");
    const b = Number(await page.getByTestId("liq-b-input").inputValue());
    expect(b).toBeGreaterThan(990); expect(b).toBeLessThan(1010); // 1:1 pool
    await expect(page.getByTestId("pool-share")).toHaveText(/0\.\d+%|<0\.01%/);
    await page.getByTestId("liq-action").click();
    await expect(page.getByText("Liquidity added").first()).toBeVisible({ timeout: 45_000 });

    await expect.poll(async () => (await positions(request)).length, { timeout: 30_000 }).toBeGreaterThan(0);
    await expect(page.getByTestId("position").first()).toBeVisible({ timeout: 30_000 });
    expect(errors).toEqual([]);
  });

  test("remove 50% of a position returns tokens and shrinks the position", async ({ page, request }) => {
    await page.goto("/liquidity");
    await connectDemoWallet(page);
    await expect(page.getByTestId("position").first()).toBeVisible({ timeout: 30_000 });
    const before = (await positions(request))[0];
    await page.getByTestId("remove-btn").first().click();
    await page.getByRole("button", { name: "50%" }).click();
    await expect(page.getByTestId("remove-pct")).toHaveText("50%");
    await expect(page.getByTestId("remove-out0")).toHaveText(/[1-9]/);
    await page.getByTestId("remove-confirm").click();
    await expect(page.getByText("Liquidity removed").first()).toBeVisible({ timeout: 45_000 });
    await expect.poll(async () => BigInt((await positions(request))[0].lpBalance), { timeout: 30_000 }).toBeLessThan(BigInt(before.lpBalance));
    const after = (await positions(request))[0];
    const ratio = Number(BigInt(after.lpBalance) * 1000n / BigInt(before.lpBalance)) / 1000;
    expect(ratio).toBeGreaterThan(0.49); expect(ratio).toBeLessThan(0.51);
  });

  test("create a brand-new pool (tLINK/tWBTC): shows new-pool notice, becomes tradeable & indexed", async ({ page, request }) => {
    await fundDemo("tLINK", 1_000n);                                  // the faucet only drips ~$10 of each token
    await fundDemo("tWBTC", 1n);
    await page.goto("/liquidity?a=tLINK&b=tWBTC");
    await ensureConnected(page);
    await expect(page.getByTestId("liq-info")).toContainText("New pool");
    await page.getByTestId("liq-a-input").fill("500"); 
    await page.getByTestId("liq-b-input").fill("0.05");
    await expect(page.getByTestId("liq-action")).toHaveText("Approve & supply");
    await page.getByTestId("liq-action").click();
    await expect(page.getByText("Liquidity added").first()).toBeVisible({ timeout: 60_000 });

    // indexer discovers the pair created in this tx
    await expect.poll(async () => ((await (await request.get(`${API}/v1/pools?search=tLINK`)).json()).pools as any[]).some((p) => p.token0.symbol + p.token1.symbol === "tWBTCtLINK" || p.token0.symbol + p.token1.symbol === "tLINKtWBTC"), { timeout: 30_000 }).toBe(true);

    // now directly swappable
    await page.goto("/swap");
    await pickToken(page, "in", "tLINK");
    await pickToken(page, "out", "tWBTC");
    await page.getByTestId("swap-amount-in").fill("10");
    await expect(page.getByTestId("swap-amount-out")).toHaveText(/[1-9]/);
  });

  test("add liquidity with native ETH (addLiquidityETH)", async ({ page }) => {
    await fundDemo("tDAI", 5_000n);
    await page.goto("/liquidity?a=ETH&b=tDAI");
    await ensureConnected(page);
    await page.getByTestId("liq-a-input").fill("0.5");
    await expect(page.getByTestId("liq-b-input")).not.toHaveValue("");
    const dai = Number(await page.getByTestId("liq-b-input").inputValue());
    expect(dai).toBeGreaterThan(1500);
    await page.getByTestId("liq-action").click();
    await expect(page.getByText("Liquidity added").first()).toBeVisible({ timeout: 60_000 });
  });
});
