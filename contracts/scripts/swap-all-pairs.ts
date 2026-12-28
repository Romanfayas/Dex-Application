// Verifies a deployed network end to end: for EVERY ordered token pair, asks the swap API for a route + calldata,
// sends it from the deployer wallet, and compares what really arrived with the quote. Tiny amounts (~$0.10 each).
//   API_URL=http://localhost:4110 DEPLOYER_PRIVATE_KEY=... npx hardhat run scripts/swap-all-pairs.ts --network bsc-testnet
import { ethers, network } from "hardhat";
import * as fs from "fs";
import * as path from "path";
import { networkInfo } from "../../packages/networks/src";

const API = process.env.API_URL ?? "http://localhost:4110";
const ERC20 = ["function balanceOf(address) view returns (uint256)", "function mint(address,uint256)"];
// every call names its chain: one API serves all networks, and a call without one gets the default chain
const get = async (u: string) => { const r = await fetch(API + (u.includes("chain=") ? u : `${u}${u.includes("?") ? "&" : "?"}chain=${process.env.DEPLOY_NAME ?? network.name}`)); const j: any = await r.json(); if (!r.ok) throw new Error(`${u}: ${j?.error?.message ?? r.status}`); return j; };

async function main() {
  const [me] = await ethers.getSigners();
  const info = networkInfo(process.env.DEPLOY_NAME ?? network.name);
  const dep = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "deployments", `${info.id}.json`), "utf8"));
  const list: any[] = (await get("/v1/tokens")); const tokens: any[] = Array.isArray(list) ? list : (list as any).tokens;
  const W = info.wrapped.symbol;
  const only = process.env.ONLY?.split(",");                       // optional: restrict to some symbols
  const set = tokens.filter((t) => !only || only.includes(t.symbol));
  const usd = 0.10;
  const c: Record<string, any> = {};
  for (const t of set) c[t.symbol] = new ethers.Contract(t.address, ERC20, me);

  // working capital: mint every test token (owner only) so each can be the "in" side
  for (const t of set.filter((x) => x.symbol !== W)) {
    await (await c[t.symbol].mint(me.address, ethers.parseUnits((20 / t.priceUsd).toFixed(Math.min(t.decimals, 8)), t.decimals))).wait();
    const a = new ethers.Contract(t.address, ["function approve(address,uint256)"], me);
    await (await a.approve(dep.contracts.router, ethers.MaxUint256)).wait();
  }

  const rows: string[] = []; let ok = 0, bad = 0;
  for (const a of set) for (const b of set) {
    if (a.symbol === b.symbol) continue;
    const amountIn = ethers.parseUnits((usd / a.priceUsd).toFixed(Math.min(a.decimals, 8)), a.decimals);
    const label = `${a.symbol} -> ${b.symbol}`;
    try {
      const isNativeIn = a.symbol === W;                                // spend the native coin for the wrapped pair
      const q = await get(`/v1/swap?tokenIn=${isNativeIn ? info.native.symbol : a.address}&tokenOut=${b.address}&amountIn=${amountIn}&recipient=${me.address}&account=${me.address}&slippageBps=1000&chain=${network.name}`);
      if (q.approval?.needed) await (await me.sendTransaction({ to: q.approval.tx.to, data: q.approval.tx.data })).wait();
      const before: bigint = await c[b.symbol].balanceOf(me.address);
      const rc = await (await me.sendTransaction({ to: q.tx.to, data: q.tx.data, value: q.tx.value })).wait();
      const got: bigint = (await c[b.symbol].balanceOf(me.address)) - before;
      const quoted = BigInt(q.quote.amountOut);
      const fine = rc!.status === 1 && got >= BigInt(q.quote.minAmountOut) && got > 0n;
      fine ? ok++ : bad++;
      rows.push(`${fine ? "OK  " : "FAIL"} ${label.padEnd(16)} via ${q.quote.symbols.join(">").padEnd(22)} quoted ${quoted} got ${got}  ${rc!.hash}`);
    } catch (e: any) { bad++; rows.push(`FAIL ${label.padEnd(16)} ${String(e.shortMessage ?? e.message).slice(0, 90)}`); }
    console.log(rows[rows.length - 1]);
  }
  console.log(`\n${ok} swaps ok, ${bad} failed (${set.length} tokens, ${set.length * (set.length - 1)} ordered pairs)`);
  if (bad) process.exit(1);
}
main().catch((e) => { console.error(e); process.exit(1); });
