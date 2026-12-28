import { expect, type Page } from "@playwright/test";
import { createPublicClient, createWalletClient, erc20Abi, http } from "viem";
import deployment from "../../deployments/local.json";

export const API = process.env.API_URL ?? "http://127.0.0.1:4110";
export const DEMO_ADDR = "0xa0Ee7A142d267C1f36714E4a8F75612F20a79720";

/** Collects console errors / failed page errors (ignores the Next dev HMR socket noise). */
export function trackErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const t = m.text();
    if (/_next\/hmr|WebSocket connection|favicon|Failed to load resource.*(40[34]|429)/i.test(t)) return;
    errors.push(`console: ${t}`);
  });
  return errors;
}

export async function connectDemoWallet(page: Page) {
  const account = page.getByTestId("rk-account-button"), connect = page.getByTestId("rk-connect-button");
  await expect(account.or(connect)).toBeVisible();
  // the saved wallet session may still be restoring: give it a moment before clicking Connect
  if (await account.waitFor({ timeout: 1500 }).then(() => true, () => false)) return;
  await connect.click();
  await page.getByRole("button", { name: "Demo Wallet" }).click();
  await expect(account).toBeVisible({ timeout: 15_000 });
}

/** Connected already (session restored after reload) or connect now. */
export async function ensureConnected(page: Page) {
  try {
    await page.getByTestId("rk-account-button").waitFor({ timeout: 4000 });
  } catch {
    await connectDemoWallet(page);
  }
}

export async function claim(page: Page, symbol: string) {
  await page.goto("/faucet");
  await ensureConnected(page);
  await page.getByTestId(`claim-${symbol}`).click();
  await expect(page.getByText(new RegExp(`Received .* ${symbol}`)).first()).toBeVisible();
}

export const num = (s: string | null) => Number((s ?? "0").replace(/[^0-9.\-]/g, ""));

export async function pickToken(page: Page, side: "in" | "out", symbol: string) {
  await page.getByTestId(side === "in" ? "token-in-btn" : "token-out-btn").click();
  await page.getByTestId(`token-option-${symbol}`).click();
}

const rpc = process.env.RPC_URL ?? "http://127.0.0.1:8545";

/** Resets the demo wallet's allowance for `symbol` to 0 (via an unlocked Hardhat account) so approval flows are repeatable. */
export async function resetAllowance(symbol: string) {
  const token = deployment.tokens.find((t) => t.symbol === symbol)!.address as `0x${string}`;
  const wallet = createWalletClient({ account: DEMO_ADDR as `0x${string}`, transport: http(rpc) });
  const pub = createPublicClient({ transport: http(rpc) });
  const hash = await wallet.writeContract({ chain: null, address: token, abi: erc20Abi, functionName: "approve", args: [deployment.contracts.router as `0x${string}`, 0n] });
  await pub.waitForTransactionReceipt({ hash });
}

/** Tops the demo wallet up with `human` units of a test token (the dev chain's deployer owns them). The faucet only drips ~$10, too little for liquidity/farm flows. */
export async function fundDemo(symbol: string, human: bigint) {
  const t = deployment.tokens.find((x) => x.symbol === symbol)!;
  const owner = (deployment as any).deployer as `0x${string}`;
  const wallet = createWalletClient({ account: owner, transport: http(rpc) });
  const pub = createPublicClient({ transport: http(rpc) });
  const hash = await wallet.writeContract({
    chain: null, address: t.address as `0x${string}`,
    abi: [{ type: "function", name: "mint", stateMutability: "nonpayable", inputs: [{ name: "to", type: "address" }, { name: "amount", type: "uint256" }], outputs: [] }],
    functionName: "mint", args: [DEMO_ADDR as `0x${string}`, human * 10n ** BigInt(t.decimals)],
  });
  await pub.waitForTransactionReceipt({ hash });
}

/** On-chain ERC-20 balance of the demo wallet (raw units). */
export async function tokenBalance(symbol: string): Promise<bigint> {
  const token = deployment.tokens.find((t) => t.symbol === symbol)!.address as `0x${string}`;
  const pub = createPublicClient({ transport: http(rpc) });
  return pub.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [DEMO_ADDR as `0x${string}`] });
}

// ---- helpers for automation tests (limit orders, DCA, farms)
export const hh = (deployment as any).contracts as Record<string, `0x${string}`>;
export const sym = (s: string) => deployment.tokens.find((t) => t.symbol === s)!;
const pubClient = () => createPublicClient({ transport: http(rpc) });

export async function balanceOfAddr(symbol: string, owner: string): Promise<bigint> {
  return pubClient().readContract({ address: sym(symbol).address as `0x${string}`, abi: erc20Abi, functionName: "balanceOf", args: [owner as `0x${string}`] });
}
export async function ethBalance(owner: string): Promise<bigint> { return pubClient().getBalance({ address: owner as `0x${string}` }); }

export async function rpcCall(method: string, params: unknown[] = []) {
  const r = await fetch(rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const j = await r.json();
  if (j.error) throw new Error(j.error.message);
  return j.result;
}

const routerAbiMin = [{ type: "function", name: "swapExactTokensForTokens", stateMutability: "nonpayable", inputs: [{ type: "uint256" }, { type: "uint256" }, { type: "address[]" }, { type: "address" }, { type: "uint256" }], outputs: [{ type: "uint256[]" }] }] as const;
/** Moves the market: hardhat account #1 (unlocked, pre-approved by the seed script) swaps through the router. */
export async function marketSwap(from: string, to: string, amountHuman: number) {
  const trader = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8" as const;
  const wallet = createWalletClient({ account: trader, transport: http(rpc) });
  const amt = BigInt(Math.round(amountHuman * 10 ** sym(from).decimals));
  const hash = await wallet.writeContract({ chain: null, address: hh.router, abi: routerAbiMin, functionName: "swapExactTokensForTokens", args: [amt, 0n, [sym(from).address as `0x${string}`, sym(to).address as `0x${string}`], trader, 9_999_999_999n] });
  await pubClient().waitForTransactionReceipt({ hash });
}

export async function waitForOrder(request: any, status: string, id?: string, timeout = 30_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const { orders } = await (await request.get(`${API}/v1/accounts/${DEMO_ADDR}/orders?status=all`)).json();
    const hit = orders.find((o: any) => (id ? o.id === id : true) && o.status === status);
    if (hit) return hit;
    await new Promise((r) => setTimeout(r, 750));
  }
  throw new Error(`no order with status ${status} within ${timeout}ms`);
}

export async function plans(request: any) {
  return (await (await request.get(`${API}/v1/accounts/${DEMO_ADDR}/dca`)).json()).plans as any[];
}
export async function waitForPlan(request: any, pred: (p: any) => boolean, id?: string, timeout = 40_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const hit = (await plans(request)).find((p) => (id ? p.id === id : true) && pred(p));
    if (hit) return hit;
    await new Promise((r) => setTimeout(r, 700));
  }
  throw new Error(`plan condition not met within ${timeout}ms`);
}
/** advance the chain clock so a DCA interval elapses (keeper uses chain time) */
export async function skipChainTime(seconds: number) {
  await rpcCall("evm_increaseTime", [seconds]);
  await rpcCall("evm_mine");
}

/** Resets the demo wallet's allowance of any ERC-20 (token address) for any spender to 0, so approval flows are repeatable. */
export async function resetAllowanceFor(token: string, spender: string) {
  const wallet = createWalletClient({ account: DEMO_ADDR as `0x${string}`, transport: http(rpc) });
  const hash = await wallet.writeContract({ chain: null, address: token as `0x${string}`, abi: erc20Abi, functionName: "approve", args: [spender as `0x${string}`, 0n] });
  await createPublicClient({ transport: http(rpc) }).waitForTransactionReceipt({ hash });
}

/** Connects the local "Demo Admin Wallet" (hardhat #0 = deployer = contract owner). */
/** Connect the owner wallet inside the admin console (header button). Sign-in itself uses Google, not a wallet. */
export async function connectAdminWallet(page: Page, wallet = "Demo Admin Wallet") {
  await page.getByTestId("rk-connect-button").first().click();
  await page.getByRole("button", { name: wallet }).click();
  await expect(page.getByTestId("rk-account-button")).toBeVisible();
}
