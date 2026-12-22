import { ethers, network } from "hardhat";
import * as fs from "fs";
import * as path from "path";
import { TOKENS, POOLS, WETH_PRICE_USD, FARM_POOLS, FARM_STAKE_NOVA_ALLOC } from "./config";

// Deterministic PRNG so the seeded history is reproducible.
function mulberry32(a: number) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function main() {
  const name = network.name === "localhost" ? "local" : network.name;
  const file = path.join(__dirname, "..", "..", "deployments", `${name}.json`);
  const dep = JSON.parse(fs.readFileSync(file, "utf8"));
  const isLocal = name === "local";
  const signers = await ethers.getSigners();
  const deployer = signers[0];
  const traders = isLocal ? signers.slice(1, 9) : [deployer];

  const router = await ethers.getContractAt("DexRouter", dep.contracts.router);
  const weth = await ethers.getContractAt("WETH9", dep.contracts.weth);
  const tok: Record<string, any> = {};
  const price: Record<string, number> = { WETH: WETH_PRICE_USD };
  const dec: Record<string, number> = { WETH: 18 };
  const addr: Record<string, string> = { WETH: dep.contracts.weth };
  for (const t of dep.tokens) {
    addr[t.symbol] = t.address; dec[t.symbol] = t.decimals;
    if (t.symbol !== "WETH") tok[t.symbol] = await ethers.getContractAt("TestToken", t.address);
  }
  for (const t of TOKENS) price[t.symbol] = t.priceUsd;

  const units = (usd: number, sym: string) => ethers.parseUnits((usd / price[sym]).toFixed(dec[sym] > 8 ? 8 : dec[sym]), dec[sym]);

  let now = (await ethers.provider.getBlock("latest"))!.timestamp;
  const latestTs = async () => (await ethers.provider.getBlock("latest"))!.timestamp;
  // Set the next block's timestamp (local only); never goes backwards.
  const bump = async (ts: number) => {
    if (!isLocal) return;
    const l = await latestTs();
    if (ts <= l) ts = l + 1;
    await network.provider.send("evm_setNextBlockTimestamp", [ts]);
  };
  const deadline = () => now + 7 * 86400;

  // ---- mint + approve
  console.log("Minting test tokens and approvals...");
  const actors = [deployer, ...traders.filter((t) => t.address !== deployer.address)];
  for (const sym of Object.keys(tok)) {
    for (const a of actors) {
      const big = ethers.parseUnits("100000000", dec[sym]);
      await (await tok[sym].connect(deployer).mint(a.address, big)).wait();
      await (await tok[sym].connect(a).approve(dep.contracts.router, ethers.MaxUint256)).wait();
    }
  }
  // traders wrap some ETH so WETH pairs can also be traded token-side
  for (const a of actors) {
    await (await weth.connect(a).deposit({ value: ethers.parseEther(isLocal ? "500" : "0.05") })).wait();
    await (await weth.connect(a).approve(dep.contracts.router, ethers.MaxUint256)).wait();
  }

  now = await latestTs();
  // ---- seed pools
  console.log("Creating pools and adding liquidity...");
  const scale = isLocal ? 1 : 0; // on testnet we only have the deployer's ETH: WETH side is tiny, so scale pools down
  for (const [a, b, usd] of POOLS) {
    if (!isLocal && (a === "WETH" || b === "WETH")) continue; // skip ETH-heavy pools on a real testnet unless funded
    void scale;
    const wei = (sym: string) => units(usd, sym);
    if (isLocal && (a === "WETH" || b === "WETH")) {
      // make sure the deployer holds enough WETH
      const need = wei("WETH");
      const bal = await weth.balanceOf(deployer.address);
      if (bal < need) await (await weth.deposit({ value: need - bal + 1n })).wait();
    }
    await bump(now + 20); 
    const tx = await router.addLiquidity(addr[a], addr[b], wei(a), wei(b), 0, 0, deployer.address, deadline());
    const r = await tx.wait();
    now = (await ethers.provider.getBlock(r!.blockNumber))!.timestamp;
    void r;
    console.log(`  ${a}/${b}: $${usd.toLocaleString()} per side`);
  }

  // ---- historical swaps (local only: time travel)
  if (isLocal) {
    const rnd = mulberry32(42);
    now = await latestTs();
    const target = Math.floor(Date.now() / 1000) - 120;
    const poolPick = POOLS.filter(([a, b]) => !(["tUSDC", "tUSDT", "tDAI"].includes(a) && ["tUSDC", "tUSDT", "tDAI"].includes(b)) || rnd() < 0.2);
    // slow random drift per pool: biased direction that flips occasionally
    const bias: Record<string, number> = {};
    let swaps = 0;
    console.log(`Generating swap history from ${new Date(now * 1000).toISOString()} to now...`);
    while (now < target - 60) {
      now += Math.floor(120 + rnd() * 1500);
      if (now > target) break;
      const [a, b, usd] = poolPick[Math.floor(rnd() * poolPick.length)];
      const key = `${a}/${b}`;
      if (bias[key] === undefined || rnd() < 0.05) bias[key] = rnd() < 0.5 ? 1 : -1;
      const dirAtoB = rnd() < 0.5 + bias[key] * 0.18;
      const [inSym, outSym] = dirAtoB ? [a, b] : [b, a];
      const sizeUsd = usd * (0.0005 + rnd() * 0.012);
      const trader = traders[Math.floor(rnd() * traders.length)];
      try {
        await bump(now);
        await router.connect(trader).swapExactTokensForTokens(units(sizeUsd, inSym), 0, [addr[inSym], addr[outSym]], trader.address, now + 3600);
        swaps++;
      } catch (e: any) {
        now -= 1; console.log("  swap skipped:", e.shortMessage ?? e.message);
      }
      // occasional multi-hop swap and liquidity change
      if (rnd() < 0.06) {
        try {
          now += 5; await bump(now);
          const path = [addr.tDAI, addr.tUSDC, addr.WETH];
          await router.connect(trader).swapExactTokensForTokens(units(2000 + rnd() * 8000, "tDAI"), 0, path, trader.address, now + 3600);
          swaps++;
        } catch { now -= 5; }
      }
    }
    console.log(`  ${swaps} swaps generated`);

    // ---- arbitrage pass: make all pools agree with the USD prices implied by the anchor (X/tUSDC) pools,
    // so the demo does not start with cross-pool price gaps (which would look like fake "price improvement").
    const factory = await ethers.getContractAt("DexFactory", dep.contracts.factory);
    const human = async (a: string, b: string) => {
      const pair = await ethers.getContractAt("DexPair", await factory.getPair(addr[a], addr[b]));
      const [r0, r1] = await pair.getReserves();
      const t0 = (await pair.token0()).toLowerCase();
      const [ra, rb] = t0 === addr[a].toLowerCase() ? [r0, r1] : [r1, r0];
      return [Number(ethers.formatUnits(ra, dec[a])), Number(ethers.formatUnits(rb, dec[b]))] as const;
    };
    const usd: Record<string, number> = { tUSDC: 1, tUSDT: 1, tDAI: 1 };
    for (const sym of ["WETH", "tWBTC", "tLINK"]) { const [ra, rb] = await human(sym, "tUSDC"); usd[sym] = rb / ra; }
    const anchors = new Set(["WETH/tUSDC", "tWBTC/tUSDC", "tLINK/tUSDC", "NOVA/tUSDC"]); // NOVA: its own pool defines its price
    let fixes = 0;
    for (const [a, b] of POOLS) {
      if (anchors.has(`${a}/${b}`)) continue;
      const [ra, rb] = await human(a, b);
      const p = usd[a] / usd[b]; // target: b per a
      const k = ra * rb;
      const ra2 = Math.sqrt(k / p), rb2 = k / ra2;
      const [inSym, outSym, amt] = rb2 > rb ? [b, a, (rb2 - rb) / 0.997] : [a, b, (ra2 - ra) / 0.997];
      if (amt <= 0) continue;
      const need = ethers.parseUnits(amt.toFixed(Math.min(dec[inSym], 8)), dec[inSym]);
      if (inSym === "WETH") {
        const bal = await weth.balanceOf(deployer.address);
        if (bal < need) await (await weth.deposit({ value: need - bal + 1n })).wait();
      }
      await bump(now + 5); now += 5;
      await (await router.swapExactTokensForTokens(need, 0, [addr[inSym], addr[outSym]], deployer.address, now + 3600)).wait();
      fixes++;
    }
    console.log(`  rebalanced ${fixes} pools against anchor prices (ETH $${usd.WETH.toFixed(0)}, BTC $${usd.tWBTC.toFixed(0)}, LINK $${usd.tLINK.toFixed(2)})`);
  } else {
    // testnet: a few real swaps so the history is not empty
    const pairs = POOLS.filter(([a, b]) => a !== "WETH" && b !== "WETH");
    for (const [a, b, usd] of pairs.slice(0, 4)) {
      await (await router.swapExactTokensForTokens(units(usd * 0.002, a), 0, [addr[a], addr[b]], deployer.address, deadline() + 3600 * 24)).wait();
    }
  }

  // ---- farms: register LP pools (and NOVA single-asset staking) once the pairs exist
  if (dep.contracts.farm) {
    const farm = await ethers.getContractAt("LpFarm", dep.contracts.farm);
    const factory = await ethers.getContractAt("DexFactory", dep.contracts.factory);
    let n = 0;
    for (const [a, b, alloc] of FARM_POOLS) {
      if (!addr[a] || !addr[b]) continue;
      const pair = await factory.getPair(addr[a], addr[b]);
      if (pair === ethers.ZeroAddress) continue;
      await (await farm.addPool(pair, alloc)).wait(); n++;
    }
    if (addr.NOVA) { await (await farm.addPool(addr.NOVA, FARM_STAKE_NOVA_ALLOC)).wait(); n++; }
    console.log(`  farm: ${n} pools registered`);
  }

  dep.seeded = true;
  fs.writeFileSync(file, JSON.stringify(dep, null, 2));
  console.log("Seed complete.");
}

main().catch((e) => { console.error(e); process.exit(1); });
