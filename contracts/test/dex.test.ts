import { expect } from "chai";
import { ethers } from "hardhat";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import type { DexFactory, DexRouter, DexPair, TestToken, WETH9 } from "../typechain-types";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";

const e = (n: string | number, d = 18) => ethers.parseUnits(String(n), d);
function isqrt(n: bigint): bigint {
  if (n < 2n) return n;
  let x = n, y = (x + 1n) / 2n;
  while (y < x) { x = y; y = (x + n / x) / 2n; }
  return x;
}

describe("DEX (V2-style AMM)", () => {
  let owner: HardhatEthersSigner, alice: HardhatEthersSigner, bob: HardhatEthersSigner;
  let weth: WETH9, factory: DexFactory, router: DexRouter;
  let usdc: TestToken, dai: TestToken, link: TestToken;
  let deadline: number;

  async function pairOf(a: string, b: string): Promise<DexPair> {
    return ethers.getContractAt("DexPair", await factory.getPair(a, b));
  }
  async function addr(c: { getAddress(): Promise<string> }) { return c.getAddress(); }

  beforeEach(async () => {
    [owner, alice, bob] = await ethers.getSigners();
    weth = await (await ethers.getContractFactory("WETH9")).deploy();
    factory = await (await ethers.getContractFactory("DexFactory")).deploy();
    router = await (await ethers.getContractFactory("DexRouter")).deploy(await addr(factory), await addr(weth));
    const T = await ethers.getContractFactory("TestToken");
    usdc = await T.deploy("Test USDC", "tUSDC", 6, owner.address);
    dai = await T.deploy("Test DAI", "tDAI", 18, owner.address);
    link = await T.deploy("Test LINK", "tLINK", 18, owner.address);
    for (const t of [usdc, dai, link]) {
      for (const u of [owner, alice, bob]) await t.mint(u.address, e(1_000_000, Number(await t.decimals())));
      for (const u of [owner, alice, bob]) await t.connect(u).approve(await addr(router), ethers.MaxUint256);
    }
    deadline = (await time.latest()) + 3600;
  });

  describe("liquidity", () => {
    it("creates a pair on first addLiquidity and mints LP tokens (sqrt(xy) - 1000)", async () => {
      await router.addLiquidity(await addr(dai), await addr(link), e(10_000), e(5_000), 0, 0, owner.address, deadline);
      const pair = await pairOf(await addr(dai), await addr(link));
      const expected = isqrt(e(10_000) * e(5_000)) - 1000n;
      expect(await pair.balanceOf(owner.address)).to.equal(expected);
      expect(await pair.totalSupply()).to.equal(expected + 1000n);
      expect(await factory.allPairsLength()).to.equal(1);
    });

    it("emits PairCreated with sorted tokens", async () => {
      const a = await addr(dai), b = await addr(link);
      const [t0, t1] = a < b ? [a, b] : [b, a];
      await expect(factory.createPair(a, b)).to.emit(factory, "PairCreated").withArgs(t0, t1, anyValue, 1);
    });

    it("rejects duplicate / identical / zero pairs", async () => {
      const a = await addr(dai), b = await addr(link);
      await factory.createPair(a, b);
      await expect(factory.createPair(b, a)).to.be.revertedWith("DexFactory: PAIR_EXISTS");
      await expect(factory.createPair(a, a)).to.be.revertedWith("DexFactory: IDENTICAL_ADDRESSES");
      await expect(factory.createPair(a, ethers.ZeroAddress)).to.be.revertedWith("DexFactory: ZERO_ADDRESS");
    });

    it("keeps pool ratio on subsequent adds (refunds the excess side by using optimal amount)", async () => {
      await router.addLiquidity(await addr(dai), await addr(link), e(10_000), e(5_000), 0, 0, owner.address, deadline);
      const before = await dai.balanceOf(alice.address);
      await router.connect(alice).addLiquidity(await addr(dai), await addr(link), e(2_000), e(500), 0, 0, alice.address, deadline);
      // 500 LINK optimal DAI = 1000 (ratio 2:1), so only 1000 DAI is taken
      expect(before - (await dai.balanceOf(alice.address))).to.equal(e(1_000));
    });

    it("reverts if min amounts not satisfied", async () => {
      await router.addLiquidity(await addr(dai), await addr(link), e(10_000), e(5_000), 0, 0, owner.address, deadline);
      await expect(
        router.connect(alice).addLiquidity(await addr(dai), await addr(link), e(2_000), e(500), e(1_500), 0, alice.address, deadline)
      ).to.be.revertedWith("DexRouter: INSUFFICIENT_A_AMOUNT");
    });

    it("removes liquidity and returns proportional tokens", async () => {
      await router.addLiquidity(await addr(dai), await addr(link), e(10_000), e(5_000), 0, 0, owner.address, deadline);
      const pair = await pairOf(await addr(dai), await addr(link));
      const lp = await pair.balanceOf(owner.address);
      await pair.approve(await addr(router), lp);
      const d0 = await dai.balanceOf(owner.address), l0 = await link.balanceOf(owner.address);
      await router.removeLiquidity(await addr(dai), await addr(link), lp, 0, 0, owner.address, deadline);
      expect(await pair.balanceOf(owner.address)).to.equal(0);
      // everything except the 1000 wei MINIMUM_LIQUIDITY share is returned
      expect((await dai.balanceOf(owner.address)) - d0).to.be.closeTo(e(10_000), e("0.0000001"));
      expect((await link.balanceOf(owner.address)) - l0).to.be.closeTo(e(5_000), e("0.0000001"));
    });

    it("adds and removes ETH liquidity (WETH wrap/unwrap) and refunds surplus ETH", async () => {
      await router.addLiquidityETH(await addr(usdc), e(30_000, 6), 0, 0, owner.address, deadline, { value: e(10) });
      const pair = await pairOf(await addr(usdc), await addr(weth));
      expect(await weth.balanceOf(await addr(pair))).to.equal(e(10));
      // alice supplies far more ETH than needed for 3000 USDC => only 1 ETH taken
      const before = await ethers.provider.getBalance(alice.address);
      const tx = await router.connect(alice).addLiquidityETH(await addr(usdc), e(3_000, 6), 0, 0, alice.address, deadline, { value: e(5) });
      const r = await tx.wait();
      const spent = before - (await ethers.provider.getBalance(alice.address)) - r!.gasUsed * r!.gasPrice;
      expect(spent).to.equal(e(1));
      const lp = await pair.balanceOf(alice.address);
      await pair.connect(alice).approve(await addr(router), lp);
      await router.connect(alice).removeLiquidityETH(await addr(usdc), lp, 0, 0, alice.address, deadline);
      expect(await pair.balanceOf(alice.address)).to.equal(0);
    });
  });

  describe("swaps", () => {
    beforeEach(async () => {
      await router.addLiquidity(await addr(dai), await addr(link), e(100_000), e(50_000), 0, 0, owner.address, deadline);
      await router.addLiquidity(await addr(link), await addr(usdc), e(50_000), e(500_000, 6), 0, 0, owner.address, deadline);
      await router.addLiquidityETH(await addr(usdc), e(300_000, 6), 0, 0, owner.address, deadline, { value: e(100) });
    });

    it("getAmountsOut matches the constant-product formula with 0.3% fee", async () => {
      const amountIn = e(1_000);
      const out = (await router.getAmountsOut(amountIn, [await addr(dai), await addr(link)]))[1];
      const expected = (amountIn * 997n * e(50_000)) / (e(100_000) * 1000n + amountIn * 997n);
      expect(out).to.equal(expected);
    });

    it("swaps exact tokens for tokens and the user receives amountOut", async () => {
      const path = [await addr(dai), await addr(link)];
      const [, out] = await router.getAmountsOut(e(1_000), path);
      const before = await link.balanceOf(bob.address);
      await router.connect(bob).swapExactTokensForTokens(e(1_000), out, path, bob.address, deadline);
      expect((await link.balanceOf(bob.address)) - before).to.equal(out);
    });

    it("k never decreases across swaps", async () => {
      const pair = await pairOf(await addr(dai), await addr(link));
      const k = async () => { const [a, b] = await pair.getReserves(); return a * b; };
      let prev = await k();
      const path = [await addr(dai), await addr(link)];
      for (let i = 0; i < 5; i++) {
        await router.connect(bob).swapExactTokensForTokens(e(500 + i * 100), 0, path, bob.address, deadline);
        await router.connect(bob).swapExactTokensForTokens(e(100), 0, [path[1], path[0]], bob.address, deadline);
        const cur = await k();
        expect(cur).to.be.gte(prev);
        prev = cur;
      }
    });

    it("multi-hop: DAI -> LINK -> USDC", async () => {
      const path = [await addr(dai), await addr(link), await addr(usdc)];
      const amounts = await router.getAmountsOut(e(1_000), path);
      expect(amounts.length).to.equal(3);
      const before = await usdc.balanceOf(bob.address);
      await router.connect(bob).swapExactTokensForTokens(e(1_000), amounts[2], path, bob.address, deadline);
      expect((await usdc.balanceOf(bob.address)) - before).to.equal(amounts[2]);
    });

    it("ETH -> token and token -> ETH", async () => {
      const p1 = [await addr(weth), await addr(usdc)];
      const [, usdcOut] = await router.getAmountsOut(e(1), p1);
      const u0 = await usdc.balanceOf(bob.address);
      await router.connect(bob).swapExactETHForTokens(usdcOut, p1, bob.address, deadline, { value: e(1) });
      expect((await usdc.balanceOf(bob.address)) - u0).to.equal(usdcOut);

      const p2 = [await addr(usdc), await addr(weth)];
      const [, ethOut] = await router.getAmountsOut(e(1_000, 6), p2);
      const e0 = await ethers.provider.getBalance(alice.address);
      await router.connect(bob).swapExactTokensForETH(e(1_000, 6), ethOut, p2, alice.address, deadline);
      expect((await ethers.provider.getBalance(alice.address)) - e0).to.equal(ethOut);
    });

    it("reverts when output is below amountOutMin (slippage)", async () => {
      const path = [await addr(dai), await addr(link)];
      const [, out] = await router.getAmountsOut(e(1_000), path);
      await expect(
        router.connect(bob).swapExactTokensForTokens(e(1_000), out + 1n, path, bob.address, deadline)
      ).to.be.revertedWith("DexRouter: INSUFFICIENT_OUTPUT_AMOUNT");
    });

    it("reverts after the deadline", async () => {
      const path = [await addr(dai), await addr(link)];
      await expect(
        router.connect(bob).swapExactTokensForTokens(e(1), 0, path, bob.address, (await time.latest()) - 1)
      ).to.be.revertedWith("DexRouter: EXPIRED");
    });

    it("reverts for a pair that does not exist", async () => {
      await expect(router.getAmountsOut(e(1), [await addr(dai), await addr(usdc)])).to.be.revertedWith("DexLibrary: PAIR_NOT_FOUND");
    });

    it("price impact grows with trade size", async () => {
      const path = [await addr(dai), await addr(link)];
      const small = (await router.getAmountsOut(e(100), path))[1] * 1000n / e(100);
      const large = (await router.getAmountsOut(e(50_000), path))[1] * 1000n / e(50_000);
      expect(large).to.be.lt(small);
    });

    it("direct pair.swap cannot violate the invariant", async () => {
      const pair = await pairOf(await addr(dai), await addr(link));
      const [t0] = [await pair.token0()];
      // send a tiny amount in and try to pull out a lot
      await dai.transfer(await addr(pair), e(1));
      const [out0, out1] = t0 === (await addr(dai)) ? [0n, e(10_000)] : [e(10_000), 0n];
      await expect(pair.swap(out0, out1, owner.address)).to.be.revertedWith("DexPair: K");
    });
  });
});

import { anyValue } from "@nomicfoundation/hardhat-chai-matchers/withArgs";

describe("WrappedNative (WBNB etc.)", () => {
  it("has the configured name/symbol and wraps and unwraps like WETH9", async () => {
    const [a] = await ethers.getSigners();
    const w = await (await ethers.getContractFactory("WrappedNative")).deploy("Wrapped BNB", "WBNB");
    expect(await w.symbol()).to.equal("WBNB");
    expect(await w.name()).to.equal("Wrapped BNB");
    await w.deposit({ value: ethers.parseEther("1") });
    expect(await w.balanceOf(a.address)).to.equal(ethers.parseEther("1"));
    await a.sendTransaction({ to: await w.getAddress(), value: ethers.parseEther("0.5") });   // plain transfer also wraps
    expect(await w.balanceOf(a.address)).to.equal(ethers.parseEther("1.5"));
    await w.withdraw(ethers.parseEther("1.5"));
    expect(await w.totalSupply()).to.equal(0n);
  });
  it("works as the router's wrapped native token (swap native -> token)", async () => {
    const [a] = await ethers.getSigners();
    const w = await (await ethers.getContractFactory("WrappedNative")).deploy("Wrapped BNB", "WBNB");
    const f = await (await ethers.getContractFactory("DexFactory")).deploy();
    const r = await (await ethers.getContractFactory("DexRouter")).deploy(await f.getAddress(), await w.getAddress());
    const t = await (await ethers.getContractFactory("TestToken")).deploy("Test USD", "tUSD", 18, a.address);
    await t.mint(a.address, ethers.parseEther("1000000"));
    await t.approve(await r.getAddress(), ethers.MaxUint256);
    const dl = (await ethers.provider.getBlock("latest"))!.timestamp + 3600;
    await r.addLiquidityETH(await t.getAddress(), ethers.parseEther("6000"), 0, 0, a.address, dl, { value: ethers.parseEther("10") });
    const before = await t.balanceOf(a.address);
    await r.swapExactETHForTokens(0, [await w.getAddress(), await t.getAddress()], a.address, dl, { value: ethers.parseEther("1") });
    expect((await t.balanceOf(a.address)) - before).to.be.gt(ethers.parseEther("400"));
  });
});
