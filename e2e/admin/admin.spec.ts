import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { createPublicClient, createWalletClient, erc20Abi, http, parseEther, parseUnits } from "viem";
import { API, DEMO_ADDR, connectAdminWallet, hh, sym, trackErrors } from "../tests/helpers";

test.describe.configure({ mode: "serial" });

const WEB = process.env.WEB_URL ?? "http://localhost:3110";            // the customer app
const rpc = process.env.RPC_URL ?? "http://127.0.0.1:8545";
const pub = createPublicClient({ transport: http(rpc) });
// Hardhat's public, well-known test key #1 (never holds value): the trader that places orders in these tests.
const TRADER = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8" as const;
const trader = createWalletClient({ account: TRADER, transport: http(rpc) });
// The local demo admin (shipped as a salted hash in the API's local defaults) and a stranger.
const ADMIN_EMAIL = "admin@demo.com";
const ADMIN_PASSWORD = "Admin@123";
const OTHER_EMAIL = `stranger-${Date.now().toString(36)}@gmail.com`;   // unique per run: failed attempts for an e-mail are throttled, and only a success resets them

const pwLogin = (request: APIRequestContext, email: string, password: string) => request.post(`${API}/v1/admin/login/password`, { data: { email, password } });
async function uiLogin(page: Page, email: string, password: string) {
  await page.getByTestId("admin-email").fill(email);
  await page.getByTestId("admin-password").fill(password);
  await page.getByTestId("admin-login-btn").click();
}
const auth = (token: string) => ({ headers: { authorization: `Bearer ${token}` } });
let TOKEN = "";
const adminGet = async (request: APIRequestContext, path: string) => (await request.get(`${API}${path}`, auth(TOKEN))).json();

const PATH: Record<string, string> = { overview: "/", farms: "/farms", activity: "/orders", orders: "/orders", tokens: "/tokens", audit: "/audit" };
const NAV: Record<string, string> = { activity: "orders" };
async function openAdmin(page: Page, tab = "overview") {
  await page.goto(PATH[tab]);
  if (!(await page.getByTestId("admin-who").waitFor({ timeout: 3000 }).then(() => true).catch(() => false))) await uiLogin(page, ADMIN_EMAIL, ADMIN_PASSWORD);
  await expect(page.getByTestId("admin-who")).toBeVisible({ timeout: 15_000 });
}
const nav = (page: Page, tab: string) => page.getByTestId(`admin-nav-${NAV[tab] ?? tab}`).click();

test.describe("Admin console (separate app)", () => {
  test("All chains: per-chain cards and environment totals come from one API; the chain selector lists only this environment's chains", async ({ page, request }) => {
    const errors = trackErrors(page);
    await openAdmin(page);
    const { token } = await (await pwLogin(request, ADMIN_EMAIL, ADMIN_PASSWORD)).json();
    const api = await (await request.get(`${API}/v1/admin/chains?chain=local`, auth(token))).json();   // the same data the page shows, straight from the API
    expect(api.env).toBe("local");
    expect(api.chains.map((c: any) => c.id)).toEqual(["local"]);
    expect(api.totals.tvlUsd).toBeGreaterThan(0);
    expect(api.totals.volumeTotalUsd).toBeGreaterThan(0);                              // all-time volume really is summed (not an unquoted-alias 0)
    expect((await request.get(`${API}/v1/admin/chains`)).status()).toBe(401);          // admin-only
    await page.goto("/chains");
    await expect(page.getByTestId("admin-allchains")).toHaveAttribute("data-env", "local");
    await expect(page.getByTestId("chain-card-local")).toContainText("Hardhat Local");
    await page.getByTestId("admin-chain-select").click();
    await expect(page.getByRole("listbox").getByRole("option")).toHaveCount(1);
    await page.keyboard.press("Escape");
    expect(errors).toEqual([]);
  });

  test("API sign-in: the right e-mail + password gets a session; everything else is refused", async ({ request }) => {
    expect((await request.get(`${API}/v1/admin/overview`)).status()).toBe(401);
    expect((await request.get(`${API}/v1/admin/overview`, auth("garbage.token"))).status()).toBe(401);

    const ok = await pwLogin(request, ADMIN_EMAIL, ADMIN_PASSWORD);
    expect(ok.status()).toBe(200);
    const body = await ok.json();
    expect(body.email).toBe(ADMIN_EMAIL);
    expect(JSON.stringify(body)).not.toContain(ADMIN_PASSWORD);
    TOKEN = body.token;
    const me = await (await request.get(`${API}/v1/admin/me`, auth(TOKEN))).json();
    expect(me.email).toBe(ADMIN_EMAIL);
    expect(me.wallets).toContain("0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266");        // owner wallet, informational only
    expect((await pwLogin(request, ` ${ADMIN_EMAIL.toUpperCase()} `.trim(), ADMIN_PASSWORD)).status()).toBe(200);   // e-mail case does not matter

    // wrong password, wrong case of the password, unknown e-mail: all the same 401 (no hint which part was wrong)
    const bad = await pwLogin(request, ADMIN_EMAIL, "Admin@124");
    expect(bad.status()).toBe(401);
    const badMsg = (await bad.json()).error;
    expect(badMsg.code).toBe("bad_credentials");
    expect((await pwLogin(request, ADMIN_EMAIL, ADMIN_PASSWORD.toLowerCase())).status()).toBe(401);
    const unknown = await pwLogin(request, OTHER_EMAIL, ADMIN_PASSWORD);
    expect(unknown.status()).toBe(401);
    expect((await unknown.json()).error.message).toBe(badMsg.message);
    // bad input shapes
    expect((await pwLogin(request, "not-an-email", "x")).status()).toBe(400);
    expect((await pwLogin(request, ADMIN_EMAIL, "")).status()).toBe(400);
    expect((await request.post(`${API}/v1/admin/login/password`, { data: {} })).status()).toBe(400);

    // brute force: 5 wrong passwords lock that e-mail, even for the right password (a throw-away e-mail, so the demo admin stays usable)
    const victim = `lock-${Date.now()}@demo.com`;
    for (let i = 0; i < 5; i++) expect((await pwLogin(request, victim, "wrong")).status()).toBe(401);
    const locked = await pwLogin(request, victim, ADMIN_PASSWORD);
    expect(locked.status()).toBe(429);
    expect((await locked.json()).error.code).toBe("locked");

    // a session token cannot be forged for another e-mail
    const [, sig] = TOKEN.split(".");
    const forged = Buffer.from(JSON.stringify({ a: OTHER_EMAIL, exp: Date.now() + 1e9 })).toString("base64url");
    expect((await request.get(`${API}/v1/admin/me`, auth(`${forged}.${sig}`))).status()).toBe(401);

    // Google sign-in only accepts a Google-signed token (here: not configured, or invalid)
    const g = await request.post(`${API}/v1/admin/login/google`, { data: { credential: "x".repeat(40) } });
    expect([401, 503]).toContain(g.status());
    expect((await request.post(`${API}/v1/admin/login/google`, { data: {} })).status()).toBe(400);

    // wallet-signature login and the old demo login do not exist
    expect((await request.get(`${API}/v1/admin/nonce?address=${TRADER}`)).status()).toBe(404);
    expect((await request.post(`${API}/v1/admin/login`, { data: { address: TRADER, message: "x", signature: "0x00" } })).status()).toBe(404);
    expect((await request.post(`${API}/v1/admin/login/demo`, { data: { email: ADMIN_EMAIL } })).status()).toBe(404);
  });

  test("every admin endpoint refuses a request without a session", async ({ request }) => {
    for (const p of ["/v1/admin/overview", "/v1/admin/orders", "/v1/admin/dca", "/v1/admin/flags", "/v1/admin/audit"]) {
      expect((await request.get(`${API}${p}`)).status(), p).toBe(401);
    }
    for (const [p, data] of [["/v1/admin/keeper", { paused: true }], ["/v1/admin/faucet", { enabled: false }], ["/v1/admin/flags", { token: hh.weth, status: "flagged" }], ["/v1/admin/audit", { action: "x_y_z", txHash: "0x" + "0".repeat(64) }]] as const) {
      expect((await request.post(`${API}${p}`, { data })).status(), p).toBe(401);
    }
    expect((await request.delete(`${API}/v1/admin/flags/${hh.weth}`, { data: {} })).status()).toBe(401);
    // and nothing changed as a side effect
    expect((await (await request.get(`${API}/v1/config`)).json()).faucet.enabled).toBe(true);
  });

  test("UI gate: e-mail + password form (no wallet button); wrong credentials show an error and reveal nothing", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("admin-signin")).toBeVisible();
    await expect(page.getByTestId("admin-password")).toHaveAttribute("type", "password");   // the password is masked
    await expect(page.getByTestId("rk-connect-button")).toHaveCount(0);               // no wallet button before sign-in
    await uiLogin(page, ADMIN_EMAIL, "wrong-password");
    await expect(page.getByTestId("admin-signin-error")).toContainText("Wrong e-mail or password");
    await uiLogin(page, OTHER_EMAIL, ADMIN_PASSWORD);
    await expect(page.getByTestId("admin-signin-error")).toContainText("Wrong e-mail or password");
    await expect(page.getByTestId("admin-nav")).toHaveCount(0);                       // no console UI at all for a non-admin
    await page.goto("/farms");
    await expect(page.getByTestId("admin-signin")).toBeVisible();                     // deep links are gated too
    await expect(page.getByTestId("admin-nav")).toHaveCount(0);
  });

  test("admin sign-in: admin@demo.com works, wallet is optional inside, session survives reload, sign-out ends it", async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto("/");
    await expect(page.getByTestId("admin-signin")).toBeVisible();
    await expect(page.getByTestId("admin-nav")).toHaveCount(0);                        // nothing is shown before sign-in
    // the sign-in screen never shows or pre-fills credentials
    const signin = (await page.getByTestId("admin-signin").innerText()).toLowerCase();
    expect(signin).not.toContain("admin@demo.com");
    expect(signin).not.toContain("admin@123");
    await expect(page.getByTestId("admin-demo-hint")).toHaveCount(0);
    await expect(page.getByTestId("admin-email")).toHaveValue("");
    await expect(page.getByTestId("admin-password")).toHaveValue("");
    await page.getByTestId("admin-email").fill(ADMIN_EMAIL);
    await page.getByTestId("admin-password").fill(ADMIN_PASSWORD);
    await page.getByTestId("admin-login-btn").click();
    await expect(page.getByTestId("admin-who")).toHaveText(ADMIN_EMAIL, { timeout: 15_000 });
    await expect(page.getByTestId("admin-overview")).toBeVisible();                    // the whole console works with no wallet
    await expect(page.getByTestId("admin-nav")).toBeVisible();
    await expect(page.getByTestId("admin-wallet-slot").getByTestId("rk-connect-button")).toBeVisible();   // wallet is connected inside, on demand
    await expect(page.getByTestId("admin-user-app-link")).toHaveAttribute("href", /3110/);   // the exchange is a different app
    expect(await page.evaluate(() => JSON.stringify({ ...sessionStorage, ...localStorage }))).not.toContain("Admin@123");   // the password is never stored
    await page.reload();
    await expect(page.getByTestId("admin-who")).toBeVisible({ timeout: 15_000 });      // session restored
    await page.getByTestId("admin-signout").click();
    await expect(page.getByTestId("admin-signin")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("overview: numbers match the public API and the chain; every contract is listed", async ({ page, request }) => {
    const errors = trackErrors(page);
    await openAdmin(page);
    const g = await (await request.get(`${API}/v1/stats/global`)).json();
    await expect(page.getByTestId("ov-pools")).toHaveAttribute("data-value", String(g.poolCount));
    const tvl = Number(await page.getByTestId("ov-tvl").getAttribute("data-value"));
    expect(Math.abs(tvl - g.tvlUsd) / g.tvlUsd).toBeLessThan(0.02);
    expect(Number(await page.getByTestId("ov-traders").getAttribute("data-value"))).toBe(g.traders);
    await expect(page.getByTestId("health-db")).toContainText("ok");
    await expect(page.getByTestId("health-rpc")).toContainText("block");
    await expect(page.getByTestId("health-indexer")).toContainText("live");
    await expect(page.getByTestId("keeper-status")).toHaveText("running");
    await expect(page.getByTestId("faucet-status")).toHaveText("on");
    const names = await page.getByTestId("contract-row").evaluateAll((els) => els.map((e) => e.getAttribute("data-name")));
    expect(names).toEqual(expect.arrayContaining(["router", "factory", "limitOrderBook", "dcaVault", "farm", "launchpad"]));
    await expect(page.getByTestId("farm-runway")).toContainText("days of runway");
    expect(Number(await page.getByTestId("keeper-balance").textContent().then((t) => t!.replace(/[^0-9.]/g, "")))).toBeGreaterThan(0);
    expect(errors).toEqual([]);
  });

  test("pausing the keeper stops order fills; resuming fills them (and the user is never at risk)", async ({ page, request }) => {
    const errors = trackErrors(page);
    // an order that is fillable right now: sell 10 tUSDC for at least 1 unit of tDAI
    const usdc = sym("tUSDC").address as `0x${string}`, dai = sym("tDAI").address as `0x${string}`;
    const bookAbi = [{ type: "function", name: "createOrder", stateMutability: "nonpayable", inputs: [{ type: "address" }, { type: "address" }, { type: "uint256" }, { type: "uint256" }, { type: "uint64" }, { type: "bool" }], outputs: [{ type: "uint256" }] }] as const;
    await openAdmin(page);
    const before = Number(await page.getByTestId("keeper-filled").getAttribute("data-value"));
    await page.getByTestId("keeper-toggle").click();
    await expect(page.getByTestId("keeper-status")).toHaveText("paused");
    expect((await adminGet(request, "/v1/admin/overview")).keeper.paused).toBe(true);

    await (async () => { const h = await trader.writeContract({ chain: null, address: usdc, abi: erc20Abi, functionName: "approve", args: [hh.limitOrderBook, 2n ** 255n] }); await pub.waitForTransactionReceipt({ hash: h }); })();
    const expiry = BigInt(Number((await pub.getBlock()).timestamp) + 86_400);
    const h = await trader.writeContract({ chain: null, address: hh.limitOrderBook, abi: bookAbi, functionName: "createOrder", args: [usdc, dai, parseUnits("10", 6), 1n, expiry, false] });
    await pub.waitForTransactionReceipt({ hash: h });

    await nav(page, "activity");
    const row = page.locator(`[data-testid="adm-order-row"][data-maker="${TRADER}"][data-status="open"]`).first();
    await expect(row).toBeVisible({ timeout: 20_000 });                                // admin sees every user's orders
    const id = (await row.getAttribute("data-id"))!;
    await page.waitForTimeout(9000);                                                    // several keeper ticks
    expect((await adminGet(request, "/v1/admin/orders?status=open")).orders.some((o: any) => o.id === id)).toBe(true);   // still unfilled

    await nav(page, "overview");
    await page.getByTestId("keeper-toggle").click();
    await expect(page.getByTestId("keeper-status")).toHaveText("running");
    await expect.poll(async () => (await adminGet(request, "/v1/admin/orders?status=filled")).orders.some((o: any) => o.id === id), { timeout: 30_000 }).toBe(true);
    await expect.poll(async () => Number(await page.getByTestId("keeper-filled").getAttribute("data-value")), { timeout: 15_000 }).toBeGreaterThan(before);
    expect(errors).toEqual([]);
  });

  test("orders & plans tab: filters work and every maker is visible", async ({ page, request }) => {
    await openAdmin(page, "activity");
    await expect(page.getByTestId("adm-order-row").first()).toBeVisible();
    await page.getByTestId("adm-orders-filter").click();
    await page.getByRole("option", { name: "Filled" }).click();
    await expect.poll(async () => page.getByTestId("adm-order-row").evaluateAll((els) => els.every((e) => e.getAttribute("data-status") === "filled") && els.length > 0)).toBe(true);
    await page.getByTestId("adm-orders-filter").click();
    await page.getByRole("option", { name: "Expired" }).click();
    await expect(page.getByTestId("adm-orders-empty").or(page.locator('[data-testid="adm-order-row"][data-status="expired"]').first())).toBeVisible();
    const all = (await adminGet(request, "/v1/admin/dca")).plans as any[];
    await expect(page.getByTestId("adm-plan-row")).toHaveCount(Math.min(all.length, 50));
    expect((await request.get(`${API}/v1/admin/orders?status=bogus`, auth(TOKEN))).status()).toBe(400);
  });

  test("faucet switch: turning it off blocks claims for everyone, on restores them", async ({ page, request }) => {
    await openAdmin(page);
    await page.getByTestId("faucet-toggle").click();
    await expect(page.getByTestId("faucet-status")).toHaveText("off");
    const blocked = await request.post(`${API}/v1/faucet`, { data: { address: DEMO_ADDR, token: "tUSDC" } });
    expect(blocked.status()).toBe(503);
    expect((await (await request.get(`${API}/v1/config`)).json()).faucet.enabled).toBe(false);
    await page.getByTestId("faucet-toggle").click();
    await expect(page.getByTestId("faucet-status")).toHaveText("on");
    expect((await request.post(`${API}/v1/faucet`, { data: { address: DEMO_ADDR, token: "tUSDC" } })).status()).not.toBe(503);   // 200, or 429 if on cooldown
    expect((await (await request.get(`${API}/v1/config`)).json()).faucet.enabled).toBe(true);
  });

  test("token moderation: flag shows a high-risk warning in the swap UI, hide delists it, removing restores it", async ({ page, request }) => {
    const errors = trackErrors(page);
    // a user launches a look-alike token on the launchpad
    const SYM = `FAKE${Date.now().toString(36).toUpperCase().slice(-4)}`;
    const padAbi = [{ type: "function", name: "launch", stateMutability: "payable", inputs: [{ type: "string" }, { type: "string" }, { type: "uint256" }, { type: "uint16" }, { type: "uint32" }], outputs: [{ type: "address" }, { type: "address" }, { type: "uint256" }] }] as const;
    const hash = await trader.writeContract({ chain: null, address: hh.launchpad, abi: padAbi, functionName: "launch", args: ["Totally Real USD", SYM, parseEther("1000000"), 8000, 86_400], value: parseEther("1") });
    await pub.waitForTransactionReceipt({ hash });
    await expect.poll(async () => ((await (await request.get(`${API}/v1/tokens`)).json()).tokens as any[]).some((t) => t.symbol === SYM), { timeout: 30_000 }).toBe(true);
    const tok = ((await (await request.get(`${API}/v1/tokens`)).json()).tokens as any[]).find((t) => t.symbol === SYM);

    // protected tokens cannot be flagged
    for (const p of [hh.weth, sym("tUSDC").address]) {
      const r = await request.post(`${API}/v1/admin/flags`, { ...auth(TOKEN), data: { token: p, status: "hidden" } });
      expect(r.status()).toBe(400);
      expect((await r.json()).error.code).toBe("protected_token");
    }
    expect((await request.post(`${API}/v1/admin/flags`, { ...auth(TOKEN), data: { token: "0x00000000000000000000000000000000000000aa", status: "hidden" } })).status()).toBe(404);

    await openAdmin(page, "tokens");
    await page.getByTestId("adm-flag-token").click();
    await page.locator(`[role="option"][data-value="${tok.address}"]`).click();
    await page.getByTestId("adm-flag-status").click();
    await page.locator('[role="option"][data-value="flagged"]').click();
    await page.getByTestId("adm-flag-reason").fill("Impersonates a stablecoin");
    await page.getByTestId("adm-flag-btn").click();
    await expect(page.locator(`[data-testid="adm-flag-row"][data-symbol="${SYM}"][data-status="flagged"]`)).toBeVisible({ timeout: 15_000 });

    const t1 = (await (await request.get(`${API}/v1/tokens/${tok.address}`)).json()).token;
    expect(t1.risk.level).toBe("high");
    expect(t1.risk.flags.map((f: any) => f.code)).toContain("admin_flag");
    expect(t1.flag.reason).toBe("Impersonates a stablecoin");

    // regular users see the warning where they trade
    await page.goto(`${WEB}/swap`);                                                          // the customer app, a different origin
    await page.getByTestId("token-out-btn").click();
    await page.getByTestId("token-search").fill(SYM);
    await page.getByTestId(`token-option-${SYM}`).click();
    await page.getByTestId("swap-amount-in").fill("0.01");
    await expect(page.getByTestId("risk-warning")).toContainText("Flagged by moderators", { timeout: 20_000 });
    await expect(page.getByTestId("risk-warning")).toHaveAttribute("data-level", "high");

    // hide: delisted from lists and discovery, still reachable by address
    expect((await request.post(`${API}/v1/admin/flags`, { ...auth(TOKEN), data: { token: tok.address, status: "hidden", reason: "scam" } })).status()).toBe(200);
    const listed = async () => ((await (await request.get(`${API}/v1/tokens`)).json()).tokens as any[]).some((t) => t.address === tok.address);
    const discovered = async () => ((await (await request.get(`${API}/v1/discover?tab=new&limit=50`)).json()).tokens as any[]).some((t) => t.address === tok.address);
    expect(await listed()).toBe(false);
    expect(await discovered()).toBe(false);
    expect((await request.get(`${API}/v1/tokens/${tok.address}`)).status()).toBe(200);

    // unflag from the UI
    await openAdmin(page, "tokens");
    await page.locator(`[data-testid="adm-flag-row"][data-symbol="${SYM}"]`).getByTestId("adm-unflag").click();
    await expect(page.locator(`[data-testid="adm-flag-row"][data-symbol="${SYM}"]`)).toHaveCount(0, { timeout: 15_000 });
    expect(await listed()).toBe(true);
    expect((await (await request.get(`${API}/v1/tokens/${tok.address}`)).json()).token.risk.flags.map((f: any) => f.code)).not.toContain("admin_flag");
    expect((await request.delete(`${API}/v1/admin/flags/${tok.address}`, { ...auth(TOKEN), data: {} })).status()).toBe(404);   // already removed
    expect(errors).toEqual([]);
  });

  test("farm admin: change emission, reweight, add a farm and fund it: all verified on-chain", async ({ page, request }) => {
    const errors = trackErrors(page);
    await openAdmin(page, "farms");
    // signed in with Google but no wallet yet: the page asks for the owner wallet and the actions are disabled
    await expect(page.getByTestId("adm-connect-wallet")).toBeVisible();
    await expect(page.getByTestId("adm-emission-save")).toBeDisabled();
    // a wallet that does not own the farm is told so, and still cannot act
    await connectAdminWallet(page, "Demo Other Wallet");
    await expect(page.getByTestId("adm-owner-warning")).toBeVisible();
    await expect(page.getByTestId("adm-add-btn")).toBeDisabled();
    await page.getByTestId("rk-account-button").click();
    await page.getByRole("button", { name: "Disconnect" }).click();
    await connectAdminWallet(page);                                                      // the owner wallet
    await expect(page.getByTestId("adm-owner-warning")).toHaveCount(0);                  // the deployer owns the farm
    const farms0 = await (await request.get(`${API}/v1/farms`)).json();

    // emission 2,000 -> 3,000 NOVA per day
    await page.getByTestId("adm-emission-input").fill("3000");
    await page.getByTestId("adm-emission-save").click();
    await expect(page.getByText("Emission updated").first()).toBeVisible({ timeout: 45_000 });
    await expect.poll(async () => (await (await request.get(`${API}/v1/farms`)).json()).rewardPerDay, { timeout: 15_000 }).toBeCloseTo(3000, 0);
    await expect(page.getByTestId("adm-emission-current")).toHaveAttribute("data-value", /^3000/, { timeout: 15_000 });

    // reweight the WETH farm: allocation 40 -> 80, which raises its share
    const weth = farms0.farms.find((f: any) => [f.token0?.symbol, f.token1?.symbol].includes("WETH"));
    await page.getByTestId(`adm-alloc-input-${weth.pid}`).fill("80");
    await page.getByTestId(`adm-alloc-save-${weth.pid}`).click();
    await expect(page.getByText("Allocation updated").first()).toBeVisible({ timeout: 45_000 });
    const w1 = (await (await request.get(`${API}/v1/farms`)).json()).farms.find((f: any) => f.pid === weth.pid);
    expect(w1.allocPoint).toBe("80");
    expect(w1.allocShare).toBeGreaterThan(weth.allocShare);

    // add a farm for a pool that has none
    const before = farms0.farms.length;
    await page.getByTestId("adm-add-select").click();
    await page.getByRole("listbox").getByRole("option").first().click();
    await page.getByTestId("adm-add-alloc").fill("15");
    await page.getByTestId("adm-add-btn").click();
    await expect(page.getByText("Farm added").first()).toBeVisible({ timeout: 45_000 });
    const farms2 = await (await request.get(`${API}/v1/farms`)).json();
    expect(farms2.farms.length).toBe(before + 1);
    expect(farms2.farms[before].allocPoint).toBe("15");
    expect(farms2.farms.reduce((s: number, f: any) => s + f.allocShare, 0)).toBeCloseTo(1, 6);

    // fund the farm with 1,000 NOVA
    const avail0 = BigInt(farms2.availableRewards);
    await page.getByTestId("adm-fund-amount").fill("1000");
    await page.getByTestId("adm-fund-btn").click();
    await expect(page.getByText("Farm funded").first()).toBeVisible({ timeout: 45_000 });
    const avail1 = BigInt((await (await request.get(`${API}/v1/farms`)).json()).availableRewards);
    expect(avail1 - avail0).toBeGreaterThanOrEqual(parseEther("999"));                  // minus a few seconds of emission paid out

    // restore the original settings so the rest of the suite sees the shipped config
    await page.getByTestId("adm-emission-input").fill("2000");
    await page.getByTestId("adm-emission-save").click();
    await expect(page.getByText("Emission updated").nth(0)).toBeVisible({ timeout: 45_000 });
    await page.getByTestId(`adm-alloc-input-${weth.pid}`).fill(weth.allocPoint);
    await page.getByTestId(`adm-alloc-save-${weth.pid}`).click();
    await expect.poll(async () => (await (await request.get(`${API}/v1/farms`)).json()).rewardPerDay, { timeout: 20_000 }).toBeCloseTo(2000, 0);
    expect(errors).toEqual([]);
  });

  test("audit log records each admin action with who, what and the transaction", async ({ page, request }) => {
    await openAdmin(page, "audit");
    const { entries } = await adminGet(request, "/v1/admin/audit?limit=100");
    const actions = entries.map((e: any) => e.action);
    for (const a of ["login", "login_failed", "login_locked", "keeper_pause", "keeper_resume", "faucet_disable", "faucet_enable", "token_flagged", "token_hidden", "token_unflag", "farm_set_emission", "farm_set_alloc", "farm_add_pool", "farm_fund"]) {
      expect(actions, a).toContain(a);
    }
    const onChain = entries.filter((e: any) => e.action.startsWith("farm_"));
    expect(onChain.length).toBeGreaterThanOrEqual(5);
    for (const e of onChain) expect(e.txHash).toMatch(/^0x[0-9a-f]{64}$/i);
    expect(entries.every((e: any) => /^[^@\s]+@[^@\s]+$/.test(e.actor))).toBe(true);        // actor = the admin's e-mail
    for (const e of onChain) expect(e.detail.wallet).toBe("0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266");   // and the owner wallet that signed
    await expect(page.getByTestId("adm-audit-row").first()).toBeVisible();
    await expect(page.locator('[data-testid="adm-audit-row"][data-action="farm_fund"]').first()).toBeVisible();

    // a made-up transaction cannot be written into the log
    const fake = await request.post(`${API}/v1/admin/audit`, { ...auth(TOKEN), data: { action: "farm_fund", detail: {}, txHash: "0x" + "ab".repeat(32) } });
    expect(fake.status()).toBe(400);
    // a real transaction sent by someone else cannot be attributed to the admin either
    const other = await trader.sendTransaction({ chain: null, to: TRADER, value: 1n });
    await pub.waitForTransactionReceipt({ hash: other });
    expect((await request.post(`${API}/v1/admin/audit`, { ...auth(TOKEN), data: { action: "farm_fund", detail: {}, txHash: other } })).status()).toBe(400);
  });

  test("mobile: the admin panel has no horizontal overflow", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await openAdmin(page);
    for (const t of ["overview", "farms", "activity", "tokens", "audit"]) {
      await nav(page, t);
      await page.waitForTimeout(500);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (overflow > 1) {
        const culprits = await page.evaluate(() => [...document.querySelectorAll("body *")].filter((e) => e.getBoundingClientRect().right > document.documentElement.clientWidth + 1).slice(0, 8).map((e) => `${e.tagName}.${(e.className || "").toString().slice(0, 60)} right=${Math.round(e.getBoundingClientRect().right)}`));
        console.log("OVERFLOW", t, overflow, JSON.stringify(culprits));
      }
      expect(overflow, t).toBeLessThanOrEqual(1);
    }
  });
});
