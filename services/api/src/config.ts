import { existsSync, readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_DB, isChainEnv, type ChainEnv } from "@dex/networks";

const here = dirname(fileURLToPath(import.meta.url));
export const root = resolve(here, "../../..");

// Settings come from the process environment; a project-root .env file fills in what is not set (never overrides).
// Secrets that move money (DEPLOYER_PRIVATE_KEY / FAUCET_PRIVATE_KEY / KEEPER_PRIVATE_KEY) belong in the shell, not in this file.
const envFile = process.env.ENV_FILE ?? resolve(root, ".env");
if (existsSync(envFile)) {
  try {
    const text = readFileSync(envFile, "utf8");
    if (/^\s*(export\s+)?[A-Z0-9_]*PRIVATE_KEY\s*=\s*[^\s#]/m.test(text)) throw new Error(`${envFile} contains a private key. Remove it and export the key in the shell instead.`);
    // The file describes one environment: when another CHAIN_ENV is requested (e.g. local for the tests) it is not applied.
    const fileEnv = /^\s*CHAIN_ENV\s*=\s*"?([a-z]+)"?/m.exec(text)?.[1];
    if (!(process.env.CHAIN_ENV && fileEnv && process.env.CHAIN_ENV.trim().toLowerCase() !== fileEnv)) (process as any).loadEnvFile(envFile);
  } catch (e) {
    if (e instanceof Error && e.message.includes("private key")) throw e;   // never continue with a key in a file
    /* unreadable .env: continue with the plain environment */
  }
}

const rawEnv = (process.env.CHAIN_ENV ?? "testnet").trim().toLowerCase();
if (!isChainEnv(rawEnv)) throw new Error(`CHAIN_ENV must be local, testnet or mainnet (got "${rawEnv}")`);
/** Which group of chains this app serves. The whole app (API, indexer, web, admin) is one codebase; this picks the networks. */
export const chainEnv: ChainEnv = rawEnv;
const isLocal = chainEnv === "local";
const isMainnet = chainEnv === "mainnet";

// Hardhat account #0 - public, well-known TEST key. Only used as a default when running against the local node.
const HARDHAT_KEY0 = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
// Hardhat account #19 - public TEST key, a separate account from the faucet so keeper/faucet nonces never collide locally.
const HARDHAT_KEY19 = "0xdf57089febbacf7ba0bc227dafbffa9fc08a93fdc68e1e42411a14efcf23656e";

const testKey = process.env.FAUCET_PRIVATE_KEY ?? process.env.DEPLOYER_PRIVATE_KEY ?? "";

export const config = {
  chainEnv,
  /** CHAIN_ENV=mainnet is refused unless this is explicitly true (see envGuard). */
  allowMainnet: process.env.ALLOW_MAINNET === "true",
  /** Chain the API answers for when a request names none. Empty = the first enabled chain. */
  defaultChain: process.env.DEFAULT_CHAIN ?? "",
  port: Number(process.env.PORT ?? 4110),
  host: process.env.HOST ?? "0.0.0.0",
  /** One database per environment; each chain keeps its tables in its own schema inside it. */
  databaseUrl: process.env.DATABASE_URL ?? `postgres://dex:dex@localhost:5433/${DEFAULT_DB[chainEnv]}`,
  corsOrigins: (process.env.CORS_ORIGINS ?? "http://localhost:3110,http://127.0.0.1:3110,http://localhost:3120,http://127.0.0.1:3120").split(","),
  migrationsDir: resolve(root, "db/migrations"),
  deploymentsDir: process.env.DEPLOYMENTS_DIR ?? resolve(root, "deployments"),
  // The faucet mints test tokens and sends gas coin: testnet/local only, never on mainnet.
  faucetKey: (isMainnet ? "" : process.env.FAUCET_PRIVATE_KEY ?? (isLocal ? HARDHAT_KEY0 : testKey)) as `0x${string}` | "",
  faucetEnabled: !isMainnet && (process.env.FAUCET_ENABLED ? process.env.FAUCET_ENABLED === "true" : true),
  faucetCooldownSec: Number(process.env.FAUCET_COOLDOWN_SEC ?? (isLocal ? 5 : 86_400)),
  faucetUsdPerClaim: Number(process.env.FAUCET_USD_PER_CLAIM ?? (isLocal ? 10 : 1000)),   // USD value of one test-token claim (tests keep 10)
  // fixed claim amounts per token symbol ("tWBTC=0.3,NOVA=2000"); every other token pays faucetUsdPerClaim worth at its price
  faucetAmounts: Object.fromEntries(String(process.env.FAUCET_AMOUNTS ?? (isLocal ? "" : "tWBTC=0.3")).split(",").map((p) => p.trim().split("=").map((x) => x.trim())).filter((kv) => kv.length === 2 && kv[0] && Number(kv[1]) > 0)) as Record<string, string>,
  // native coin sent with each faucet claim, for gas; empty = the chain's own default from the registry
  faucetEthAmount: process.env.FAUCET_ETH_AMOUNT ?? "",
  // keeper: fills limit orders / runs DCA plans. On testnets it falls back to the faucet key (txs are serialized per chain).
  // On mainnet it never falls back to another key: it needs its own KEEPER_PRIVATE_KEY.
  keeperKey: (process.env.KEEPER_PRIVATE_KEY ?? (isMainnet ? "" : isLocal ? HARDHAT_KEY19 : testKey)) as `0x${string}` | "",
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
  // wallets that own the on-chain contracts: each chain's deployer is always one. They are used for on-chain actions, never to sign in.
  adminAddresses: (process.env.ADMIN_ADDRESSES ?? "").split(",").map((a) => a.trim().toLowerCase()).filter(Boolean),
  // real market prices (Binance/CoinGecko) for the test tokens: on for public testnets, off for the local test chain
  // (its prices are fixed so tests are repeatable) and off on mainnet (real pools set the prices there)
  marketPrices: (process.env.MARKET_PRICES ?? (chainEnv === "testnet" ? "1" : "0")) === "1",
  marketPriceEveryMs: Number(process.env.MARKET_PRICE_EVERY_MS ?? 60_000),
  faucetPerMin: Number(process.env.FAUCET_PER_MIN ?? (isLocal ? 600 : 20)),               // faucet claims per client per minute (strict on testnets)
  adminLoginPerMin: Number(process.env.ADMIN_LOGIN_PER_MIN ?? (isLocal ? 120 : 20)),   // sign-in attempts per client per minute
  adminSessionSec: Number(process.env.ADMIN_SESSION_SEC ?? 8 * 3600),
  isLocal,
  isMainnet,
};
