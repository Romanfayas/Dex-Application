import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createPublicClient, createWalletClient, erc20Abi, http, parseEther } from "viem";
import { API, DEMO_ADDR, balanceOfAddr, ensureConnected, hh, skipChainTime, trackErrors } from "./helpers";

test.describe.configure({ mode: "serial" });

const rpc = process.env.RPC_URL ?? "http://127.0.0.1:8545";
const pub = createPublicClient({ transport: http(rpc) });
const SYMBOL = `R${Date.now().toString(36).toUpperCase().slice(-6)}`;   // unique per run so reruns on a dirty chain still work
const state: { token?: `0x${string}`; pair?: `0x${string}`; lockId?: string } = {};

const launches = async (request: APIRequestContext, creator?: string) =>
  (await (await request.get(`${API}/v1/launches${creator ? `?creator=${creator}` : ""}`)).json());
const mine = async (request: APIRequestContext) => (await launches(request, DEMO_ADDR)).launches as any[];
const H = (v: bigint | string, dec = 18) => Number(BigInt(v)) / 10 ** dec;
const tokenBal = async (token: string, owner: string) => pub.readContract({ address: token as `0x${string}`, abi: erc20Abi, functionName: "balanceOf", args: [owner as `0x${string}`] });
const gotoLaunch = async (page: Page) => { await page.goto("/launch"); await ensureConnected(page); await expect(page.getByTestId("launch-card")).toBeVisible(); };
const fillForm = async (page: Page, o: { name: string; symbol: string; supply?: string; liq?: number; eth?: string; lock?: number }) => {
  await page.getByTestId("launch-name").fill(o.name);
  await page.getByTestId("launch-symbol").fill(o.symbol);
  await page.getByTestId("launch-supply").fill(o.supply ?? "1000000");
  await page.getByTestId(`launch-liq-${o.liq ?? 80}`).click();
  await page.getByTestId("launch-eth").fill(o.eth ?? "2");
  await page.getByTestId(`launch-lock-${o.lock ?? 30}`).click();
};

test.describe("F6 token launchpad", () => {
  test("form validates input and previews the starting price, value and pool split", async ({ page }) => {
    const errors = trackErrors(page);
    await gotoLaunch(page);
    await expect(page.getByTestId("launch-action")).toHaveText("Enter a token name");
    await page.getByTestId("launch-name").fill("Rocket Coin");
    await expect(page.getByTestId("launch-action")).toHaveText("Enter a symbol");
    await page.getByTestId("launch-symbol").fill("rkt!");
    await expect(page.getByTestId("launch-symbol")).toHaveValue("RKT");           // sanitised + upper-cased
    await page.getByTestId("launch-supply").fill("10");
    await expect(page.getByTestId("launch-action")).toHaveText("Supply must be at least 1,000");
    await page.getByTestId("launch-supply").fill("1000000");
    await page.getByTestId("launch-eth").fill("0.0001");
    await expect(page.getByTestId("launch-action")).toHaveText("Add at least 0.001 ETH of liquidity");
    await page.getByTestId("launch-eth").fill("999999");
    await expect(page.getByTestId("launch-action")).toHaveText("Insufficient ETH balance");

    await page.getByTestId("launch-eth").fill("2");
    await page.getByTestId("launch-liq-80").click();
    await expect(page.getByTestId("launch-action")).toHaveText("Launch RKT");
    const pv = (id: string) => page.getByTestId(id).getAttribute("data-value").then(Number);
    expect(await pv("pv-pool-tokens")).toBe(800_000e18);
    expect(await pv("pv-creator-tokens")).toBe(200_000e18);
    expect(await pv("pv-price")).toBeCloseTo(2 / 800_000, 12);                       // ETH per token
    const ethUsd = (await (await page.request.get(`${API}/v1/tokens`)).json()).tokens.find((t: any) => t.symbol === "WETH").priceUsd;
    expect(await pv("pv-fdv")).toBeCloseTo((2 / 800_000) * ethUsd * 1_000_000, 0);
    expect(await pv("pv-liquidity")).toBeCloseTo(2 * 2 * ethUsd, 0);
    await page.getByTestId("launch-liq-50").click();
    expect(await pv("pv-price")).toBeCloseTo(2 / 500_000, 12);                       // less supply in the pool -> higher price
    expect(errors).toEqual([]);
  });

  test("launch a token from the UI: token, pool and LP lock are created on-chain", async ({ page, request }) => {
    const errors = trackErrors(page);
    await gotoLaunch(page);
    const existing = (await mine(request)).length;
    await fillForm(page, { name: "Rocket Coin", symbol: SYMBOL, supply: "1000000", liq: 80, eth: "2", lock: 30 });
    await page.getByTestId("launch-action").click();
    await expect(page.getByTestId("launch-result")).toBeVisible({ timeout: 45_000 });
    state.token = (await page.getByTestId("launch-result").getAttribute("data-token")) as `0x${string}`;
    state.pair = (await page.getByTestId("launch-result").getAttribute("data-pair")) as `0x${string}`;
    expect(state.token).toMatch(/^0x[0-9a-fA-F]{40}$/);

    // on-chain truth
    expect(await tokenBal(state.token, DEMO_ADDR)).toBe(parseEther("200000"));               // creator keeps the 20% not in the pool
    expect(await tokenBal(state.token, state.pair)).toBe(parseEther("800000"));
    expect(await tokenBal(hh.weth, state.pair)).toBe(parseEther("2"));
    expect(await tokenBal(state.pair, DEMO_ADDR)).toBe(0n);                         // creator holds NO LP tokens...
    expect(await tokenBal(state.pair, hh.launchpad)).toBeGreaterThan(0n);           // ...they sit in the lock
    expect(await tokenBal(state.token, hh.launchpad)).toBe(0n);

    // the API reflects it and the UI lists it as locked
    await expect.poll(async () => (await mine(request)).length, { timeout: 20_000 }).toBe(existing + 1);
    const l = (await mine(request))[0];
    state.lockId = l.lockId;
    expect(l.symbol).toBe(SYMBOL);
    expect(l.token.toLowerCase()).toBe(state.token.toLowerCase());
    expect(l.lock.locked).toBe(true);
    expect(l.lock.secondsLeft).toBeGreaterThan(29 * 86400);
    const row = page.locator(`[data-testid="launch-row"][data-lock-id="${l.lockId}"]`).first();
    await expect(row).toBeVisible({ timeout: 20_000 });
    await expect(row.getByTestId("launch-lock-status")).toContainText("🔒");
    await expect(row.getByTestId("launch-unlock")).toBeDisabled();
    expect(errors).toEqual([]);
  });

  test("the indexer discovers the new token and prices it from its pool", async ({ request }) => {
    await expect.poll(async () => (await (await request.get(`${API}/v1/tokens/${state.token}`)).status()), { timeout: 30_000 }).toBe(200);
    await expect.poll(async () => (await (await request.get(`${API}/v1/tokens/${state.token}`)).json()).token.priceUsd, { timeout: 30_000 }).toBeGreaterThan(0);
    const { token } = await (await request.get(`${API}/v1/tokens/${state.token}`)).json();
    const ethUsd = (await (await request.get(`${API}/v1/tokens`)).json()).tokens.find((t: any) => t.symbol === "WETH").priceUsd;
    expect(token.symbol).toBe(SYMBOL);
    expect(token.decimals).toBe(18);
    expect(token.isTest).toBe(false);                                                // launched tokens are not faucet tokens
    expect(token.priceUsd).toBeCloseTo((2 / 800_000) * ethUsd, 6);
    expect(token.risk.flags.map((f: any) => f.code)).toEqual(expect.arrayContaining(["new_token", "low_liquidity"]));
    expect((await request.post(`${API}/v1/faucet`, { data: { address: DEMO_ADDR, token: state.token } })).status()).toBe(400);   // not mintable
  });

  test("the new token is tradable in the swap UI, with a risk warning", async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto("/swap");
    await ensureConnected(page);
    await page.getByTestId("token-out-btn").click();
    await page.getByTestId("token-search").fill(SYMBOL);
    await page.getByTestId(`token-option-${SYMBOL}`).click();                        // dynamic token appears in the selector
    await page.getByTestId("swap-amount-in").fill("0.1");
    await expect(page.getByTestId("swap-amount-out")).toHaveText(/[1-9]/, { timeout: 20_000 });
    const warn = page.getByTestId("risk-warning");
    await expect(warn).toBeVisible();
    await expect(warn).toContainText(SYMBOL);
    await expect(warn).toContainText(/Low liquidity|New token/);
    const before = await tokenBal(state.token!, DEMO_ADDR);
    await expect(page.getByTestId("swap-action")).toHaveText("Swap");
    await page.getByTestId("swap-action").click();
    await page.getByTestId("swap-confirm").click();
    await expect(page.getByTestId("swap-success")).toBeVisible({ timeout: 45_000 });
    expect((await tokenBal(state.token!, DEMO_ADDR)) - before).toBeGreaterThan(0n);
    expect(errors).toEqual([]);
  });

  test("liquidity is locked: extend it, then unlock only after it expires", async ({ page, request }) => {
    const errors = trackErrors(page);
    await gotoLaunch(page);
    const row = () => page.locator(`[data-testid="launch-row"][data-lock-id="${state.lockId}"]`).first();
    await expect(row()).toBeVisible({ timeout: 20_000 });
    const t0 = (await mine(request))[0].lock.unlockTime;

    await row().getByTestId("launch-extend").click();
    await expect(page.getByText("Lock extended").first()).toBeVisible({ timeout: 45_000 });
    const t1 = (await mine(request))[0].lock.unlockTime;
    expect(t1 - t0).toBeGreaterThan(29 * 86400);                                      // +30 days on top of what was left

    // direct on-chain attempt to unlock early must fail (the UI button is disabled, the contract is the real guard)
    const wallet = createWalletClient({ account: DEMO_ADDR as `0x${string}`, transport: http(rpc) });
    const abi = [{ type: "function", name: "unlock", stateMutability: "nonpayable", inputs: [{ type: "uint256" }], outputs: [] }] as const;
    await expect(wallet.writeContract({ chain: null, address: hh.launchpad, abi, functionName: "unlock", args: [BigInt(state.lockId!)] })).rejects.toThrow(/LOCKED/);

    await skipChainTime(61 * 86400);                                                  // past 30 + 30 days
    await page.reload();
    await ensureConnected(page);
    await expect(row().getByTestId("launch-lock-status")).toHaveText("Unlockable", { timeout: 20_000 });
    await expect(row().getByTestId("launch-unlock")).toBeEnabled();
    await row().getByTestId("launch-unlock").click();
    await expect(page.getByText("Liquidity unlocked").first()).toBeVisible({ timeout: 45_000 });

    expect(await tokenBal(state.pair!, DEMO_ADDR)).toBeGreaterThan(0n);               // LP tokens are now with the creator
    expect(await tokenBal(state.pair!, hh.launchpad)).toBe(0n);
    await expect(row().getByTestId("launch-lock-status")).toHaveText("LP withdrawn", { timeout: 20_000 });
    await expect(row().getByTestId("launch-unlock")).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("import a token by pasting its address (no pool, unknown to the backend)", async ({ page }) => {
    const errors = trackErrors(page);
    const art = JSON.parse(readFileSync(resolve(__dirname, "../../contracts/artifacts/contracts/TestToken.sol/TestToken.json"), "utf8"));
    const deployer = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266" as const;             // hardhat #0 (unlocked)
    const w = createWalletClient({ account: deployer, transport: http(rpc) });
    const hash = await w.deployContract({ chain: null, abi: art.abi, bytecode: art.bytecode, args: ["Orphan Token", "ORPH", 18, deployer] });
    const rc = await pub.waitForTransactionReceipt({ hash });
    const orphan = rc.contractAddress!;

    await page.goto("/swap");
    await ensureConnected(page);
    await page.getByTestId("token-out-btn").click();
    await page.getByTestId("token-search").fill("0x0000000000000000000000000000000000000001");
    await expect(page.getByText("That address is not an ERC-20 token on this network")).toBeVisible({ timeout: 15_000 });
    await page.getByTestId("token-search").fill(orphan);
    await expect(page.getByTestId("import-token")).toContainText("ORPH", { timeout: 15_000 });
    await expect(page.getByTestId("import-token")).toContainText("Anyone can create a token");
    await page.getByTestId("import-token-btn").click();
    await expect(page.getByTestId("token-out-btn")).toContainText("ORPH");
    // remembered after reload
    await page.reload();
    await ensureConnected(page);
    await page.getByTestId("token-out-btn").click();
    await expect(page.getByTestId("token-option-ORPH")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("API rejects a bad creator filter; mobile has no horizontal overflow", async ({ page, request }) => {
    expect((await request.get(`${API}/v1/launches?creator=nope`)).status()).toBe(400);
    const d = await launches(request);
    expect(d.launches.length).toBeGreaterThanOrEqual(1);
    await page.setViewportSize({ width: 390, height: 800 });
    await gotoLaunch(page);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
});
