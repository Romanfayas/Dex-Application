// Seeds a public testnet deployment with initial liquidity (no time travel, no fake history).
// Non-WETH pools are deep (we mint the test tokens); WETH pools are limited by real testnet ETH.
import { ethers, network } from "hardhat";
import * as fs from "fs";
import * as path from "path";
import { TOKENS, WETH_PRICE_USD, POOLS } from "./config";

const WETH_ETH_PER_POOL = process.env.WETH_ETH_PER_POOL ?? "0.006"; // real ETH wrapped per WETH pool

async function main() {
  const [deployer] = await ethers.getSigners();
  const file = path.join(__dirname, "..", "..", "deployments", `${network.name}.json`);
  const dep = JSON.parse(fs.readFileSync(file, "utf8"));
  if (dep.seeded) throw new Error("already seeded");
  const addr: Record<string, string> = {};
  const dec: Record<string, number> = { WETH: 18 };
  const usd: Record<string, number> = { WETH: WETH_PRICE_USD };
  for (const t of dep.tokens) addr[t.symbol] = t.address;
  for (const t of TOKENS) { dec[t.symbol] = t.decimals; usd[t.symbol] = t.priceUsd; }

  const router = await ethers.getContractAt("DexRouter", dep.contracts.router, deployer);
  const weth = await ethers.getContractAt("WETH9", dep.contracts.weth, deployer);
  const toks: Record<string, any> = {};
  for (const t of TOKENS) toks[t.symbol] = await ethers.getContractAt("TestToken", addr[t.symbol], deployer);

  const wethPools = POOLS.filter(([a, b]) => a === "WETH" || b === "WETH").length;
  const ethTotal = ethers.parseEther(WETH_ETH_PER_POOL) * BigInt(wethPools);
  console.log(`wrapping ${ethers.formatEther(ethTotal)} ETH for ${wethPools} WETH pools`);
  await (await weth.deposit({ value: ethTotal })).wait();
  await (await weth.approve(dep.contracts.router, ethers.MaxUint256)).wait();

  // ETH-side USD value per WETH pool
  const wethUsd = Number(WETH_ETH_PER_POOL) * WETH_PRICE_USD;
  for (const [a, b, sideUsd] of POOLS) {
    const hasWeth = a === "WETH" || b === "WETH";
    const side = hasWeth ? wethUsd : sideUsd;
    const amt = (s: string) => ethers.parseUnits((side / usd[s]).toFixed(dec[s] > 8 ? 8 : dec[s]), dec[s]);
    for (const s of [a, b]) {
      if (s === "WETH") continue;
      await (await toks[s].mint(deployer.address, amt(s))).wait();
      await (await toks[s].approve(dep.contracts.router, ethers.MaxUint256)).wait();
    }
    const tx = await router.addLiquidity(addr[a], addr[b], amt(a), amt(b), 0, 0, deployer.address, Math.floor(Date.now() / 1000) + 1800);
    await tx.wait();
    console.log(`  ${a}/${b}: $${side.toLocaleString()} per side`);
  }
  dep.seeded = true;
  fs.writeFileSync(file, JSON.stringify(dep, null, 2));
  console.log("Testnet seed complete.");
}
main().catch((e) => { console.error(e); process.exit(1); });
