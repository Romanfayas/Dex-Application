// Token risk assessment. Pure function so it is cheap to unit test and reuse (API, future alerts).
export type RiskLevel = "none" | "info" | "warn" | "high";
export interface RiskFlag { code: string; level: Exclude<RiskLevel, "none">; label: string; detail: string }
export interface RiskInput {
  tvlUsd: number; priceUsd: number; priceChange24h: number; isStable: boolean; isTest: boolean;
  poolCount: number; firstPoolAt: Date | string | null;
  adminFlag?: { status: string; reason: string } | null;
}
export interface Risk { level: RiskLevel; flags: RiskFlag[] }

const ORDER: RiskLevel[] = ["none", "info", "warn", "high"];
const DAY = 86_400_000;

export function assessRisk(t: RiskInput, now = Date.now()): Risk {
  const flags: RiskFlag[] = [];
  if (!(t.priceUsd > 0)) flags.push({ code: "no_price", level: "high", label: "No USD price", detail: "This token has no route to a stablecoin, so its value cannot be priced." });
  // isTest = the tokens this deployment itself created and seeded (indexed from the deployment file); anything anyone launches
  // afterwards is not. Those seeded tokens are the operator's own, so their age says nothing about trust and a shallow pool is
  // a property of the demo (testnet coin is scarce), not a rug-pull signal: they only get an informational note. The swap box
  // still warns about price impact on every trade. Launched tokens keep the full warnings.
  const own = t.isTest;
  if (t.tvlUsd < 1_000) flags.push({ code: "very_low_liquidity", level: own ? "info" : "high", label: "Very low liquidity", detail: "Under $1,000 of liquidity: even small trades will move the price a lot." });
  else if (t.tvlUsd < 25_000) flags.push({ code: "low_liquidity", level: own ? "info" : "warn", label: "Low liquidity", detail: "Under $25,000 of liquidity: expect high price impact on larger trades." });
  if (t.firstPoolAt && !own) {
    const age = now - new Date(t.firstPoolAt).getTime();
    if (age < DAY) flags.push({ code: "new_token", level: "warn", label: "New token", detail: "Its first pool was created less than 24 hours ago." });
  }
  const move = Math.abs(t.priceChange24h);
  if (!t.isStable && move >= 60) flags.push({ code: "extreme_volatility", level: "high", label: "Extreme volatility", detail: `Price moved ${move.toFixed(0)}% in 24 hours.` });
  else if (!t.isStable && move >= 25) flags.push({ code: "volatile", level: "warn", label: "Volatile", detail: `Price moved ${move.toFixed(0)}% in 24 hours.` });
  if (t.poolCount === 1 && !t.isStable) flags.push({ code: "single_pool", level: "info", label: "Single pool", detail: "Only one pool trades this token, so there are no alternative routes." });
  if (t.isTest) flags.push({ code: "test_token", level: "info", label: "Test token", detail: "A testnet token with no real-world value." });
  if (t.adminFlag) flags.push({ code: "admin_flag", level: "high", label: "Flagged by moderators", detail: t.adminFlag.reason || "Moderators flagged this token as suspicious." });
  const level = flags.reduce<RiskLevel>((m, f) => (ORDER.indexOf(f.level) > ORDER.indexOf(m) ? f.level : m), "none");
  return { level, flags };
}
