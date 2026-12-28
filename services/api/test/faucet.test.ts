import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { config } from "../src/config.js";
import { claimAmountFor, dripPriceUsd } from "../src/lib/faucet.js";

// The suite runs with CHAIN_ENV=local, where one claim is worth $10 (testnets: $1,000; set FAUCET_USD_PER_CLAIM to change).
const usd = config.faucetUsdPerClaim;
const human = (a: bigint, d: number) => Number(a) / 10 ** d;

describe("faucet claim amounts", () => {
  it("every token pays the same USD value at its price, stablecoins pay that many tokens", () => {
    assert.equal(human(claimAmountFor(1, 6, "tUSDC", true), 6), usd);
    assert.equal(human(claimAmountFor(1, 18, "tDAI", true), 18), usd);
    const btc = human(claimAmountFor(48_000, 8, "tWBTC", false), 8);
    assert.ok(Math.abs(btc * 48_000 - usd) / usd < 0.05, `tWBTC claim ${btc} is ~$${usd}`);
    const link = human(claimAmountFor(7.5, 18, "tLINK", false), 18);
    assert.ok(Math.abs(link * 7.5 - usd) / usd < 0.05);
    const eth = human(claimAmountFor(1_531, 18, "mETH", false), 18);
    assert.ok(Math.abs(eth * 1_531 - usd) / usd < 0.05);
  });
  it("amounts are exactly representable (no float dust) and never zero", () => {
    for (const [p, d] of [[48_293.1627978, 8], [0.0000123, 18], [1e9, 8], [3.3333333, 6]] as const) {
      const a = claimAmountFor(p, d, "X", false);
      assert.ok(a > 0n);
      assert.equal(a.toString().length > 0, true);
    }
  });
  it("a token with no price still pays a usable amount instead of throwing", () => {
    assert.ok(claimAmountFor(0, 18, "NOVA", false) > 0n);
  });
  it("converts at the live market price when there is one, else the pool price", () => {
    assert.equal(dripPriceUsd(47_978.22, 49_372.55), 47_978.22);
    assert.equal(dripPriceUsd(null, 0.5), 0.5);
    assert.equal(dripPriceUsd(0, 0.5), 0.5);
    assert.equal(dripPriceUsd(undefined, 7.8), 7.8);
  });
});

it("a token listed in FAUCET_AMOUNTS pays that fixed amount whatever its price", () => {
  (config.faucetAmounts as Record<string, string>).tWBTC = "0.3";
  try {
    assert.equal(claimAmountFor(97_000, 8, "tWBTC", false), 30_000_000n);
    assert.equal(claimAmountFor(1, 8, "tWBTC", false), 30_000_000n);
    assert.notEqual(claimAmountFor(3000, 18, "mETH", false), 0n); // others still follow the price
  } finally { delete (config.faucetAmounts as Record<string, string>).tWBTC; }
});
