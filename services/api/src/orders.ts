import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { pool } from "./db.js";
import { num } from "./lib/format.js";
import { bestRoute, type PoolEdge } from "./lib/router.js";
import { addrParam, tokenMap } from "./routes.js";
import { keeperStats } from "./keeper.js";

const big = (v: unknown) => BigInt(String(v).split(".")[0] || "0");

export async function registerOrderRoutes(app: FastifyInstance) {
  app.get("/v1/accounts/:address/orders", async (req) => {
    const { address } = addrParam.parse(req.params);
    const { status, limit } = z.object({
      status: z.enum(["open", "closed", "all"]).default("all"),
      limit: z.coerce.number().int().min(1).max(200).default(50),
    }).parse(req.query);
    const where = status === "open" ? "AND status='open'" : status === "closed" ? "AND status<>'open'" : "";
    const { rows } = await pool.query(`SELECT * FROM orders WHERE maker=$1 ${where} ORDER BY created_at DESC, id DESC LIMIT $2`, [address, limit]);
    const tokens = await tokenMap();
    const edges: PoolEdge[] = (await pool.query(`SELECT address, token0, token1, reserve0, reserve1 FROM pools`)).rows
      .map((r) => ({ address: r.address, token0: r.token0, token1: r.token1, reserve0: BigInt(r.reserve0), reserve1: BigInt(r.reserve1) }));
    return {
      orders: rows.map((r) => {
        const tIn = tokens.get(r.token_in)!, tOut = tokens.get(r.token_out)!;
        const amountIn = big(r.amount_in), minOut = big(r.min_amount_out);
        let marketOut: string | null = null;
        if (r.status === "open") {
          const route = bestRoute(edges, r.token_in, r.token_out, amountIn, 3);
          if (route) marketOut = route.amounts[route.amounts.length - 1].toString();
        }
        const human = (v: bigint, d: number) => Number(v) / 10 ** d;
        return {
          id: String(r.id), maker: r.maker, tokenIn: tIn, tokenOut: tOut,
          amountIn: amountIn.toString(), minAmountOut: minOut.toString(),
          limitPrice: human(amountIn, tIn.decimals) > 0 ? human(minOut, tOut.decimals) / human(amountIn, tIn.decimals) : 0, // tokenOut per tokenIn
          marketOut,
          expiry: r.expiry, status: r.status as "open" | "filled" | "cancelled" | "expired",
          nativeIn: r.native_in, nativeOut: r.native_out,
          amountOut: r.amount_out === null ? null : big(r.amount_out).toString(),
          createTx: r.create_tx, closeTx: r.close_tx, createdAt: r.created_at, closedAt: r.closed_at,
        };
      }),
    };
  });

  // ---------------------------------------------------------------- DCA (recurring buys)
  app.get("/v1/accounts/:address/dca", async (req) => {
    const { address } = addrParam.parse(req.params);
    const { status } = z.object({ status: z.enum(["active", "closed", "all"]).default("all") }).parse(req.query);
    const where = status === "active" ? "AND status='active'" : status === "closed" ? "AND status<>'active'" : "";
    const { rows } = await pool.query(`SELECT * FROM dca_plans WHERE maker=$1 ${where} ORDER BY created_at DESC, id DESC LIMIT 50`, [address]);
    const tokens = await tokenMap();
    const ids = rows.map((r) => r.id);
    const ex = ids.length
      ? (await pool.query(`SELECT plan, tx_hash, amount_in, amount_out, executed_at FROM dca_executions WHERE plan = ANY($1::bigint[]) ORDER BY executed_at DESC, id DESC`, [ids])).rows
      : [];
    return {
      plans: rows.map((r) => {
        const tIn = tokens.get(r.token_in)!, tOut = tokens.get(r.token_out)!;
        const totalIn = big(r.total_in), totalOut = big(r.total_out), per = big(r.amount_per_cycle);
        const hIn = Number(totalIn) / 10 ** tIn.decimals, hOut = Number(totalOut) / 10 ** tOut.decimals;
        return {
          id: String(r.id), maker: r.maker, tokenIn: tIn, tokenOut: tOut,
          amountPerCycle: per.toString(), cyclesTotal: r.cycles_total, cyclesLeft: r.cycles_left, cyclesDone: r.cycles_total - r.cycles_left,
          intervalSecs: r.interval_secs, minOutPerCycle: big(r.min_out).toString(), nextExec: r.next_exec,
          status: r.status as "active" | "completed" | "cancelled", nativeIn: r.native_in, nativeOut: r.native_out,
          totalIn: totalIn.toString(), totalOut: totalOut.toString(), refund: r.refund === null ? null : big(r.refund).toString(),
          avgPrice: hIn > 0 ? hOut / hIn : 0,   // tokenOut received per tokenIn spent
          createTx: r.create_tx, createdAt: r.created_at, closedAt: r.closed_at,
          executions: ex.filter((e) => String(e.plan) === String(r.id)).slice(0, 10).map((e) => ({ txHash: e.tx_hash, amountIn: big(e.amount_in).toString(), amountOut: big(e.amount_out).toString(), time: e.executed_at })),
        };
      }),
    };
  });

  app.get("/v1/orders/stats", async () => {
    const { rows } = await pool.query(`SELECT status, COUNT(*)::int n FROM orders GROUP BY status`);
    const dca = (await pool.query(`SELECT status, COUNT(*)::int n FROM dca_plans GROUP BY status`)).rows;
    return { byStatus: Object.fromEntries(rows.map((r) => [r.status, r.n])), dcaByStatus: Object.fromEntries(dca.map((r) => [r.status, r.n])), keeper: keeperStats };
  });
}
