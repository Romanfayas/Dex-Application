import { expect, test } from "@playwright/test";
import { API, trackErrors } from "./helpers";

test.describe("landing page", () => {
  test("renders the pitch, live numbers that match the API, live markets and every feature link", async ({ page, request }) => {
    const errors = trackErrors(page);
    await page.goto("/");
    await expect(page.getByTestId("landing")).toBeVisible();
    await expect(page.getByTestId("landing-headline")).toContainText("On-chain Trading");

    // the headline numbers are the real ones from the API, not decoration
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
    expect(topPool.tvlUsd).toBeGreaterThan(0);
    await expect(rows.first()).toHaveAttribute("href", /^\/pools\/0x[0-9a-f]{40}$/);

    // the feature cards, none of them dead links
    const feats = page.getByTestId("landing-feature");
    expect(await feats.count()).toBeGreaterThanOrEqual(4);
    for (const href of await feats.evaluateAll((els) => els.map((e) => e.getAttribute("href")!))) {
      expect(href, "feature link").toMatch(/^\/(swap|liquidity|farms|launch|portfolio|faucet)$/);
    }
    await expect(page.getByTestId("landing-step")).toHaveCount(3);
    expect(errors).toEqual([]);
  });

  test("Launch app opens the swap; the menu has Swap but no API link; /developers is gone", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "API" })).toHaveCount(0);
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Trade" })).toBeVisible();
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
    expect(await page.getByTestId("landing-feature").count()).toBeGreaterThanOrEqual(4);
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

  test("token dial: pick ANY two tokens (either direction), flip them, and the swap page opens with exactly that pair", async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto("/");
    const pair = page.getByTestId("orbit-pair");
    await pair.scrollIntoViewIfNeeded();
    const pick = async (from: string, to: string) => {
      await page.getByTestId("orbit-from").click();                        // next dial click sets the token you pay with
      await page.getByTestId(`orbit-node-${from}`).click();
      await page.getByTestId(`orbit-node-${to}`).click();                  // ...and the one after sets the token you receive
      await expect(page.getByTestId("orbit-from")).toHaveAttribute("data-symbol", from);
      await expect(page.getByTestId("orbit-to")).toHaveAttribute("data-symbol", to);
    };

    // stable <-> stable in both directions, a pair that has no direct pool, the native coin, and the reward token
    for (const [from, to] of [["tUSDC", "tUSDT"], ["tUSDT", "tUSDC"], ["tWBTC", "tLINK"], ["tLINK", "tWBTC"], ["NOVA", "tDAI"], ["ETH", "NOVA"]]) {
      await pick(from, to);
      await expect(page.getByTestId("orbit-launch-swap")).toHaveAttribute("href", `/swap?in=${from}&out=${to}`);
    }

    // nothing changes by itself: the pair stays what the visitor chose
    await page.waitForTimeout(3500);
    await expect(page.getByTestId("orbit-from")).toHaveAttribute("data-symbol", "ETH");
    await expect(page.getByTestId("orbit-to")).toHaveAttribute("data-symbol", "NOVA");

    // choosing the receive token as the pay token swaps them instead of leaving the same token on both sides
    await page.getByTestId("orbit-from").click();
    await page.getByTestId("orbit-node-NOVA").click();
    await expect(page.getByTestId("orbit-from")).toHaveAttribute("data-symbol", "NOVA");
    await expect(page.getByTestId("orbit-to")).toHaveAttribute("data-symbol", "ETH");

    // the flip button reverses the direction
    await page.getByTestId("orbit-flip").click();
    await expect(page.getByTestId("orbit-from")).toHaveAttribute("data-symbol", "ETH");
    await expect(page.getByTestId("orbit-to")).toHaveAttribute("data-symbol", "NOVA");

    // launch: the swap page opens on exactly USDC -> USDT, not on a default pair
    await pick("tUSDC", "tUSDT");
    await page.getByTestId("orbit-launch-swap").click();
    await expect(page).toHaveURL(/\/swap\?in=tUSDC&out=tUSDT/);
    await expect(page.getByTestId("token-in-btn")).toContainText("tUSDC");
    await expect(page.getByTestId("token-out-btn")).toContainText("tUSDT");
    expect(errors).toEqual([]);
  });

  test("token dial hand-off works for every ordered pair of the main tokens", async ({ page }) => {
    const syms = ["ETH", "tUSDC", "tUSDT", "tDAI", "tWBTC", "tLINK", "NOVA"];
    for (const a of syms) for (const b of syms) {
      if (a === b) continue;
      await page.goto(`/swap?in=${a}&out=${b}`);
      await expect(page.getByTestId("token-in-btn")).toContainText(a, { timeout: 15_000 });
      await expect(page.getByTestId("token-out-btn")).toContainText(b);
    }
  });
});
