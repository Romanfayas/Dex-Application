import { expect } from "chai";
import { ethers } from "hardhat";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";

const e = (n: string | number, d = 18) => ethers.parseUnits(String(n), d);
const RATE = e(1); // 1 NOVA per second

describe("LpFarm", () => {
  let owner: HardhatEthersSigner, alice: HardhatEthersSigner, bob: HardhatEthersSigner;
  let nova: any, lpA: any, lpB: any, farm: any;
  const F = () => farm.getAddress();

  /** mine a block exactly `s` seconds after the latest one */
  async function at(s: number) { await time.setNextBlockTimestamp((await time.latest()) + s); }

  beforeEach(async () => {
    [owner, alice, bob] = await ethers.getSigners();
    const T = await ethers.getContractFactory("TestToken");
    nova = await T.deploy("Nova", "NOVA", 18, owner.address);
    lpA = await T.deploy("LP A", "LPA", 18, owner.address);
    lpB = await T.deploy("LP B", "LPB", 18, owner.address);
    farm = await (await ethers.getContractFactory("LpFarm")).deploy(await nova.getAddress(), RATE, owner.address);
    await nova.mint(await F(), e(1_000_000));
    for (const u of [alice, bob]) {
      for (const t of [lpA, lpB, nova]) { await t.mint(u.address, e(10_000)); await t.connect(u).approve(await F(), ethers.MaxUint256); }
    }
    await farm.addPool(await lpA.getAddress(), 30);
    await farm.addPool(await lpB.getAddress(), 10);
  });

  it("rewards = rate x time x pool share (single staker takes the whole pool share)", async () => {
    await farm.connect(alice).deposit(0, e(100));
    await at(100); await ethers.provider.send("evm_mine", []);
    // pool 0 has 30/40 of the emission
    const pending = await farm.pendingReward(0, alice.address);
    expect(pending).to.be.closeTo(e(100) * 30n / 40n, e("1.5"));
  });

  it("two stakers split a pool proportionally to their stake", async () => {
    await farm.connect(alice).deposit(0, e(100));
    await farm.connect(bob).deposit(0, e(300));
    await at(1000); await ethers.provider.send("evm_mine", []);
    const a = await farm.pendingReward(0, alice.address), b = await farm.pendingReward(0, bob.address);
    expect(b).to.be.closeTo(a * 3n, e(5));   // alice earns alone for the 1-2 blocks before bob joins
    expect(a + b).to.be.closeTo(e(1000) * 30n / 40n, e(4));
  });

  it("harvest pays the pending amount and resets it", async () => {
    await farm.connect(alice).deposit(0, e(100));
    await at(500);
    const before = await nova.balanceOf(alice.address);
    await expect(farm.connect(alice).harvest(0)).to.emit(farm, "Harvest");
    const got = (await nova.balanceOf(alice.address)) - before;
    expect(got).to.be.closeTo(e(500) * 30n / 40n, e(2));
    expect(await farm.pendingReward(0, alice.address)).to.be.lt(e(1));
  });

  it("withdraw returns the stake and the rewards in one transaction", async () => {
    await farm.connect(alice).deposit(1, e(50));
    await at(200);
    const lp0 = await lpB.balanceOf(alice.address), n0 = await nova.balanceOf(alice.address);
    await farm.connect(alice).withdraw(1, e(50));
    expect((await lpB.balanceOf(alice.address)) - lp0).to.equal(e(50));
    expect((await nova.balanceOf(alice.address)) - n0).to.be.closeTo(e(200) * 10n / 40n, e(2));
    expect((await farm.userInfo(1, alice.address)).amount).to.equal(0n);
  });

  it("a late joiner earns nothing for the time before they staked", async () => {
    await farm.connect(alice).deposit(0, e(100));
    await at(1000);
    await farm.connect(bob).deposit(0, e(100));
    expect(await farm.pendingReward(0, bob.address)).to.equal(0n);
    await at(100); await ethers.provider.send("evm_mine", []);
    // last 100s: 50/50 split of 100 * 0.75
    expect(await farm.pendingReward(0, bob.address)).to.be.closeTo(e(100) * 3n / 4n / 2n, e("1.5"));
  });

  it("pools with nobody staked do not accrue rewards (no retroactive windfall)", async () => {
    await at(10_000);
    await farm.connect(alice).deposit(1, e(1));
    expect(await farm.pendingReward(1, alice.address)).to.equal(0n);
  });

  it("changing allocation or rate applies from that moment on", async () => {
    await farm.connect(alice).deposit(0, e(100));
    await at(100);
    await farm.setRewardPerSecond(e(2));
    await at(100); await ethers.provider.send("evm_mine", []);
    // 100s at 1/s + 100s at 2/s, times 3/4
    expect(await farm.pendingReward(0, alice.address)).to.be.closeTo(e(300) * 3n / 4n, e(3));
  });

  it("emergencyWithdraw returns the stake and forfeits rewards", async () => {
    await farm.connect(alice).deposit(0, e(100));
    await at(300);
    const lp0 = await lpA.balanceOf(alice.address), n0 = await nova.balanceOf(alice.address);
    await expect(farm.connect(alice).emergencyWithdraw(0)).to.emit(farm, "EmergencyWithdraw").withArgs(alice.address, 0n, e(100));
    expect((await lpA.balanceOf(alice.address)) - lp0).to.equal(e(100));
    expect(await nova.balanceOf(alice.address)).to.equal(n0);
    expect(await farm.pendingReward(0, alice.address)).to.equal(0n);
  });

  it("only the owner can add pools / change settings; duplicates are rejected", async () => {
    await expect(farm.connect(alice).addPool(await nova.getAddress(), 10)).to.be.revertedWithCustomError(farm, "OwnableUnauthorizedAccount");
    await expect(farm.connect(alice).setAllocPoint(0, 1)).to.be.revertedWithCustomError(farm, "OwnableUnauthorizedAccount");
    await expect(farm.connect(alice).setRewardPerSecond(1)).to.be.revertedWithCustomError(farm, "OwnableUnauthorizedAccount");
    await expect(farm.addPool(await lpA.getAddress(), 5)).to.be.revertedWith("FARM: POOL_EXISTS");
  });

  it("cannot withdraw more than staked", async () => {
    await farm.connect(alice).deposit(0, e(10));
    await expect(farm.connect(alice).withdraw(0, e(11))).to.be.revertedWith("FARM: INSUFFICIENT_STAKE");
    await expect(farm.connect(bob).withdraw(0, 1)).to.be.revertedWith("FARM: INSUFFICIENT_STAKE");
  });

  it("an underfunded farm pays what it has and never reverts stakers' exits", async () => {
    const poor = await (await ethers.getContractFactory("LpFarm")).deploy(await nova.getAddress(), RATE, owner.address);
    await poor.addPool(await lpA.getAddress(), 1);
    await nova.mint(await poor.getAddress(), e(50));          // only 50 NOVA of funding
    await lpA.connect(alice).approve(await poor.getAddress(), ethers.MaxUint256);
    await poor.connect(alice).deposit(0, e(100));
    await at(1000);                                            // would owe ~1000
    const n0 = await nova.balanceOf(alice.address);
    await poor.connect(alice).withdraw(0, e(100));
    expect((await nova.balanceOf(alice.address)) - n0).to.equal(e(50));
    expect(await lpA.balanceOf(await poor.getAddress())).to.equal(0n);
  });

  describe("single-asset staking (stake NOVA, earn NOVA)", () => {
    beforeEach(async () => { await farm.addPool(await nova.getAddress(), 40); });

    it("pays rewards without ever touching staked principal", async () => {
      const funded = await nova.balanceOf(await F());
      await farm.connect(alice).deposit(2, e(5000));
      expect(await farm.availableRewards()).to.equal(funded);          // principal is excluded from payable rewards
      await at(1000);
      await farm.connect(alice).harvest(2);
      expect(await farm.availableRewards()).to.be.lt(funded);
      expect(await nova.balanceOf(await F())).to.be.gte(e(5000));      // principal still fully backed
    });

    it("a starved reward pool still lets everybody withdraw their principal", async () => {
      const poor = await (await ethers.getContractFactory("LpFarm")).deploy(await nova.getAddress(), RATE, owner.address);
      await poor.addPool(await nova.getAddress(), 1);
      await nova.mint(await poor.getAddress(), e(10));
      await nova.connect(alice).approve(await poor.getAddress(), ethers.MaxUint256);
      await nova.connect(bob).approve(await poor.getAddress(), ethers.MaxUint256);
      await poor.connect(alice).deposit(0, e(1000));
      await poor.connect(bob).deposit(0, e(1000));
      await at(100_000);
      await poor.connect(alice).withdraw(0, e(1000));
      await poor.connect(bob).withdraw(0, e(1000));                    // bob must not be short by alice's rewards
      expect(await nova.balanceOf(bob.address)).to.be.gte(e(10_000) - e(1000) + e(1000));
    });
  });
});
