import { expect } from "chai";
import { ethers } from "hardhat";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";

const e = (n: string | number, d = 18) => ethers.parseUnits(String(n), d);
const HOUR = 3600;

describe("DcaVault", () => {
  let owner: HardhatEthersSigner, maker: HardhatEthersSigner, keeper: HardhatEthersSigner, other: HardhatEthersSigner;
  let weth: any, factory: any, router: any, vault: any, usdc: any, dai: any;
  let A: Record<string, string>;

  beforeEach(async () => {
    [owner, maker, keeper, other] = await ethers.getSigners();
    weth = await (await ethers.getContractFactory("WETH9")).deploy();
    factory = await (await ethers.getContractFactory("DexFactory")).deploy();
    router = await (await ethers.getContractFactory("DexRouter")).deploy(await factory.getAddress(), await weth.getAddress());
    vault = await (await ethers.getContractFactory("DcaVault")).deploy(await router.getAddress());
    const T = await ethers.getContractFactory("TestToken");
    usdc = await T.deploy("USDC", "tUSDC", 6, owner.address);
    dai = await T.deploy("DAI", "tDAI", 18, owner.address);
    A = { weth: await weth.getAddress(), usdc: await usdc.getAddress(), dai: await dai.getAddress(), vault: await vault.getAddress(), router: await router.getAddress() };
    for (const [t, d] of [[usdc, 6], [dai, 18]] as const) {
      for (const u of [owner, maker]) await t.mint(u.address, e(10_000_000, d));
      for (const u of [owner, maker]) { await t.connect(u).approve(A.router, ethers.MaxUint256); await t.connect(u).approve(A.vault, ethers.MaxUint256); }
    }
    const dl = (await time.latest()) + 3600;
    await router.addLiquidityETH(A.usdc, e(300_000, 6), 0, 0, owner.address, dl, { value: e(100) });
    await router.addLiquidity(A.dai, A.usdc, e(1_000_000), e(1_000_000, 6), 0, 0, owner.address, dl);
  });

  /** buy DAI with 100 USDC, 4 times, every hour; floor 90 DAI per cycle */
  async function plan(cycles = 4, interval = HOUR, minOut = e(90)) {
    await vault.connect(maker).createPlan(A.usdc, A.dai, e(100, 6), cycles, interval, minOut, false);
    return (await vault.nextId()) - 1n;
  }

  it("escrows amountPerCycle x cycles and emits PlanCreated", async () => {
    const before = await usdc.balanceOf(maker.address);
    await expect(vault.connect(maker).createPlan(A.usdc, A.dai, e(100, 6), 4, HOUR, e(90), false))
      .to.emit(vault, "PlanCreated").withArgs(1n, maker.address, A.usdc, A.dai, e(100, 6), 4, HOUR, e(90), false, false);
    expect(before - (await usdc.balanceOf(maker.address))).to.equal(e(400, 6));
    expect(await usdc.balanceOf(A.vault)).to.equal(e(400, 6));
    const p = await vault.plans(1);
    expect(p.status).to.equal(1n); expect(p.cyclesLeft).to.equal(4n);
  });

  it("runs the first cycle immediately, then only when the interval has passed", async () => {
    const id = await plan();
    const dai0 = await dai.balanceOf(maker.address);
    await vault.connect(keeper).execute(id, [A.usdc, A.dai]);
    expect((await dai.balanceOf(maker.address)) - dai0).to.be.gte(e(90));
    expect((await vault.plans(id)).cyclesLeft).to.equal(3n);
    await expect(vault.connect(keeper).execute(id, [A.usdc, A.dai])).to.be.revertedWith("DCA: NOT_DUE");
    await time.increase(HOUR - 5);
    await expect(vault.connect(keeper).execute(id, [A.usdc, A.dai])).to.be.revertedWith("DCA: NOT_DUE");
    await time.increase(10);
    await vault.connect(keeper).execute(id, [A.usdc, A.dai]);
    expect((await vault.plans(id)).cyclesLeft).to.equal(2n);
  });

  it("maker gets all output each cycle; the keeper gets nothing", async () => {
    const id = await plan();
    const expected = (await router.getAmountsOut(e(100, 6), [A.usdc, A.dai]))[1];
    const m0 = await dai.balanceOf(maker.address), k0 = await dai.balanceOf(keeper.address), ku0 = await usdc.balanceOf(keeper.address);
    await expect(vault.connect(keeper).execute(id, [A.usdc, A.dai])).to.emit(vault, "PlanExecuted");
    expect((await dai.balanceOf(maker.address)) - m0).to.equal(expected);
    expect(await dai.balanceOf(keeper.address)).to.equal(k0);
    expect(await usdc.balanceOf(keeper.address)).to.equal(ku0);
  });

  it("completes after the last cycle; the vault holds nothing and cannot run again", async () => {
    const id = await plan(3);
    for (let i = 0; i < 3; i++) { await vault.connect(keeper).execute(id, [A.usdc, A.dai]); await time.increase(HOUR + 1); }
    expect((await vault.plans(id)).status).to.equal(2n);
    expect(await usdc.balanceOf(A.vault)).to.equal(0n);
    await expect(vault.connect(keeper).execute(id, [A.usdc, A.dai])).to.be.revertedWith("DCA: NOT_ACTIVE");
    await expect(vault.connect(maker).cancel(id)).to.be.revertedWith("DCA: NOT_ACTIVE");
  });

  it("emits PlanCompleted exactly on the final cycle", async () => {
    const id = await plan(2);
    await expect(vault.connect(keeper).execute(id, [A.usdc, A.dai])).to.not.emit(vault, "PlanCompleted");
    await time.increase(HOUR + 1);
    await expect(vault.connect(keeper).execute(id, [A.usdc, A.dai])).to.emit(vault, "PlanCompleted").withArgs(id);
  });

  it("cancel refunds only the unexecuted remainder; only the maker can cancel", async () => {
    const id = await plan(4);
    await vault.connect(keeper).execute(id, [A.usdc, A.dai]);
    await expect(vault.connect(other).cancel(id)).to.be.revertedWith("DCA: NOT_MAKER");
    const before = await usdc.balanceOf(maker.address);
    await expect(vault.connect(maker).cancel(id)).to.emit(vault, "PlanCancelled").withArgs(id, e(300, 6));
    expect((await usdc.balanceOf(maker.address)) - before).to.equal(e(300, 6));
    expect(await usdc.balanceOf(A.vault)).to.equal(0n);
    await time.increase(HOUR + 1);
    await expect(vault.connect(keeper).execute(id, [A.usdc, A.dai])).to.be.revertedWith("DCA: NOT_ACTIVE");
  });

  it("enforces the maker's price floor and leaves the plan untouched when it is not met", async () => {
    const id = await plan(4, HOUR, e(150)); // wants 150 DAI for 100 USDC: impossible
    await expect(vault.connect(keeper).execute(id, [A.usdc, A.dai])).to.be.revertedWith("DexRouter: INSUFFICIENT_OUTPUT_AMOUNT");
    const p = await vault.plans(id);
    expect(p.cyclesLeft).to.equal(4n); expect(p.status).to.equal(1n);
    expect(await usdc.balanceOf(A.vault)).to.equal(e(400, 6));
  });

  it("rejects bad paths", async () => {
    const id = await plan();
    await expect(vault.connect(keeper).execute(id, [A.dai, A.usdc])).to.be.revertedWith("DCA: BAD_PATH");
    await expect(vault.connect(keeper).execute(id, [A.usdc])).to.be.revertedWith("DCA: BAD_PATH_LENGTH");
  });

  it("buys ETH natively: output arrives as ETH", async () => {
    await vault.connect(maker).createPlan(A.usdc, A.weth, e(300, 6), 2, HOUR, e("0.05"), true);
    const id = (await vault.nextId()) - 1n;
    const before = await ethers.provider.getBalance(maker.address);
    await vault.connect(keeper).execute(id, [A.usdc, A.weth]);
    expect((await ethers.provider.getBalance(maker.address)) - before).to.be.gte(e("0.05"));
    expect(await weth.balanceOf(maker.address)).to.equal(0n);
  });

  it("pays with ETH: wraps once, splits per cycle, refunds the rest in ETH", async () => {
    await vault.connect(maker).createPlanETH(A.usdc, 4, HOUR, e(100, 6), false, { value: e(2) }); // 0.5 ETH per cycle
    const id = (await vault.nextId()) - 1n;
    expect(await weth.balanceOf(A.vault)).to.equal(e(2));
    const u0 = await usdc.balanceOf(maker.address);
    await vault.connect(keeper).execute(id, [A.weth, A.usdc]);
    expect((await usdc.balanceOf(maker.address)) - u0).to.be.gte(e(1400, 6)); // 0.5 ETH ~ 1.49k USDC
    const eth0 = await ethers.provider.getBalance(maker.address);
    const tx = await vault.connect(maker).cancel(id);
    const r = await tx.wait();
    expect((await ethers.provider.getBalance(maker.address)) - eth0 + r!.gasUsed * r!.gasPrice).to.equal(e("1.5"));
    expect(await weth.balanceOf(A.vault)).to.equal(0n);
  });

  it("validates inputs", async () => {
    const c = (a: any[]) => vault.connect(maker).createPlan(...a);
    await expect(c([A.usdc, A.usdc, e(1, 6), 2, HOUR, e(1), false])).to.be.revertedWith("DCA: SAME_TOKEN");
    await expect(c([A.usdc, A.dai, 0, 2, HOUR, e(1), false])).to.be.revertedWith("DCA: BAD_AMOUNT");
    await expect(c([A.usdc, A.dai, e(1, 6), 2, HOUR, 0, false])).to.be.revertedWith("DCA: BAD_MIN_OUT");
    await expect(c([A.usdc, A.dai, e(1, 6), 0, HOUR, e(1), false])).to.be.revertedWith("DCA: BAD_CYCLES");
    await expect(c([A.usdc, A.dai, e(1, 6), 366, HOUR, e(1), false])).to.be.revertedWith("DCA: BAD_CYCLES");
    await expect(c([A.usdc, A.dai, e(1, 6), 2, 59, e(1), false])).to.be.revertedWith("DCA: BAD_INTERVAL");
    await expect(c([A.usdc, A.dai, e(1, 6), 2, HOUR, e(1), true])).to.be.revertedWith("DCA: NATIVE_OUT_NEEDS_WETH");
    await expect(vault.connect(maker).createPlanETH(A.usdc, 3, HOUR, e(1, 6), false, { value: 10 })).to.be.revertedWith("DCA: VALUE_NOT_DIVISIBLE");
  });

  it("independent plans do not interfere", async () => {
    const a = await plan(2), b = await plan(2);
    await vault.connect(keeper).execute(a, [A.usdc, A.dai]);
    expect((await vault.plans(a)).cyclesLeft).to.equal(1n);
    expect((await vault.plans(b)).cyclesLeft).to.equal(2n);
    await vault.connect(maker).cancel(b);
    expect(await usdc.balanceOf(A.vault)).to.equal(e(100, 6)); // a's last cycle only
  });
});
