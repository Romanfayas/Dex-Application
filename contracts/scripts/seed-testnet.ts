// Seeds a PUBLIC testnet deployment (Sepolia, BNB testnet) with initial liquidity: no time travel, no fake history.
// Pools between test tokens are deep (we mint the tokens); pools with the wrapped native coin are limited by the
// scarce testnet coin the deployer holds, so each gets only `seedNativePerPool` (see packages/networks).
import { ethers, network } from "hardhat";
import * as fs from "fs";
import * as path from "path";
import { TOKENS, POOLS, FARM_POOLS, FARM_STAKE_NOVA_ALLOC } from "./config";
import { networkInfo, fetchMarketPrices } from "../../packages/networks/src";

async function main() {
  const [deployer] = await ethers.getSigners();
  const netName = process.env.DEPLOY_NAME ?? network.name;
  const info = networkInfo(netName);
  const file = path.join(__dirname, "..", "..", "deployments", `${netName}.json`);
  const dep = JSON.parse(fs.readFileSync(file, "utf8"));
  if (dep.seeded) throw new Error("already seeded");
  // The seed is resumable: public RPC nodes sometimes fail one transaction, so each stage is recorded in the
  // deployment file (addresses only, never keys) and a re-run continues after the last finished stage.
  const STAGES = ["start", "pools", "farm", "swaps"];
  const done = (st: string) => STAGES.indexOf(dep.seedStage ?? "start") >= STAGES.indexOf(st);
  const mark = (st: string) => { dep.seedStage = st; fs.writeFileSync(file, JSON.stringify(dep, null, 2)); };
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  /** send a tx; on a flaky-RPC revert wait for the chain to settle and try once more */
  const send = async (make: () => Promise<any>) => {
    for (let i = 0; ; i++) {
      try { return await (await make()).wait(); } catch (e) { if (i >= 2) throw e; console.log("    (retrying after a failed transaction)"); await sleep(4000); }
    }
  };
  const perPool = process.env.NATIVE_PER_POOL ?? info.seedNativePerPool;
  const W = info.wrapped.symbol;
  const S = info.standIn?.symbol;                       // mintable stand-in for the native coin (deep pools), if the network has one
  // the config files say "WETH" for "the main native-coin pool side"; here that is the stand-in, else the wrapped coin
  const real = (s: string) => (s === "WETH" ? (S ?? W) : s);

  // Real market prices size every pool, so the exchange rates match the real world on day one.
  let live: Awaited<ReturnType<typeof fetchMarketPrices>> | null = null;
  try { live = await fetchMarketPrices(); console.log(`Live prices from ${live.source}: BNB/ETH/BTC/LINK = ${["WBNB", "WETH", "tWBTC", "tLINK"].map((k) => live!.prices[k]).filter(Boolean).join(" / ")}`); }
  catch (e: any) { console.log(`  ! live prices unavailable (${e.message}); using the demo prices from config`); }

  const addr: Record<string, string> = {};
  const dec: Record<string, number> = { [W]: 18, ...(S ? { [S]: 18 } : {}) };
  const usd: Record<string, number> = { [W]: live?.prices[W] ?? info.nativePriceUsd, ...(S ? { [S]: live?.prices[S] ?? info.nativePriceUsd } : {}) };
  for (const t of dep.tokens) addr[t.symbol] = t.address;
  for (const t of TOKENS) { dec[t.symbol] = t.decimals; usd[t.symbol] = live?.prices[t.symbol] ?? t.priceUsd; }
  dep.seedPrices = { source: live?.source ?? "config", at: new Date().toISOString(), usd };   // public market data, no secrets
  const pools = POOLS.map(([a, b, v]) => [real(a), real(b), v] as [string, string, number]);
  // small pools of the REAL wrapped coin (backed by scarce testnet coin) so native-coin swaps and wrapping work
  const nativePoolPairs: [string, string][] = S ? [[W, "tUSDC"], [W, S]] : [];

  const router = await ethers.getContractAt("DexRouter", dep.contracts.router, deployer);
  const factory = await ethers.getContractAt("DexFactory", dep.contracts.factory, deployer);
  const weth = await ethers.getContractAt("WETH9", dep.contracts.weth, deployer);   // same interface as WrappedNative
  const toks: Record<string, any> = {};
  for (const t of [...TOKENS, ...(S ? [{ symbol: S }] : [])]) toks[t.symbol] = await ethers.getContractAt("TestToken", addr[t.symbol], deployer);

  if (!done("pools")) {
    const deadline = () => Math.floor(Date.now() / 1000) + 1800;
    const fund = async (s: string, amount: bigint) => { if (s !== W) { await send(() => toks[s].mint(deployer.address, amount)); await send(() => toks[s].approve(dep.contracts.router, ethers.MaxUint256)); } };
    const amtOf = (s: string, sideUsd: number) => ethers.parseUnits((sideUsd / usd[s]).toFixed(dec[s] > 8 ? 8 : dec[s]), dec[s]);

    // 1) deep pools: made only of mintable test tokens (no testnet coin is spent)
    const deepPools = S ? pools : pools.filter(([a, b]) => a !== W && b !== W);
    for (const [a, b, sideUsd] of deepPools) {
      if ((await factory.getPair(addr[a], addr[b])) !== ethers.ZeroAddress) { console.log(`  ${a}/${b}: exists, skipping`); continue; }
      await fund(a, amtOf(a, sideUsd)); await fund(b, amtOf(b, sideUsd));
      await send(() => router.addLiquidity(addr[a], addr[b], amtOf(a, sideUsd), amtOf(b, sideUsd), 0, 0, deployer.address, deadline()));
      console.log(`  ${a}/${b}: $${sideUsd.toLocaleString()} per side`);
    }

    // 2) small pools of the wrapped native coin: this is the only place the scarce coin is used
    if (nativePoolPairs.length) {
      const nativeTotal = ethers.parseEther(perPool) * BigInt(nativePoolPairs.length);
      const bal = await ethers.provider.getBalance(deployer.address);
      console.log(`${info.name}: deployer holds ${ethers.formatEther(bal)} ${info.native.symbol}; wrapping ${ethers.formatEther(nativeTotal)} for ${nativePoolPairs.length} ${W} pools`);
      // gas still to pay for the rest of the seed (~40 transactions): scale with the live gas price, never below 0.003
      const gp = (await ethers.provider.getFeeData()).gasPrice ?? 0n;
      const gasReserve = ethers.parseEther("0.003") > gp * 12_000_000n * 2n ? ethers.parseEther("0.003") : gp * 12_000_000n * 2n;
      if (bal < nativeTotal + gasReserve) throw new Error(`Not enough ${info.native.symbol}: need ${ethers.formatEther(nativeTotal)} + gas. Faucet: ${info.faucetUrl}`);
      await send(() => weth.deposit({ value: nativeTotal }));
      await send(() => weth.approve(dep.contracts.router, ethers.MaxUint256));
      const nativeUsd = Number(perPool) * usd[W];
      for (const [a, b] of nativePoolPairs) {
        if ((await factory.getPair(addr[a], addr[b])) !== ethers.ZeroAddress) { console.log(`  ${a}/${b}: exists, skipping`); continue; }
        const other = a === W ? b : a;
        await fund(other, amtOf(other, nativeUsd));
        await send(() => router.addLiquidity(addr[a], addr[b], a === W ? ethers.parseEther(perPool) : amtOf(a, nativeUsd), b === W ? ethers.parseEther(perPool) : amtOf(b, nativeUsd), 0, 0, deployer.address, deadline()));
        console.log(`  ${a}/${b}: $${nativeUsd.toFixed(2)} per side (real ${info.native.symbol})`);
      }
    }
    mark("pools");
  } else console.log("  pools: already seeded, skipping");

  // yield farms: register the LP pools (and NOVA single-asset staking), like the local seed does
  if (dep.contracts.farm && !done("farm")) {
    const farm = await ethers.getContractAt("LpFarm", dep.contracts.farm, deployer);
    let n = 0;
    const add = async (lp: string, alloc: number) => {
      try { await farm.addPool.staticCall(lp, alloc); } catch { return false; }   // already registered (or not addable): skip
      await send(() => farm.addPool(lp, alloc)); return true;
    };
    for (const [a0, b0, alloc] of FARM_POOLS) {
      const [a, b] = [real(a0), real(b0)];
      if (!addr[a] || !addr[b]) continue;
      const pair = await factory.getPair(addr[a], addr[b]);
      if (pair === ethers.ZeroAddress) continue;
      if (await add(pair, alloc)) n++;
    }
    if (addr.NOVA && (await add(addr.NOVA, FARM_STAKE_NOVA_ALLOC))) n++;
    console.log(`  farm: ${n} pools registered now, ${await farm.poolLength()} in total`);
    mark("farm");
  }

  // a few real swaps so charts and history are not empty on day one
  if (!done("swaps")) {
    const deadline = () => Math.floor(Date.now() / 1000) + 3600;
    for (const [a, b, v] of pools.filter(([x, y]) => x !== W && y !== W).slice(0, 4)) {
      const amountIn = ethers.parseUnits((v * 0.002 / usd[a]).toFixed(dec[a] > 8 ? 8 : dec[a]), dec[a]);
      await send(() => toks[a].mint(deployer.address, amountIn));      // the liquidity step used up what was minted
      await send(() => router.swapExactTokensForTokens(amountIn, 0, [addr[a], addr[b]], deployer.address, deadline()));
    }
    console.log("  4 starter swaps done");
    mark("swaps");
  }

  dep.seeded = true;
  fs.writeFileSync(file, JSON.stringify(dep, null, 2));
  console.log("Testnet seed complete.");
}
main().catch((e) => { console.error(e); process.exit(1); });
