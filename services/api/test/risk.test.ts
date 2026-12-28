import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { assessRisk, type RiskInput } from "../src/lib/risk.js";

const NOW = Date.parse("2026-12-22T12:00:00Z");
const healthy: RiskInput = { tvlUsd: 500_000, priceUsd: 3600, priceChange24h: 2, isStable: false, isTest: false, poolCount: 3, firstPoolAt: "2026-12-01T00:00:00Z" };
const codes = (i: Partial<RiskInput>) => assessRisk({ ...healthy, ...i }, NOW).flags.map((f) => f.code);

describe("assessRisk", () => {
  it("healthy established token has no flags", () => {
    assert.deepEqual(assessRisk(healthy, NOW), { level: "none", flags: [] });
  });
  it("test tokens are info only", () => {
    const r = assessRisk({ ...healthy, isTest: true }, NOW);
    assert.equal(r.level, "info"); assert.deepEqual(r.flags.map((f) => f.code), ["test_token"]);
  });
  it("the deployment's own seeded tokens are never 'new' and only get informational liquidity notes, launched tokens keep the warnings", () => {
    const fresh = "2026-12-22T11:00:00Z";
    const own = assessRisk({ ...healthy, isTest: true, tvlUsd: 10, firstPoolAt: fresh }, NOW);
    assert.equal(own.level, "info");
    assert.deepEqual(own.flags.map((f) => f.code), ["very_low_liquidity", "test_token"]);
    assert.equal(assessRisk({ ...healthy, isTest: true, tvlUsd: 10_000, firstPoolAt: fresh }, NOW).level, "info");
    const launched = assessRisk({ ...healthy, isTest: false, tvlUsd: 10, firstPoolAt: fresh }, NOW);
    assert.equal(launched.level, "high");
    assert.deepEqual(launched.flags.map((f) => f.code), ["very_low_liquidity", "new_token"]);
    assert.equal(assessRisk({ ...healthy, isTest: true, priceUsd: 0 }, NOW).level, "high");   // real problems still alarm
    assert.equal(assessRisk({ ...healthy, isTest: true, priceChange24h: 80 }, NOW).level, "high");
  });
  it("liquidity thresholds: <$1k high, <$25k warn, otherwise none", () => {
    assert.equal(assessRisk({ ...healthy, tvlUsd: 500 }, NOW).level, "high");
    assert.deepEqual(codes({ tvlUsd: 500 }), ["very_low_liquidity"]);
    assert.deepEqual(codes({ tvlUsd: 10_000 }), ["low_liquidity"]);
    assert.deepEqual(codes({ tvlUsd: 25_000 }), []);
  });
  it("flags a token whose first pool is younger than 24h, not older", () => {
    assert.deepEqual(codes({ firstPoolAt: "2026-12-22T01:00:00Z" }), ["new_token"]);
    assert.deepEqual(codes({ firstPoolAt: "2026-12-21T11:00:00Z" }), []);
  });
  it("volatility: >=25% warn, >=60% high, ignored for stablecoins", () => {
    assert.deepEqual(codes({ priceChange24h: -30 }), ["volatile"]);
    assert.equal(assessRisk({ ...healthy, priceChange24h: 80 }, NOW).level, "high");
    assert.deepEqual(codes({ priceChange24h: -90, isStable: true }), []);
  });
  it("no price is high risk", () => {
    assert.equal(assessRisk({ ...healthy, priceUsd: 0 }, NOW).level, "high");
  });
  it("single pool is info for volatile assets but not stables", () => {
    assert.deepEqual(codes({ poolCount: 1 }), ["single_pool"]);
    assert.deepEqual(codes({ poolCount: 1, isStable: true }), []);
  });
  it("level is the maximum across flags", () => {
    const r = assessRisk({ ...healthy, isTest: true, tvlUsd: 5_000, firstPoolAt: "2026-12-22T11:00:00Z", priceUsd: 0 }, NOW);
    assert.equal(r.level, "high");
    assert.ok(r.flags.length >= 3);
  });
  it("a moderator flag is always high risk and carries the reason", () => {
    const r = assessRisk({ ...healthy, adminFlag: { status: "flagged", reason: "copycat of USDC" } }, NOW);
    assert.equal(r.level, "high");
    assert.deepEqual(r.flags.map((f) => f.code), ["admin_flag"]);
    assert.match(r.flags[0].detail, /copycat of USDC/);
    assert.equal(assessRisk({ ...healthy, adminFlag: null }, NOW).level, "none");
  });
});
