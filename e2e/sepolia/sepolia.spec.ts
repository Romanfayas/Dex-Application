import { expect, test, type Page } from "@playwright/test";
import { createPublicClient, erc20Abi, http } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { createWalletClient } from "viem";
import { sepolia } from "viem/chains";
import deployment from "../../deployments/sepolia.json";

const API = process.env.API_URL ?? "http://127.0.0.1:4110";
const RPC = process.env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com";
test.describe.configure({ mode: "serial" });

// A fresh throwaway wallet; it only ever holds testnet tokens handed out by the faucet.
const account = privateKeyToAccount(generatePrivateKey());
const pub = createPublicClient({ chain: sepolia, transport: http(RPC) });
const wallet = createWalletClient({ account, chain: sepolia, transport: http(RPC) });
const tok = (s: string) => deployment.tokens.find((t) => t.symbol === s)!;
const bal = (s: string) => pub.readContract({ address: tok(s).address as `0x${string}`, abi: erc20Abi, functionName: "balanceOf", args: [account.address] });
const num = (s: string | null) => Number((s ?? "0").replace(/[^0-9.\-]/g, ""));

/** Injects a MetaMask-style EIP-1193 provider; signing happens in Node with the throwaway key, everything else goes to the real Sepolia RPC. */
async function injectWallet(page: Page) {
  await page.exposeFunction("__walletRequest", async (method: string, params: any[] = []) => {
    switch (method) {
      case "eth_requestAccounts": case "eth_accounts": return [account.address];
      case "eth_chainId": return "0xaa36a7";
      case "net_version": return "11155111";
      case "wallet_switchEthereumChain": case "wallet_addEthereumChain": return null;
      case "wallet_requestPermissions": case "wallet_getPermissions": return [{ parentCapability: "eth_accounts" }];
      case "eth_sendTransaction": {
        const t = params[0];
        return wallet.sendTransaction({ to: t.to, data: t.data, value: t.value ? BigInt(t.value) : undefined, gas: t.gas ? BigInt(t.gas) : undefined });
      }
      default: return pub.request({ method: method as any, params: params as any });
    }
  });
  await page.addInitScript(() => {
    localStorage.setItem("dex:chain", "sepolia");   // one app serves every testnet; pick Sepolia
    const listeners: Record<string, Function[]> = {};
    (window as any).ethereum = {
      isMetaMask: true,
      request: ({ method, params }: any) => (window as any).__walletRequest(method, params),
      on: (e: string, f: Function) => { (listeners[e] ??= []).push(f); },
      removeListener: () => {},
      selectedAddress: null, chainId: "0xaa36a7",
    };
  });
}

async function connect(page: Page) {
  await page.getByTestId("rk-connect-button").click();
  await page.getByRole("button", { name: /MetaMask|Browser Wallet|Injected/i }).first().click();
  await expect(page.getByTestId("rk-account-button")).toBeVisible();
}

async function claim(page: Page, symbol: string) {
  await page.goto("/faucet");
  await connect(page).catch(() => {});
  await expect(page.getByTestId("rk-account-button")).toBeVisible();
  await page.getByTestId(`claim-${symbol}`).click();
  await expect(page.getByText(new RegExp(`Received .*${symbol}`)).first()).toBeVisible();
}

test.beforeEach(async ({ page }) => { await injectWallet(page); });

test("API on Sepolia: 9 pools, reserves equal on-chain reserves", async ({ request }) => {
  const h = await (await request.get(`${API}/healthz?chain=sepolia`)).json();
  expect(h.status).toBe("ok"); expect(h.indexer.stale).toBe(false);
  const { pools } = await (await request.get(`${API}/v1/pools?limit=50&chain=sepolia`)).json();
  expect(pools.length).toBe(9);
  const pairAbi = [{ type: "function", name: "getReserves", stateMutability: "view", inputs: [], outputs: [{ type: "uint112" }, { type: "uint112" }, { type: "uint32" }] }] as const;
  for (const p of pools) {
    const [r0, r1] = await pub.readContract({ address: p.address, abi: pairAbi, functionName: "getReserves" });
    expect(BigInt(p.reserve0)).toBe(r0); expect(BigInt(p.reserve1)).toBe(r1);
  }
});

test("connect injected wallet on Sepolia (no demo wallet offered)", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("SEPOLIA TESTNET")).toBeVisible();
  await page.getByTestId("rk-connect-button").click();
  await expect(page.getByRole("button", { name: "Demo Wallet" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await connect(page);
});

test("faucet on Sepolia: drips ETH for gas + mints tokens on-chain", async ({ page }) => {
  expect(await pub.getBalance({ address: account.address })).toBe(0n);
  await claim(page, "ETH");
  await expect.poll(() => pub.getBalance({ address: account.address }), { timeout: 60_000 }).toBeGreaterThan(0n);
  await claim(page, "tUSDC");
  expect(await bal("tUSDC")).toBeGreaterThan(9_000n * 10n ** 6n); // one claim ~ $10k
  await claim(page, "tUSDT");
  expect(await bal("tUSDT")).toBeGreaterThan(9_000n * 10n ** 6n);
});

test("swap on Sepolia: approve + swap tUSDC -> tUSDT, received matches on-chain delta", async ({ page, request }) => {
  const before = await bal("tUSDT");
  await page.goto("/");
  await connect(page);
  await page.getByTestId("token-in-btn").click(); await page.getByTestId("token-option-tUSDC").click();
  await page.getByTestId("token-out-btn").click(); await page.getByTestId("token-option-tUSDT").click();
  await page.getByTestId("swap-amount-in").fill("500");
  await expect(page.getByTestId("swap-amount-out")).toHaveText(/[1-9]/);
  await page.getByTestId("swap-action").click();
  await expect(page.getByRole("list", { name: "Steps" })).toContainText("Approve tUSDC");
  await page.getByTestId("swap-confirm").click();
  await expect(page.getByTestId("swap-success")).toBeVisible({ timeout: 120_000 });
  const shown = num(await page.getByTestId("swap-received").textContent());
  const delta = Number(((await bal("tUSDT")) - before)) / 1e6;
  expect(delta).toBeGreaterThan(480); expect(delta).toBeLessThan(500);
  expect(Math.abs(shown - delta)).toBeLessThan(0.01);   // UI reports the real received amount

  // indexer (polling Sepolia every 6s) picks it up
  await expect.poll(async () => ((await (await request.get(`${API}/v1/accounts/${account.address}/history?chain=sepolia`)).json()).items ?? []).length, { timeout: 90_000 }).toBeGreaterThan(0);
});

test("add + remove liquidity on Sepolia (tUSDC/tUSDT)", async ({ page, request }) => {
  await page.goto("/liquidity?a=tUSDC&b=tUSDT");
  await connect(page);
  await page.getByTestId("liq-a-input").fill("1000");
  await expect(page.getByTestId("liq-b-input")).not.toHaveValue("");
  await page.getByTestId("liq-action").click();
  await expect(page.getByText("Liquidity added").first()).toBeVisible({ timeout: 150_000 });
  await expect.poll(async () => ((await (await request.get(`${API}/v1/accounts/${account.address}/positions?chain=sepolia`)).json()).positions ?? []).length, { timeout: 90_000 }).toBeGreaterThan(0);
  await expect(page.getByTestId("position").first()).toBeVisible({ timeout: 90_000 });

  await page.getByTestId("remove-btn").first().click();
  await page.getByRole("button", { name: "50%" }).click();
  await page.getByTestId("remove-confirm").click();
  await expect(page.getByText("Liquidity removed").first()).toBeVisible({ timeout: 150_000 });
});

test("swap with native ETH on Sepolia (wrap path, shallow pool shows price impact)", async ({ page }) => {
  await page.goto("/");
  await connect(page);
  await page.getByTestId("swap-amount-in").fill("0.0002");
  await expect(page.getByTestId("swap-amount-out")).toHaveText(/[1-9]/);
  await expect(page.getByTestId("price-impact")).toBeVisible();
  const impact = num(await page.getByTestId("price-impact").textContent());
  expect(impact).toBeGreaterThan(1);        // 0.0002 ETH into a 0.006 ETH pool is a big trade
  await page.getByTestId("swap-action").click();
  await page.getByTestId("swap-confirm").click();
  await expect(page.getByTestId("swap-success")).toBeVisible({ timeout: 120_000 });
});
