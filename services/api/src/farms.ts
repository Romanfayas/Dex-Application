import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { lpFarmAbi, testTokenAbi } from "@dex/abi";
import { pool } from "./db.js";
import { deployment } from "./config.js";
import { isAddress, num } from "./lib/format.js";
import { tokenMap } from "./routes.js";
import { publicClient } from "./lib/faucet.js";

const SECONDS_PER_YEAR = 365 * 86400;
const h = (v: bigint, d = 18) => Number(v) / 10 ** d;

// Yield farming. State lives on-chain (LpFarm), so we read it directly rather than indexing events;
// USD values come from the DB's pool TVL / token prices.
export async function registerFarmRoutes(app: FastifyInstance) {
  const farmAddr = deployment.contracts.farm as `0x${string}` | undefined;

  app.get("/v1/farms", async (req) => {
    if (!farmAddr) return { enabled: false, farms: [] };
    const { account } = z.object({ account: z.string().refine(isAddress).transform((s) => s.toLowerCase() as `0x${string}`).optional() }).parse(req.query);
    const read = <T extends string>(functionName: T, args?: readonly unknown[]) =>
      publicClient.readContract({ address: farmAddr, abi: lpFarmAbi, functionName: functionName as any, args: args as any }) as Promise<any>;

    const [len, rewardPerSecond, totalAlloc, rewardTokenAddr, available] = await Promise.all([
      read("poolLength"), read("rewardPerSecond"), read("totalAllocPoint"), read("rewardToken"), read("availableRewards"),
    ]) as [bigint, bigint, bigint, `0x${string}`, bigint];

    const tokens = await tokenMap();
    const reward = tokens.get(String(rewardTokenAddr).toLowerCase());
    const rewardPrice = reward?.priceUsd ?? 0;
    const pairs = new Map((await pool.query(`SELECT * FROM pools`)).rows.map((r) => [r.address, r]));

    const farms = await Promise.all(Array.from({ length: Number(len) }, async (_, pid) => {
      const info = await read("poolInfo", [BigInt(pid)]) as readonly [`0x${string}`, bigint, bigint, bigint, bigint];
      const [lpToken, allocPoint, , , totalStaked] = info;
      const lp = String(lpToken).toLowerCase();
      const pair = pairs.get(lp);
      const staked = h(totalStaked);
      // price of one staked unit
      let unitPrice = 0;
      if (pair) {
        const supply = Number(String(pair.total_supply).split(".")[0]) / 1e18;
        unitPrice = supply > 0 ? num(pair.tvl_usd) / supply : 0;
      } else {
        unitPrice = tokens.get(lp)?.priceUsd ?? 0;
      }
      const tvlUsd = staked * unitPrice;
      const share = totalAlloc > 0n ? Number(allocPoint) / Number(totalAlloc) : 0;
      const rewardPerDay = h(rewardPerSecond) * 86400 * share;
      const yearlyRewardUsd = h(rewardPerSecond) * SECONDS_PER_YEAR * share * rewardPrice;
      // With nothing staked the displayed APR assumes $100k of stake so empty farms are still comparable.
      const aprBase = tvlUsd > 0 ? tvlUsd : 100_000;
      const farm: any = {
        pid, lpToken: lp,
        kind: pair ? "lp" : "single",
        token0: pair ? tokens.get(pair.token0) : null,
        token1: pair ? tokens.get(pair.token1) : null,
        token: pair ? null : tokens.get(lp) ?? null,
        pair: pair ? pair.address : null,
        allocPoint: allocPoint.toString(), allocShare: share,
        totalStaked: totalStaked.toString(), tvlUsd, unitPriceUsd: unitPrice,
        rewardPerDay, aprProjected: tvlUsd <= 0, apr: aprBase > 0 ? (yearlyRewardUsd / aprBase) * 100 : 0,
        poolApr: pair ? (num((await pool.query(`SELECT COALESCE(SUM(amount_usd),0) v FROM swaps WHERE pool=$1 AND block_time > now() - interval '24 hours'`, [pair.address])).rows[0].v) * 0.003 * 365 / Math.max(num(pair.tvl_usd), 1)) * 100 : 0,
      };
      if (account) {
        const [user, pending, wallet, allowance] = await Promise.all([
          read("userInfo", [BigInt(pid), account]) as Promise<readonly [bigint, bigint]>,
          read("pendingReward", [BigInt(pid), account]) as Promise<bigint>,
          publicClient.readContract({ address: lpToken, abi: testTokenAbi, functionName: "balanceOf", args: [account] }) as Promise<bigint>,
          publicClient.readContract({ address: lpToken, abi: testTokenAbi, functionName: "allowance", args: [account, farmAddr] }) as Promise<bigint>,
        ]);
        farm.user = {
          staked: user[0].toString(), pending: pending.toString(), wallet: wallet.toString(), allowance: allowance.toString(),
          stakedUsd: h(user[0]) * unitPrice, pendingUsd: h(pending) * rewardPrice,
        };
      }
      return farm;
    }));

    return {
      enabled: true,
      farm: farmAddr,
      rewardToken: reward ?? null,
      rewardPerDay: h(rewardPerSecond) * 86400,
      availableRewards: available.toString(),
      totalTvlUsd: farms.reduce((s, f) => s + f.tvlUsd, 0),
      farms,
    };
  });
}
