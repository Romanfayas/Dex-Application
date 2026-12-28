import { expect, test, type APIRequestContext } from "@playwright/test";
import { API, DEMO_ADDR, balanceOfAddr, ensureConnected, fundDemo, hh, resetAllowanceFor, skipChainTime, sym, trackErrors } from "./helpers";

test.describe.configure({ mode: "serial" });

const farms = async (request: APIRequestContext, account?: string) =>
  (await (await request.get(`${API}/v1/farms${account ? `?account=${account}` : ""}`)).json());
const novaFarm = (d: any) => d.farms.find((f: any) => f.kind === "lp" && [f.token0?.symbol, f.token1?.symbol].includes("NOVA"));
const single = (d: any) => d.farms.find((f: any) => f.kind === "single");
const H = (v: string | bigint, dec = 18) => Number(BigInt(v)) / 10 ** dec;
const row = (page: any, pid: number) => page.locator(`[data-testid="farm-row"][data-pid="${pid}"]`);
const gotoFarms = async (page: any) => {
  await page.goto("/farms");
  await ensureConnected(page);
  await expect(page.getByTestId("farms-page")).toHaveAttribute("data-ready", "true", { timeout: 20_000 });
};

test.describe("F5 yield farms", () => {
  test("API: farms mirror the chain config (allocation shares, emission, funding)", async ({ request }) => {
    const d = await farms(request);
    expect(d.enabled).toBe(true);
    expect(d.rewardToken.symbol).toBe("NOVA");
    expect(d.farms).toHaveLength(5);
    expect(d.farms.filter((f: any) => f.kind === "lp")).toHaveLength(4);
    expect(single(d).token.symbol).toBe("NOVA");
    expect(d.farms.reduce((s: number, f: any) => s + f.allocShare, 0)).toBeCloseTo(1, 6);
    expect(d.farms.reduce((s: number, f: any) => s + f.rewardPerDay, 0)).toBeCloseTo(d.rewardPerDay, 4);
    expect(H(d.availableRewards)).toBeGreaterThan(1_000_000);     // funded with years of emissions
    for (const f of d.farms) { expect(f.apr).toBeGreaterThan(0); expect(f.aprProjected).toBe(true); }
    expect(await (await request.get(`${API}/v1/farms?account=nope`)).status()).toBe(400);
  });

  test("farms page lists every farm with APR, emissions and a prompt to connect", async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto("/farms");
    await expect(page.getByTestId("farms-page")).toHaveAttribute("data-ready", "true", { timeout: 20_000 });
    await expect(page.getByTestId("farm-row")).toHaveCount(5);
    await expect(page.getByTestId("farms-emission")).toContainText("2,000 NOVA/day");
    await expect(page.getByText("Connect your wallet to stake")).toBeVisible();
    await expect(page.getByTestId("farm-stake-btn").first()).toBeDisabled();
    const names = await page.getByTestId("farm-row").evaluateAll((els) => els.map((e) => e.getAttribute("data-name")));
    expect(names.join("|")).toMatch(/WETH.*tUSDC|tUSDC.*WETH/);
    expect(names).toContain("NOVA");
    expect(errors).toEqual([]);
  });

  test("get LP tokens through the app, then stake them (approve + stake)", async ({ page, request }) => {
    const errors = trackErrors(page);
    await fundDemo("tUSDC", 20_000n);                              // the faucet drips ~$10, far less than the 5,000 NOVA + tUSDC the pool needs
    await fundDemo("NOVA", 20_000n);
    await page.goto("/liquidity?a=NOVA&b=tUSDC");
    await ensureConnected(page);
    await page.getByTestId("liq-a-input").fill("5000");
    await expect(page.getByTestId("liq-b-input")).not.toHaveValue("");
    await page.getByTestId("liq-action").click();
    await expect(page.getByText("Liquidity added").first()).toBeVisible({ timeout: 45_000 });

    await expect.poll(async () => H(novaFarm(await farms(request, DEMO_ADDR)).user.wallet), { timeout: 20_000 }).toBeGreaterThan(0);
    const before = novaFarm(await farms(request, DEMO_ADDR));
    const lp = H(before.user.wallet);
    await resetAllowanceFor(before.lpToken, hh.farm);              // repeatable: force the approval step

    await gotoFarms(page);
    const r = row(page, before.pid);
    await expect(r.getByTestId("farm-unstake-btn")).toBeDisabled();
    await r.getByTestId("farm-stake-btn").click();
    await expect(page.getByTestId("farm-confirm")).toHaveText("Enter an amount");
    await page.getByTestId("farm-amount").fill("999999999");
    await expect(page.getByTestId("farm-confirm")).toHaveText("Insufficient balance");
    await page.getByTestId("farm-max").click();
    expect(Number(await page.getByTestId("farm-amount").inputValue())).toBeCloseTo(lp, 6);
    // first stake needs the LP token approval
    await expect(page.getByTestId("farm-confirm")).toContainText("Approve");
    await page.getByTestId("farm-confirm").click();
    await expect(page.getByText(/approved/).first()).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId("farm-confirm")).toHaveText("Stake", { timeout: 20_000 });
    await page.getByTestId("farm-confirm").click();
    await expect(page.getByText("Staked", { exact: true }).first()).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId("farm-modal")).toHaveCount(0);

    const after = novaFarm(await farms(request, DEMO_ADDR));
    expect(H(after.user.staked)).toBeCloseTo(lp, 6);              // everything moved into the farm
    expect(H(after.user.wallet)).toBe(0);
    expect(after.tvlUsd).toBeGreaterThan(0);
    expect(after.tvlUsd).toBeCloseTo(after.user.stakedUsd, 2);     // we are the only staker
    expect(after.aprProjected).toBe(false);
    await expect(r.getByTestId("farm-staked")).toHaveAttribute("data-value", after.user.staked);
    await expect(r.getByTestId("farm-unstake-btn")).toBeEnabled();
    expect(errors).toEqual([]);
  });

  test("rewards accrue at the emission rate x pool share (1 hour of chain time)", async ({ page, request }) => {
    const errors = trackErrors(page);
    const d0 = await farms(request, DEMO_ADDR);
    const f0 = novaFarm(d0);
    const p0 = H(f0.user.pending);
    await skipChainTime(3600);
    const d1 = await farms(request, DEMO_ADDR);
    const f1 = novaFarm(d1);
    const gained = H(f1.user.pending) - p0;
    const expected = (d1.rewardPerDay / 86400) * f1.allocShare * 3600;  // sole staker -> the pool's whole emission
    expect(gained).toBeGreaterThan(expected * 0.97);
    expect(gained).toBeLessThan(expected * 1.03 + 0.1);
    expect(f1.user.pendingUsd).toBeGreaterThan(0);

    await gotoFarms(page);
    await expect(row(page, f1.pid).getByTestId("farm-pending")).not.toHaveAttribute("data-value", "0");
    await expect(page.getByTestId("farms-my-pending")).not.toHaveAttribute("data-value", "0");
    expect(errors).toEqual([]);
  });

  test("harvest pays the pending reward to the wallet and resets it, keeping the stake", async ({ page, request }) => {
    const errors = trackErrors(page);
    await gotoFarms(page);
    const f0 = novaFarm(await farms(request, DEMO_ADDR));
    const nova0 = await balanceOfAddr("NOVA", DEMO_ADDR);
    await row(page, f0.pid).getByTestId("farm-harvest-btn").click();
    await expect(page.getByText("Rewards harvested").first()).toBeVisible({ timeout: 45_000 });
    const nova1 = await balanceOfAddr("NOVA", DEMO_ADDR);
    const got = H(nova1 - nova0);
    expect(got).toBeGreaterThanOrEqual(H(f0.user.pending));         // at least what was pending (a few more seconds accrued)
    expect(got).toBeLessThan(H(f0.user.pending) * 1.05 + 1);
    const f1 = novaFarm(await farms(request, DEMO_ADDR));
    expect(H(f1.user.pending)).toBeLessThan(1);                     // reset
    expect(f1.user.staked).toBe(f0.user.staked);                    // stake untouched
    expect(errors).toEqual([]);
  });

  test("unstake: partial then MAX returns the LP tokens and pays the rewards", async ({ page, request }) => {
    const errors = trackErrors(page);
    await skipChainTime(600);
    await gotoFarms(page);
    const f0 = novaFarm(await farms(request, DEMO_ADDR));
    const staked = H(f0.user.staked);
    const nova0 = await balanceOfAddr("NOVA", DEMO_ADDR);

    await row(page, f0.pid).getByTestId("farm-unstake-btn").click();
    await page.getByTestId("farm-amount").fill(String(staked / 4));
    await page.getByTestId("farm-confirm").click();
    await expect(page.getByText(/Unstaked/).first()).toBeVisible({ timeout: 45_000 });
    const f1 = novaFarm(await farms(request, DEMO_ADDR));
    expect(H(f1.user.staked)).toBeCloseTo(staked * 0.75, 6);
    expect(H(f1.user.wallet)).toBeCloseTo(staked * 0.25, 6);
    expect(H(await balanceOfAddr("NOVA", DEMO_ADDR) - nova0)).toBeGreaterThan(0);  // unstaking harvested rewards

    await row(page, f0.pid).getByTestId("farm-unstake-btn").click();
    await page.getByTestId("farm-max").click();
    await page.getByTestId("farm-confirm").click();
    await expect(page.getByTestId("farm-modal")).toHaveCount(0, { timeout: 45_000 });
    const f2 = novaFarm(await farms(request, DEMO_ADDR));
    expect(f2.user.staked).toBe("0");
    expect(H(f2.user.wallet)).toBeCloseTo(staked, 6);               // got every LP token back
    await expect(row(page, f0.pid).getByTestId("farm-unstake-btn")).toBeDisabled();
    expect(errors).toEqual([]);
  });

  test("staked LP still counts toward portfolio net worth (nothing disappears when you farm)", async ({ page, request }) => {
    const errors = trackErrors(page);
    // fresh LP: add a little more NOVA/tUSDC liquidity so the wallet holds LP tokens again
    await page.goto("/liquidity?a=NOVA&b=tUSDC");
    await ensureConnected(page);
    await page.getByTestId("liq-a-input").fill("2000");
    await page.getByTestId("liq-action").click();
    await expect(page.getByText("Liquidity added").first()).toBeVisible({ timeout: 45_000 });

    const readTotal = async () => {
      await page.goto("/portfolio");
      await expect(page.getByTestId("portfolio")).toHaveAttribute("data-ready", "true", { timeout: 20_000 });
      return { total: Number(await page.getByTestId("pf-total").getAttribute("data-value")), farm: Number(await page.getByTestId("pf-farm").getAttribute("data-value")) };
    };
    await expect.poll(async () => (await readTotal()).total, { timeout: 30_000 }).toBeGreaterThan(0);
    await page.waitForTimeout(6000);                               // let the indexer settle the new LP position
    const before = await readTotal();
    expect(before.farm).toBe(0);

    const f = novaFarm(await farms(request, DEMO_ADDR));
    await gotoFarms(page);
    await row(page, f.pid).getByTestId("farm-stake-btn").click();
    await page.getByTestId("farm-max").click();
    await page.getByTestId("farm-confirm").click();
    await expect(page.getByTestId("farm-modal")).toHaveCount(0, { timeout: 45_000 });
    await page.waitForTimeout(6000);

    await expect.poll(async () => (await readTotal()).farm, { timeout: 30_000 }).toBeGreaterThan(0);
    const during = await readTotal();
    expect(Math.abs(during.total - before.total) / before.total).toBeLessThan(0.01);   // net worth conserved
    await expect(page.getByTestId("pf-farm-row")).toHaveCount(1);

    // leave the wallet clean for the next test
    await gotoFarms(page);
    await row(page, f.pid).getByTestId("farm-unstake-btn").click();
    await page.getByTestId("farm-max").click();
    await page.getByTestId("farm-confirm").click();
    await expect(page.getByTestId("farm-modal")).toHaveCount(0, { timeout: 45_000 });
    expect(errors).toEqual([]);
  });

  test("single-asset NOVA staking earns NOVA without touching the staked principal", async ({ page, request }) => {
    const errors = trackErrors(page);
    await gotoFarms(page);
    const s0 = single(await farms(request, DEMO_ADDR));
    const nova0 = await balanceOfAddr("NOVA", DEMO_ADDR);
    const stakeAmt = 1000;
    await resetAllowanceFor(s0.lpToken, hh.farm);
    await row(page, s0.pid).getByTestId("farm-stake-btn").click();
    await page.getByTestId("farm-amount").fill(String(stakeAmt));
    await expect(page.getByTestId("farm-confirm")).toContainText("Approve NOVA");
    await page.getByTestId("farm-confirm").click();
    await expect(page.getByTestId("farm-confirm")).toHaveText("Stake", { timeout: 45_000 });
    await page.getByTestId("farm-confirm").click();
    await expect(page.getByTestId("farm-modal")).toHaveCount(0, { timeout: 45_000 });
    expect(H(nova0 - (await balanceOfAddr("NOVA", DEMO_ADDR)))).toBeCloseTo(stakeAmt, 6);

    await skipChainTime(86_400);                                  // one day
    const s1 = single(await farms(request, DEMO_ADDR));
    const expectedDay = (await farms(request)).rewardPerDay * s1.allocShare;
    expect(H(s1.user.pending)).toBeGreaterThan(expectedDay * 0.97);
    expect(H(s1.user.pending)).toBeLessThan(expectedDay * 1.03 + 0.1);

    await row(page, s0.pid).getByTestId("farm-unstake-btn").click();
    await page.getByTestId("farm-max").click();
    await page.getByTestId("farm-confirm").click();
    await expect(page.getByTestId("farm-modal")).toHaveCount(0, { timeout: 45_000 });
    const back = H(await balanceOfAddr("NOVA", DEMO_ADDR) - nova0);
    expect(back).toBeGreaterThan(expectedDay * 0.97 - 1);         // principal returned + a day of rewards
    expect((single(await farms(request, DEMO_ADDR))).user.staked).toBe("0");
    expect(errors).toEqual([]);
  });

  test("mobile layout has no horizontal overflow", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await gotoFarms(page);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await expect(page.getByTestId("farm-row").first()).toBeVisible();
  });
});
