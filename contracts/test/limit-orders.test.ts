import { expect } from "chai";
import { ethers } from "hardhat";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";

const e = (n: string | number, d = 18) => ethers.parseUnits(String(n), d);

describe("LimitOrderBook", () => {
  let owner: HardhatEthersSigner, maker: HardhatEthersSigner, keeper: HardhatEthersSigner, trader: HardhatEthersSigner;
  let weth: any, factory: any, router: any, book: any, usdc: any, dai: any, link: any;
  let A: Record<string, string>;
  const far = () => time.latest().then((t) => t + 86_400);

  beforeEach(async () => {
    [owner, maker, keeper, trader] = await ethers.getSigners();
    weth = await (await ethers.getContractFactory("WETH9")).deploy();
    factory = await (await ethers.getContractFactory("DexFactory")).deploy();
    router = await (await ethers.getContractFactory("DexRouter")).deploy(await factory.getAddress(), await weth.getAddress());
    book = await (await ethers.getContractFactory("LimitOrderBook")).deploy(await router.getAddress());
    const T = await ethers.getContractFactory("TestToken");
    usdc = await T.deploy("USDC", "tUSDC", 6, owner.address);
    dai = await T.deploy("DAI", "tDAI", 18, owner.address);
    link = await T.deploy("LINK", "tLINK", 18, owner.address);
    A = { weth: await weth.getAddress(), usdc: await usdc.getAddress(), dai: await dai.getAddress(), link: await link.getAddress(), book: await book.getAddress(), router: await router.getAddress() };
    for (const [t, d] of [[usdc, 6], [dai, 18], [link, 18]] as const) {
      for (const u of [owner, maker, trader]) await t.mint(u.address, e(10_000_000, d));
      for (const u of [owner, maker, trader]) { await t.connect(u).approve(A.router, ethers.MaxUint256); await t.connect(u).approve(A.book, ethers.MaxUint256); }
    }
    const dl = (await time.latest()) + 3600;
    // ETH = 3000 USDC (100 ETH / 300,000 USDC); DAI = 1 USDC (1m/1m); LINK = 15 USDC (200k/3m)
    await router.addLiquidityETH(A.usdc, e(300_000, 6), 0, 0, owner.address, dl, { value: e(100) });
    await router.addLiquidity(A.dai, A.usdc, e(1_000_000), e(1_000_000, 6), 0, 0, owner.address, dl);
    await router.addLiquidity(A.link, A.usdc, e(200_000), e(3_000_000, 6), 0, 0, owner.address, dl);
  });

  const sell1000DaiFor = (minUsdc: string) => book.connect(maker).createOrder(A.dai, A.usdc, e(1000), e(minUsdc, 6), 0, false);
  async function create(minUsdc: string, expiry?: number) {
    const ex = expiry ?? (await far());
    const tx = await book.connect(maker).createOrder(A.dai, A.usdc, e(1000), e(minUsdc, 6), ex, false);
    await tx.wait();
    return (await book.nextId()) - 1n;
  }
  /** push DAI's price up by buying DAI with USDC in bulk */
  const pumpDai = () => router.connect(trader).swapExactTokensForTokens(e(300_000, 6), 0, [A.usdc, A.dai], trader.address, 9999999999);

  it("escrows the sell amount and records the order", async () => {
    const before = await dai.balanceOf(maker.address);
    const id = await create("990");
    expect(await dai.balanceOf(maker.address)).to.equal(before - e(1000));
    expect(await dai.balanceOf(A.book)).to.equal(e(1000));
    const o = await book.orders(id);
    expect(o.maker).to.equal(maker.address); expect(o.status).to.equal(1n); expect(o.amountIn).to.equal(e(1000)); expect(o.minAmountOut).to.equal(e(990, 6));
  });

  it("emits OrderCreated with every field the indexer needs", async () => {
    const ex = await far();
    await expect(book.connect(maker).createOrder(A.dai, A.usdc, e(1000), e(990, 6), ex, false))
      .to.emit(book, "OrderCreated").withArgs(1n, maker.address, A.dai, A.usdc, e(1000), e(990, 6), ex, false, false);
  });

  it("cannot be filled while the market is below the limit price", async () => {
    const id = await create("1100"); // wants 1.10 USDC per DAI, market is ~0.997
    await expect(book.connect(keeper).execute(id, [A.dai, A.usdc])).to.be.revertedWith("DexRouter: INSUFFICIENT_OUTPUT_AMOUNT");
    expect((await book.orders(id)).status).to.equal(1n);
    expect(await dai.balanceOf(A.book)).to.equal(e(1000)); // still escrowed
  });

  it("fills once the price crosses; the maker gets the whole output, the keeper gets nothing", async () => {
    const id = await create("1010");
    await expect(book.connect(keeper).execute(id, [A.dai, A.usdc])).to.be.reverted; // not yet
    // DAI gets dearer: buy DAI with USDC
    await router.connect(trader).swapExactTokensForTokens(e(60_000, 6), 0, [A.usdc, A.dai], trader.address, 9999999999);
    const makerUsdc = await usdc.balanceOf(maker.address);
    const keeperUsdc = await usdc.balanceOf(keeper.address);
    const expected = (await router.getAmountsOut(e(1000), [A.dai, A.usdc]))[1];
    expect(expected).to.be.gte(e(1010, 6));
    await expect(book.connect(keeper).execute(id, [A.dai, A.usdc])).to.emit(book, "OrderFilled").withArgs(id, keeper.address, expected);
    expect(await usdc.balanceOf(maker.address)).to.equal(makerUsdc + expected);
    expect(await usdc.balanceOf(keeper.address)).to.equal(keeperUsdc);
    expect(await dai.balanceOf(A.book)).to.equal(0n);
    expect(await usdc.balanceOf(A.book)).to.equal(0n);
    expect((await book.orders(id)).status).to.equal(2n);
  });

  it("cannot be executed twice", async () => {
    const id = await create("900");
    await book.connect(keeper).execute(id, [A.dai, A.usdc]);
    await expect(book.connect(keeper).execute(id, [A.dai, A.usdc])).to.be.revertedWith("LOB: NOT_OPEN");
  });

  it("rejects paths that do not start at tokenIn / end at tokenOut", async () => {
    const id = await create("900");
    await expect(book.connect(keeper).execute(id, [A.link, A.usdc])).to.be.revertedWith("LOB: BAD_PATH");
    await expect(book.connect(keeper).execute(id, [A.dai, A.link])).to.be.revertedWith("LOB: BAD_PATH");
    await expect(book.connect(keeper).execute(id, [A.dai])).to.be.revertedWith("LOB: BAD_PATH_LENGTH");
  });

  it("fills through a multi-hop route (DAI -> USDC -> LINK)", async () => {
    const tx = await book.connect(maker).createOrder(A.dai, A.link, e(150), e(9), await far(), false);
    await tx.wait();
    const id = (await book.nextId()) - 1n;
    const before = await link.balanceOf(maker.address);
    await book.connect(keeper).execute(id, [A.dai, A.usdc, A.link]);
    expect((await link.balanceOf(maker.address)) - before).to.be.gte(e(9));
  });

  it("only the maker can cancel; cancel refunds exactly and cannot repeat", async () => {
    const id = await create("990");
    await expect(book.connect(keeper).cancel(id)).to.be.revertedWith("LOB: NOT_MAKER");
    const before = await dai.balanceOf(maker.address);
    await expect(book.connect(maker).cancel(id)).to.emit(book, "OrderCancelled").withArgs(id);
    expect(await dai.balanceOf(maker.address)).to.equal(before + e(1000));
    expect((await book.orders(id)).status).to.equal(3n);
    await expect(book.connect(maker).cancel(id)).to.be.revertedWith("LOB: NOT_OPEN");
    await expect(book.connect(keeper).execute(id, [A.dai, A.usdc])).to.be.revertedWith("LOB: NOT_OPEN");
  });

  it("expiry: cannot fill after expiry; anyone can return the escrow, only after expiry", async () => {
    const ex = (await time.latest()) + 600;
    const id = await create("900", ex);
    await expect(book.connect(keeper).refundExpired(id)).to.be.revertedWith("LOB: NOT_EXPIRED");
    await time.increaseTo(ex + 1);
    await expect(book.connect(keeper).execute(id, [A.dai, A.usdc])).to.be.revertedWith("LOB: EXPIRED");
    const before = await dai.balanceOf(maker.address);
    await expect(book.connect(keeper).refundExpired(id)).to.emit(book, "OrderExpired").withArgs(id);
    expect(await dai.balanceOf(maker.address)).to.equal(before + e(1000));
    expect((await book.orders(id)).status).to.equal(4n);
  });

  it("validates inputs", async () => {
    const ex = await far();
    await expect(book.connect(maker).createOrder(A.dai, A.dai, e(1), e(1), ex, false)).to.be.revertedWith("LOB: SAME_TOKEN");
    await expect(book.connect(maker).createOrder(A.dai, A.usdc, 0, e(1, 6), ex, false)).to.be.revertedWith("LOB: BAD_AMOUNT_IN");
    await expect(book.connect(maker).createOrder(A.dai, A.usdc, e(1), 0, ex, false)).to.be.revertedWith("LOB: BAD_MIN_OUT");
    await expect(book.connect(maker).createOrder(A.dai, A.usdc, e(1), e(1, 6), (await time.latest()) - 1, false)).to.be.revertedWith("LOB: BAD_EXPIRY");
    await expect(book.connect(maker).createOrder(A.dai, A.usdc, e(1), e(1, 6), ex, true)).to.be.revertedWith("LOB: NATIVE_OUT_NEEDS_WETH");
  });

  it("sell ETH (native in): wraps into escrow, fills into USDC", async () => {
    await book.connect(maker).createOrderETH(A.usdc, e(2900, 6), await far(), false, { value: e(1) });
    expect(await weth.balanceOf(A.book)).to.equal(e(1));
    const id = (await book.nextId()) - 1n;
    const before = await usdc.balanceOf(maker.address);
    await book.connect(keeper).execute(id, [A.weth, A.usdc]);
    expect((await usdc.balanceOf(maker.address)) - before).to.be.gte(e(2900, 6));
  });

  it("native-in orders are refunded in ETH on cancel", async () => {
    await book.connect(maker).createOrderETH(A.usdc, e(5000, 6), await far(), false, { value: e(1) });
    const id = (await book.nextId()) - 1n;
    const before = await ethers.provider.getBalance(maker.address);
    const tx = await book.connect(maker).cancel(id);
    const r = await tx.wait();
    const gas = r!.gasUsed * r!.gasPrice;
    expect((await ethers.provider.getBalance(maker.address)) - before + gas).to.equal(e(1));
    expect(await weth.balanceOf(A.book)).to.equal(0n);
  });

  it("native out: buying ETH pays the maker in ETH", async () => {
    await book.connect(maker).createOrder(A.usdc, A.weth, e(3100, 6), e("0.9"), await far(), true);
    const id = (await book.nextId()) - 1n;
    const before = await ethers.provider.getBalance(maker.address);
    await book.connect(keeper).execute(id, [A.usdc, A.weth]);
    expect((await ethers.provider.getBalance(maker.address)) - before).to.be.gte(e("0.9"));
    expect(await weth.balanceOf(A.book)).to.equal(0n);
  });

  it("the keeper cannot steal: output always goes to the maker even for odd paths", async () => {
    const id = await create("900");
    const before = await usdc.balanceOf(keeper.address);
    await book.connect(keeper).execute(id, [A.dai, A.usdc]);
    expect(await usdc.balanceOf(keeper.address)).to.equal(before);
  });

  it("many orders keep independent state", async () => {
    const a = await create("900"), b = await create("1500"), c = await create("900");
    await book.connect(keeper).execute(a, [A.dai, A.usdc]);
    await book.connect(maker).cancel(c);
    expect((await book.orders(a)).status).to.equal(2n);
    expect((await book.orders(b)).status).to.equal(1n);
    expect((await book.orders(c)).status).to.equal(3n);
    expect(await dai.balanceOf(A.book)).to.equal(e(1000)); // only b's escrow is left
  });
});
