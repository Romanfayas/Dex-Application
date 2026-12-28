// Moves every pool back to the REAL market price. Test pools drift as people trade and real prices move, so this
// fetches live prices and, for each pool whose two tokens both have a market price, trades from the deployer wallet
// (test tokens are minted as needed) until the pool's rate equals the market rate.
//   DEPLOYER_PRIVATE_KEY=... npx hardhat run scripts/sync-prices.ts --network bsc-testnet
// Pools holding the real wrapped coin (backed by scarce testnet coin, cannot be minted) are corrected only in the direction
// that needs a mintable token: if the wrapped coin is too cheap, the other token is sold into the pool; if it is too dear
// the pool is left alone (it would take wrapped coin the wallet does not hold).
import { ethers, network } from "hardhat";
import * as fs from "fs";
import * as path from "path";
import { networkInfo, fetchMarketPrices } from "../../packages/networks/src";

const THRESHOLD = Number(process.env.SYNC_THRESHOLD ?? 0.003);   // only trade when a pool is more than 0.3% off
const sqrt = (v: bigint) => { if (v < 2n) return v; let x = v, y = (x + 1n) / 2n; while (y < x) { x = y; y = (x + v / x) / 2n; } return x; };

async function main() {
  const [me] = await ethers.getSigners();
  const info = networkInfo(process.env.DEPLOY_NAME ?? network.name);
  const dep = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "deployments", `${info.id}.json`), "utf8"));
  const live = await fetchMarketPrices();
  console.log(`Market prices from ${live.source}`);
  const bySym: Record<string, any> = {}, byAddr: Record<string, any> = {};
  for (const t of dep.tokens) { bySym[t.symbol] = t; byAddr[t.address.toLowerCase()] = t; }
  const price = (s: string) => live.prices[s];
  const factory = await ethers.getContractAt("DexFactory", dep.contracts.factory, me);
  const router = await ethers.getContractAt("DexRouter", dep.contracts.router, me);
  const n = Number(await factory.allPairsLength());
  let moved = 0, ok = 0, skipped = 0;
  for (let i = 0; i < n; i++) {
    const pairAddr = await factory.allPairs(i);
    const pair = await ethers.getContractAt("DexPair", pairAddr, me);
    const [a, b] = [(await pair.token0()).toLowerCase(), (await pair.token1()).toLowerCase()];
    const A = byAddr[a], B = byAddr[b];
    if (!A || !B || !price(A.symbol) || !price(B.symbol)) { skipped++; console.log(`  ${(A?.symbol ?? a)}/${(B?.symbol ?? b)} skipped (wrapped coin or no market price)`); continue; }
    const [r0, r1] = await pair.getReserves();
    if (r0 === 0n || r1 === 0n) { skipped++; continue; }
    // rate = how many B you get for one A, in raw units; market rate adjusts for the tokens' decimals
    const cur = (Number(r1) / 10 ** B.decimals) / (Number(r0) / 10 ** A.decimals);
    const target = price(A.symbol) / price(B.symbol);
    const dev = cur / target - 1;
    const label = `${A.symbol}/${B.symbol}`.padEnd(14);
    if (Math.abs(dev) <= THRESHOLD) { ok++; console.log(`  ${label} ${(dev * 100).toFixed(3)}% off - fine`); continue; }
    // constant product k = r0*r1; move to reserves with rate `target` (in raw units)
    const rawTarget = target * 10 ** (B.decimals - A.decimals);
    const SCALE = 10n ** 30n;                                    // fixed-point: rates like 7.7e-12 (18-dec vs 6-dec tokens) need many digits
    const t = BigInt(Math.round(rawTarget * 1e30));              // B-per-A, scaled
    const k = r0 * r1;
    const newR0 = sqrt((k * SCALE) / t), newR1 = sqrt((k * t) / SCALE);
    // B too expensive vs A (cur > target) => sell A into the pool; B too cheap => sell B into the pool
    const sellA = cur > target;
    const need = sellA ? ((newR0 > r0 ? newR0 - r0 : 0n) * 1000n) / 997n : ((newR1 > r1 ? newR1 - r1 : 0n) * 1000n) / 997n;
    if (need === 0n) { skipped++; console.log(`  ${label} ${(dev * 100).toFixed(2)}% off but nothing to trade (cur ${cur}, target ${target})`); continue; }
    const tokIn = sellA ? A : B, tokOut = sellA ? B : A;
    if (!tokIn.isTest) { skipped++; console.log(`  ${label} ${(dev * 100).toFixed(2)}% off - needs ${tokIn.symbol} to correct, which cannot be minted (left as is)`); continue; }
    const c = await ethers.getContractAt("TestToken", tokIn.address, me);
    await (await c.mint(me.address, need)).wait();
    await (await c.approve(dep.contracts.router, ethers.MaxUint256)).wait();
    await (await router.swapExactTokensForTokens(need, 0, [tokIn.address, tokOut.address], me.address, ((await ethers.provider.getBlock("latest"))!.timestamp) + 600)).wait();
    moved++;
    console.log(`  ${label} ${(dev * 100).toFixed(2)}% off -> traded ${ethers.formatUnits(need, tokIn.decimals)} ${tokIn.symbol}`);
  }
  console.log(`Done: ${moved} pools moved to market, ${ok} already within ${THRESHOLD * 100}%, ${skipped} skipped (wrapped-coin or empty).`);
}
main().catch((e) => { console.error(e); process.exit(1); });
