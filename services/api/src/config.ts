import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../..");

export interface DeployedToken {
  symbol: string; name: string; decimals: number; address: string; color?: string; isTest: boolean;
}
export interface Deployment {
  network: string; chainId: number; deployBlock: number; deployer: string;
  contracts: { weth: string; factory: string; router: string; limitOrderBook?: string; dcaVault?: string; farm?: string; rewardToken?: string; launchpad?: string };
  tokens: DeployedToken[];
}

const deploymentFile = process.env.DEPLOYMENT_FILE ?? resolve(root, "deployments/local.json");
export const deployment: Deployment = JSON.parse(readFileSync(deploymentFile, "utf8"));
const isLocal = deployment.network === "local";

// Hardhat account #0 - public, well-known TEST key. Only used as a default when running against the local node.
const HARDHAT_KEY0 = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

// Hardhat account #19 - public TEST key, a separate account from the faucet so keeper/faucet nonces never collide locally.
const HARDHAT_KEY19 = "0xdf57089febbacf7ba0bc227dafbffa9fc08a93fdc68e1e42411a14efcf23656e";

export const config = {
  port: Number(process.env.PORT ?? 4110),
  host: process.env.HOST ?? "0.0.0.0",
  databaseUrl: process.env.DATABASE_URL ?? "postgres://dex:dex@localhost:5433/dex",
  rpcUrl: process.env.RPC_URL ?? "http://127.0.0.1:8545",
  corsOrigins: (process.env.CORS_ORIGINS ?? "http://localhost:3110,http://127.0.0.1:3110,http://localhost:3120,http://127.0.0.1:3120").split(","),
  migrationsDir: resolve(root, "db/migrations"),
  faucetKey: (process.env.FAUCET_PRIVATE_KEY ?? (isLocal ? HARDHAT_KEY0 : "")) as `0x${string}` | "",
  faucetEnabled: process.env.FAUCET_ENABLED ? process.env.FAUCET_ENABLED === "true" : true,
  faucetCooldownSec: Number(process.env.FAUCET_COOLDOWN_SEC ?? (isLocal ? 5 : 3600)),
  faucetUsdPerClaim: Number(process.env.FAUCET_USD_PER_CLAIM ?? 10_000),
  faucetEthAmount: process.env.FAUCET_ETH_AMOUNT ?? (isLocal ? "1" : "0.01"),
  // keeper: fills limit orders / runs DCA plans. On testnets it falls back to the faucet key (txs are serialized).
  keeperKey: (process.env.KEEPER_PRIVATE_KEY ?? (isLocal ? HARDHAT_KEY19 : process.env.FAUCET_PRIVATE_KEY ?? "")) as `0x${string}` | "",
  keeperEnabled: process.env.KEEPER_ENABLED ? process.env.KEEPER_ENABLED === "true" : true,
  keeperIntervalMs: Number(process.env.KEEPER_INTERVAL_MS ?? (isLocal ? 2500 : 12_000)),
  adminSecret: process.env.ADMIN_SECRET ?? "",              // signs admin session tokens; random per boot if unset
  // Admins sign in with e-mail + password (ADMIN_USERS) and/or Google (ADMIN_EMAILS + GOOGLE_CLIENT_ID).
  // ADMIN_USERS = "email=scrypt$salt$hash,email2=..." : only salted scrypt hashes are stored, never passwords.
  // Make one with:  pnpm --filter @dex/api admin:hash 'the password'
  // The local build ships one demo admin (admin@demo.com); real deployments set their own and have none by default.
  adminUsers: Object.fromEntries(
    (process.env.ADMIN_USERS ?? (isLocal ? "admin@demo.com=scrypt$0vs_SgWdAxmuzRsa0f2odw$EN52BtxeYyqZzHK7nt1NpLeTQ0ZG6qJnBHuY--LZeeM" : ""))
      .split(",").map((p) => p.trim()).filter((p) => p.includes("=")).map((p) => [p.slice(0, p.indexOf("=")).toLowerCase(), p.slice(p.indexOf("=") + 1)]),
  ) as Record<string, string>,
  adminEmails: (process.env.ADMIN_EMAILS ?? "").split(",").map((a) => a.trim().toLowerCase()).filter(Boolean),
  googleClientId: process.env.GOOGLE_CLIENT_ID ?? "",
  // wallets that own the on-chain contracts: the deployer is always one. They are used for on-chain actions, never to sign in.
  adminAddresses: (process.env.ADMIN_ADDRESSES ?? "").split(",").map((a) => a.trim().toLowerCase()).filter(Boolean),
  adminLoginPerMin: Number(process.env.ADMIN_LOGIN_PER_MIN ?? (isLocal ? 120 : 20)),   // sign-in attempts per client per minute
  adminSessionSec: Number(process.env.ADMIN_SESSION_SEC ?? 8 * 3600),
  isLocal,
};
