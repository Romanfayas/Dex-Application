import { expect } from "chai";
import { ethers } from "hardhat";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";

const e = (n: string | number, d = 18) => ethers.parseUnits(String(n), d);
const DAY = 86400;

describe("TokenLaunchpad", () => {
  let creator: HardhatEthersSigner, buyer: HardhatEthersSigner, other: HardhatEthersSigner;
  let weth: any, factory: any, router: any, pad: any;

  beforeEach(async () => {
    [creator, buyer, other] = await ethers.getSigners();
    weth = await (await ethers.getContractFactory("WETH9")).deploy();
    factory = await (await ethers.getContractFactory("DexFactory")).deploy();
    router = await (await ethers.getContractFactory("DexRouter")).deploy(await factory.getAddress(), await weth.getAddress());
    pad = await (await ethers.getContractFactory("TokenLaunchpad")).deploy(await router.getAddress());
  });

  async function launch(opts: { name?: string; symbol?: string; supply?: bigint; bps?: number; lock?: number; eth?: string; from?: HardhatEthersSigner } = {}) {
    const tx = await pad.connect(opts.from ?? creator).launch(opts.name ?? "Moon Coin", opts.symbol ?? "MOON", opts.supply ?? e(1_000_000), opts.bps ?? 8000, opts.lock ?? 30 * DAY, { value: e(opts.eth ?? "2") });
    const r = await tx.wait();
    const ev = r.logs.map((l: any) => { try { return pad.interface.parseLog(l); } catch { return null; } }).find((x: any) => x?.name === "TokenLaunched");
    return { ev: ev!.args, tx };
  }

  it("deploys a fixed-supply token, funds the pool, gives the rest to the creator and locks the LP", async () => {
    const { ev } = await launch();
    const token = await ethers.getContractAt("LaunchToken", ev.token);
    expect(await token.name()).to.equal("Moon Coin");
    expect(await token.symbol()).to.equal("MOON");
    expect(await token.decimals()).to.equal(18);
    expect(await token.totalSupply()).to.equal(e(1_000_000));
    // 80% in the pool, 20% to the creator, nothing stuck in the launchpad
    expect(await token.balanceOf(creator.address)).to.equal(e(200_000));
    expect(await token.balanceOf(await pad.getAddress())).to.equal(0);
    const pair = await ethers.getContractAt("DexPair", ev.pair);
    expect(ev.pair).to.equal(await factory.getPair(ev.token, await weth.getAddress()));
    expect(await token.balanceOf(ev.pair)).to.equal(e(800_000));
    expect(await weth.balanceOf(ev.pair)).to.equal(e(2));
    // LP tokens sit in the launchpad, none with the creator
    expect(await pair.balanceOf(await pad.getAddress())).to.equal(ev.lpLocked);
    expect(await pair.balanceOf(creator.address)).to.equal(0);
    const lock = await pad.locks(ev.lockId);
    expect(lock.owner).to.equal(creator.address);
    expect(lock.amount).to.equal(ev.lpLocked);
    expect(lock.unlockTime).to.equal(ev.unlockTime);
    expect(await ethers.provider.getBalance(await pad.getAddress())).to.equal(0);   // no ETH retained
  });

  it("the token has no owner, mint or admin functions", async () => {
    const { ev } = await launch();
    const token = await ethers.getContractAt("LaunchToken", ev.token);
    const fns = token.interface.fragments.filter((f: any) => f.type === "function").map((f: any) => f.name);
    for (const bad of ["mint", "owner", "burn", "pause", "setFee", "blacklist", "transferOwnership"]) expect(fns).to.not.include(bad);
  });

  it("the new pool is tradable and priced by the ETH:token ratio", async () => {
    const { ev } = await launch({ eth: "4", supply: e(1_000_000), bps: 8000 });   // 800k tokens vs 4 ETH -> 0.000005 ETH each
    const token = await ethers.getContractAt("LaunchToken", ev.token);
    await token.connect(creator).transfer(buyer.address, e(1000));
    await token.connect(buyer).approve(await router.getAddress(), ethers.MaxUint256);
    const before = await ethers.provider.getBalance(buyer.address);
    await router.connect(buyer).swapExactTokensForETH(e(1000), 0, [ev.token, await weth.getAddress()], buyer.address, (await time.latest()) + 600);
    const got = (await ethers.provider.getBalance(buyer.address)) - before;
    expect(got).to.be.greaterThan(e("0.0049") - e("0.0001")).and.lessThan(e("0.005"));   // ~1000 * 0.000005 less fee/impact/gas
  });

  it("the creator cannot take liquidity before the lock expires", async () => {
    const { ev } = await launch({ lock: 10 * DAY });
    await expect(pad.connect(creator).unlock(ev.lockId)).to.be.revertedWith("LAUNCH: LOCKED");
    await time.increase(10 * DAY - 120);
    await expect(pad.connect(creator).unlock(ev.lockId)).to.be.revertedWith("LAUNCH: LOCKED");
    await time.increase(180);
    const pair = await ethers.getContractAt("DexPair", ev.pair);
    await expect(pad.connect(creator).unlock(ev.lockId)).to.emit(pad, "LiquidityUnlocked").withArgs(ev.lockId, creator.address, ev.lpLocked);
    expect(await pair.balanceOf(creator.address)).to.equal(ev.lpLocked);
    await expect(pad.connect(creator).unlock(ev.lockId)).to.be.revertedWith("LAUNCH: WITHDRAWN");
  });

  it("only the lock owner can unlock or extend, and a lock can only get longer", async () => {
    const { ev } = await launch({ lock: 10 * DAY });
    await time.increase(11 * DAY);
    await expect(pad.connect(other).unlock(ev.lockId)).to.be.revertedWith("LAUNCH: NOT_OWNER");
    await expect(pad.connect(other).extendLock(ev.lockId, ev.unlockTime + 1000n)).to.be.revertedWith("LAUNCH: NOT_OWNER");
    await expect(pad.connect(creator).extendLock(ev.lockId, ev.unlockTime - 1n)).to.be.revertedWith("LAUNCH: NOT_LONGER");
    const newT = BigInt(await time.latest()) + BigInt(60 * DAY);
    await expect(pad.connect(creator).extendLock(ev.lockId, newT)).to.emit(pad, "LockExtended").withArgs(ev.lockId, newT);
    await expect(pad.connect(creator).unlock(ev.lockId)).to.be.revertedWith("LAUNCH: LOCKED");   // extension restarted the wait
  });

  it("rejects bad parameters", async () => {
    const call = (name: string, symbol: string, supply: bigint, bps: number, lock: number, eth = "1") =>
      pad.launch(name, symbol, supply, bps, lock, { value: e(eth) });
    await expect(call("", "X", e(1e6), 8000, 30 * DAY)).to.be.revertedWith("LAUNCH: NAME");
    await expect(call("a".repeat(41), "X", e(1e6), 8000, 30 * DAY)).to.be.revertedWith("LAUNCH: NAME");
    await expect(call("N", "", e(1e6), 8000, 30 * DAY)).to.be.revertedWith("LAUNCH: SYMBOL");
    await expect(call("N", "ABCDEFGHIJKL", e(1e6), 8000, 30 * DAY)).to.be.revertedWith("LAUNCH: SYMBOL");
    await expect(call("N", "X", e(10), 8000, 30 * DAY)).to.be.revertedWith("LAUNCH: SUPPLY");
    await expect(call("N", "X", e(2e12), 8000, 30 * DAY)).to.be.revertedWith("LAUNCH: SUPPLY");
    await expect(call("N", "X", e(1e6), 4999, 30 * DAY)).to.be.revertedWith("LAUNCH: LIQUIDITY_BPS");
    await expect(call("N", "X", e(1e6), 10001, 30 * DAY)).to.be.revertedWith("LAUNCH: LIQUIDITY_BPS");
    await expect(call("N", "X", e(1e6), 8000, DAY - 1)).to.be.revertedWith("LAUNCH: LOCK");
    await expect(call("N", "X", e(1e6), 8000, 3651 * DAY)).to.be.revertedWith("LAUNCH: LOCK");
    await expect(pad.launch("N", "X", e(1e6), 8000, 30 * DAY, { value: 1000 })).to.be.revertedWith("LAUNCH: ETH");
  });

  it("100% liquidity leaves the creator with no tokens; two launches get independent locks and pools", async () => {
    const a = await launch({ bps: 10_000, symbol: "AAA" });
    const b = await launch({ symbol: "BBB", from: other });
    const tA = await ethers.getContractAt("LaunchToken", a.ev.token);
    expect(await tA.balanceOf(creator.address)).to.equal(0);
    expect(a.ev.lockId).to.equal(0); expect(b.ev.lockId).to.equal(1);
    expect(a.ev.pair).to.not.equal(b.ev.pair);
    expect((await pad.locks(1)).owner).to.equal(other.address);
  });
});
