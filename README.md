# NovaSwap: DEX demo

A Uniswap V2-style swap exchange built for client demos. It is a monorepo: Solidity contracts, a Go indexer, a Node API and a Next.js UI, all backed by PostgreSQL. The design and roadmap are in [DEX_ARCHITECTURE_PLAN.md](DEX_ARCHITECTURE_PLAN.md).

```
contracts/        Hardhat: Factory, Pair, Router, WETH9, TestToken, LimitOrderBook, DcaVault, LpFarm, TokenLaunchpad + tests, deploy and seed scripts
services/indexer/ Go: chain events -> Postgres (swaps, liquidity, candles, TVL, prices, LP positions, limit orders, DCA plans)
services/api/     Node/Fastify: REST + SSE, best-route finder, faucet, keeper (fills limit orders, runs DCA), farms, launches, /v1/swap
apps/web/         Next.js 16 customer UI (landing page, swap + limit + recurring, pools, liquidity, farms, launch, portfolio, explore, history, faucet)
apps/admin/       Next.js 16 operator console, a separate app on its own port (overview, farms, orders & plans, tokens, audit log)
e2e/              Playwright end-to-end tests
db/migrations/    SQL schema
```

## Features

Built from the reference list in [exchangelist.md](exchangelist.md). The plan, and what was deliberately left out, is in [FEATURE_PLAN.md](FEATURE_PLAN.md).

| Feature | Where |
|---|---|
| Swap with best route, slippage, approvals | `/` |
| Token discovery (trending, new, gainers, losers) and risk warnings | `/explore`, token pages, swap banner |
| Portfolio: wallet + LP + staked LP, allocation | `/portfolio` |
| Limit orders (escrowed on-chain, filled by the keeper) | `/` Limit tab |
| Recurring buys / DCA with a price floor | `/` Recurring tab |
| Yield farms and NOVA staking | `/farms` |
| Token launchpad: token + pool + locked liquidity in one transaction | `/launch` |
| Swap API returning route and signable calldata, for integrators (no page in the customer UI) | `GET /v1/swap` |
| Admin console: health, keeper and faucet controls, order/plan monitor, farm management, token moderation, audit log | separate app on :3120 (all chains of the environment, chain selector + All chains page); e-mail + password or Google, wallet only for on-chain farm actions |

The keeper runs inside the API process. Locally it uses Hardhat account #19; on a testnet it falls back to the faucet key unless `KEEPER_PRIVATE_KEY` is set. It can never take funds: every contract sends the full swap output to the maker.

## Admin console (a separate app)

The operator console is its own application, `apps/admin`, on its own port (**http://localhost:3120**). It serves every network of the environment: pick the chain in its header, or open **All chains** for the totals and the health of each. It shares nothing with the customer app (`apps/web`) except the API and the chain: no common pages, navigation, wallet list or bundle. The customer app has no `/admin` route and no admin wallet option.

**Signing in.** Sign in with an e-mail and password. There is no shared or default login on a testnet or mainnet environment and the sign-in screen shows no credentials. The first `scripts/app.sh up` of an environment creates the admin account: it generates a strong password, prints it once in the terminal, and keeps only a salted scrypt hash in `.run/<env>-admin.users` (mode 600). To choose your own, or to rotate it later:

```bash
ADMIN_EMAIL=you@company.com ADMIN_PASSWORD='a long passphrase, 12+ chars' CHAIN_ENV=testnet scripts/app.sh admin-password
CHAIN_ENV=testnet scripts/app.sh restart-api                                  # the API reads it at start
```

(`ADMIN_USERS="email=<hash>,..."` also works if you manage hashes yourself; `pnpm --filter @dex/api admin:hash 'password'` prints one.) The only built-in account is the developer chain's, used by the automated tests, and it does not exist in the testnet or mainnet environments.

No wallet is needed to get in, and every page except the on-chain farm controls works without one. To change a farm, click **Connect wallet** and connect the contract owner's wallet (the deployer). Wallets on a testnet are real ones: MetaMask or any WalletConnect wallet.

Security: the API keeps only password hashes, compares them in constant time, answers "Wrong e-mail or password" without saying which part was wrong, and locks an e-mail for a minute after 5 wrong tries. Every admin response is sent with `Cache-Control: no-store`; the API and both apps send `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff` and a strict referrer policy, so the console cannot be framed or sniffed. Browser calls are accepted only from the app and admin origins (`CORS_ORIGINS`).

**Optional: also allow Google (Gmail) sign-in**
1. In Google Cloud Console, create an OAuth client of type *Web application* and add your admin URL (for example `https://admin.yourcompany.com`, and `http://localhost:3120` for testing) under *Authorized JavaScript origins*. No client secret is needed.
2. Start the API with `GOOGLE_CLIENT_ID=<that client id>` and `ADMIN_EMAILS=you@gmail.com,colleague@company.com`.
3. The admin app reads the client id from the API, so nothing else to configure. The server verifies Google's signature, audience, issuer, expiry and that the e-mail is verified, then checks the allow-list. Anything else is refused.

| Page | What you can do |
|---|---|
| Overview | Database, RPC and indexer health, TVL and volume, keeper and faucet status and gas balances, farm reward runway, contract addresses. **Pause or resume the keeper** and **turn the faucet on or off** |
| Farms | Change the emission rate, change a farm's allocation points, add a farm for a pool, fund the farm with NOVA. These are on-chain transactions signed by your wallet, and the contract only accepts them from its owner |
| Orders & plans | Every user's limit orders and recurring buys, with status filters |
| Tokens | **Flag** a token (a high-risk warning everywhere in the customer app) or **hide** it (also removed from lists). Launchpad tokens are listed with their liquidity-lock status for review |
| Audit log | Who did what and when. On-chain actions include the transaction hash, which the server checks was really sent by that admin |

Who is an admin: the accounts in `ADMIN_USERS` (password) and the Google accounts in `ADMIN_EMAILS` (comma separated). Separately, the *owner wallets* (the deployer from the deployment file plus `ADMIN_ADDRESSES`) are the only wallets whose on-chain actions are accepted into the audit log; they are never used to sign in. Sessions last 8 hours (`ADMIN_SESSION_SEC`), are kept per browser tab, and are signed with `ADMIN_SECRET`; if that is unset a random secret is used and everyone is signed out when the API restarts. Set `ADMIN_SECRET` on any shared deployment. Sign-in attempts are limited per client (`ADMIN_LOGIN_PER_MIN`, 20 by default off a local chain). The console sends `noindex` so search engines skip it, and the API only accepts its browser calls from the origins in `CORS_ORIGINS` (3110 and 3120 locally).

Flagging or hiding a token is an off-chain label. It does not and cannot stop on-chain trading, because the exchange is non-custodial.

For a real deployment, host `apps/admin` on a different domain from the customer app (for example `admin.example.com`) and put it behind your own access control (VPN or SSO) as well. The wallet sign-in is the second lock, not the only one.

## Run it

**One application, every network.** A single API, a single Go indexer (one worker per chain), one customer app (:3110) and one admin console (:3120) serve every chain of an *environment*. The environment is one switch, `CHAIN_ENV`, and it decides which networks exist; the user switches between them inside the app (header network menu), with no reload, no other port and no other stack. The same model as the CEX application.

| `CHAIN_ENV` | Networks live | Database | Use |
|---|---|---|---|
| `testnet` (default) | Sepolia, BNB Smart Chain testnet | `dex_testnet` | demos and development |
| `mainnet` | Ethereum, BNB Smart Chain | `dex_mainnet` | production (refused without `ALLOW_MAINNET=true`) |
| `local` | one Hardhat dev chain | `dex_local` | automated tests only |

Prerequisites: Node 20+, pnpm, Go 1.22+, Docker (for Postgres), and a funded TEST wallet on each testnet (see [Deploying to a chain](#deploying-to-a-chain)).

```bash
pnpm install
docker compose -f infra/docker-compose.yml up -d        # Postgres on :5433
export DEPLOYER_PRIVATE_KEY=0x...                       # throw-away test wallet; read from the shell only, never stored
CHAIN_ENV=testnet scripts/app.sh up                     # app :3110  admin :3120  API :4110
CHAIN_ENV=testnet scripts/app.sh status | down | restart-api
```

Open http://localhost:3110. The network menu in the header switches between Sepolia and BNB testnet; the choice is remembered. Connect MetaMask (or any WalletConnect wallet): the app asks the wallet to switch to the chain you picked. Use the **Faucet** page for test tokens and a little gas coin. Logs and pidfiles are in `.run/`. Without `DEPLOYER_PRIVATE_KEY` the testnet app runs read-only (no faucet, no keeper).

**How the chains are kept apart.** Each chain has its own Postgres *schema* (`sepolia`, `bsc_testnet`, ...) inside the environment's database, its own RPC client, faucet, keeper and market-price cache. A request names its chain with `?chain=<id>` (or an `x-chain` header); without one it uses `DEFAULT_CHAIN`. `GET /v1/chains` lists the environment's chains and their status.

**Guards.** `CHAIN_ENV=mainnet` needs `ALLOW_MAINNET=true`, a `KEEPER_PRIVATE_KEY` of its own (the deployer key is never reused) and its own database. A database is marked with its environment on first start and the API and indexer refuse to start against a database marked for another one. The faucet and market-price simulation are never active on mainnet, and a chain with no deployment file, no RPC or the wrong chain id is simply left out (not fatal). Set `<PREFIX>_RPC_URL` (and `_FALLBACK`) to use your own RPC, e.g. `SEPOLIA_RPC_URL`, `BSC_TESTNET_RPC_URL`, `ETHEREUM_RPC_URL`, `BSC_RPC_URL`; `<PREFIX>_ENABLED=false` switches a chain off. See [.env.example](.env.example).

**Going to production.** Deploy the contracts on each mainnet (`deployments/ethereum.json`, `deployments/bsc.json`), then run `CHAIN_ENV=mainnet ALLOW_MAINNET=true KEEPER_PRIVATE_KEY=... scripts/app.sh up`. Until a mainnet has a deployment file it stays off. Nothing is deployed on any mainnet today, and the contracts have not been audited.

### Developer chain (tests only)

A local Hardhat chain exists only because the automated tests need to fast-forward time (limit-order expiry, DCA schedules). It is not part of the product. `pnpm stack:up` (`CHAIN_ENV=local`: hardhat node, deploy, seed, indexer, API, web, admin), `pnpm stack:reseed`, `pnpm stack:down`. It has a one-click "Demo Wallet" and a built-in test admin that exist only there. It uses the same ports as the testnet app, so run one at a time.

## Tests

```bash
pnpm test:contracts            # 64 Hardhat tests (AMM, limit orders, DCA, farm, launchpad)
pnpm --filter @dex/api test    # 41 tests (route finder, risk rules, admin sessions, chain registry)
(cd services/indexer && go test ./...)   # event signatures, ABI parity, config
pnpm stack:reseed && (cd e2e && npx playwright test)   # customer-app browser tests against the live stack
pnpm test:admin                # admin console browser tests (run after the line above)
```

Testnet suite (needs `CHAIN_ENV=testnet scripts/app.sh up` running on :3110 / :4110):

```bash
(cd e2e && npx playwright test -c sepolia.config.ts)   # in-app network switch + 6 real-Sepolia tests: injected wallet, faucet, approve+swap, add/remove liquidity, ETH swap
```

The wallet tests use a fresh throwaway wallet each run, so no private key is needed in the test. The faucet pays for its gas. The network-switch tests are read-only.

Reseed before the local e2e run. The tests trade against real pool state, so price-impact assertions drift after many runs.

## Public test networks: Sepolia and BNB testnet (tBNB)

The `testnet` environment runs on public **test** networks, and real-money networks are never offered there (the mainnet entries only exist in the `mainnet` environment). The local Hardhat chain is only a developer and test tool.

| | Sepolia | BNB Smart Chain testnet |
|---|---|---|
| Chain id | 11155111 | 97 |
| Gas coin | ETH | **tBNB** |
| Wrapped coin | WETH | **WBNB** |
| Explorer | sepolia.etherscan.io | testnet.bscscan.com |
| Get gas coin | any Sepolia faucet | https://www.bnbchain.org/en/testnet-faucet |
| Database schema | `sepolia` | `bsc_testnet` |

Everything about a chain (ids, coin names, RPCs, explorer, environment) lives in one file, `packages/networks/src/index.ts`; the contracts scripts, API, indexer (via the generated `packages/networks/networks.json`), customer app and admin console all read it. Re-generate the JSON after editing it: `cd services/api && npx tsx ../../packages/networks/scripts/export.ts`.

### Deploying to a chain

`scripts/testnet.sh` does the per-chain maintenance; running the app is always `scripts/app.sh`. The deployer key is read from the environment only and is never written to any file. Use a throw-away TEST wallet.

```bash
export DEPLOYER_PRIVATE_KEY=0x...                     # a TEST wallet funded with the network's gas coin
scripts/testnet.sh bsc-testnet check                  # shows the address, its balance, and what is needed (computed from the live gas price)
scripts/testnet.sh bsc-testnet deploy                 # contracts: swap, limit orders, DCA, farms, launchpad -> deployments/bsc-testnet.json
scripts/testnet.sh bsc-testnet seed                   # pools, farms and a few starter swaps
CHAIN_ENV=testnet scripts/app.sh down && CHAIN_ENV=testnet scripts/app.sh up    # a chain goes live once its deployment file exists
```

Use `sepolia` instead of `bsc-testnet` for Sepolia. The same key also pays for the in-app faucet's gas drip and the order keeper. On testnet `up` also starts a **price keeper** that every 15 minutes (`SYNC_EVERY`) trades the pools of the chains in `PRICE_SYNC_CHAINS` (default `bsc-testnet`; add `sepolia` if you have the ETH, each trade costs it) back to the live market price.

**Real prices.** Pools are sized from live market prices (Binance public ticker, then its mirror, then CoinGecko; no key needed): BNB/ETH, BTC and LINK follow the real assets, stablecoins are $1 and NOVA is $0.50. The API polls the same sources every minute on public testnets, stores them in Postgres (`market_prices`, plus an hourly `market_price_history`) and serves them at `GET /v1/market` and as `marketPriceUsd` on tokens; the token page shows "pool is X% above/below market". The local test chain keeps fixed prices on purpose (repeatable tests); set `MARKET_PRICES=1` to force it on. Prices drift as people trade and as the market moves, so `scripts/testnet.sh <net> sync-prices` trades from the deployer wallet (minting test tokens as needed) until every pool whose tokens have a market price is back within 0.3% of it.

**Deep pools without spending testnet coin.** The wrapped coin (WBNB/WETH) is backed 1:1 by scarce testnet coin, so each public network also deploys a mintable stand-in (`mBNB` on BNB testnet, `mETH` on Sepolia) that follows the same real price. All the big pools (~$5M TVL) use the stand-in. Only two small pools hold the real wrapped coin (WBNB/tUSDC and WBNB/mBNB, 0.01 native coin each) so wrapping and native-coin swaps still work; large swaps against those two are thin by design. Put more in with `NATIVE_PER_POOL=0.1` before `seed` if you have the coin.

**Verify every pair on a live deployment:** with the app running, `DEPLOYER_PRIVATE_KEY=... scripts/testnet.sh bsc-testnet verify` swaps every ordered token pair through the swap API (about $0.10 each), checks that what arrived matches the quote, and so exercises the indexer and database too. On BNB testnet all 56 ordered pairs of the 8 tokens pass; pairs without a direct pool are routed through deep pools in up to 3 hops.

**Seeding is resumable.** A public RPC node sometimes fails a single transaction. `seed` records its stage (`pools`, `farm`, `swaps`) in `deployments/<net>.json` (addresses only) and retries failed steps, so re-running it continues instead of repeating liquidity.

**BNB testnet RPC:** `bsc-testnet-rpc.publicnode.com` is listed first because Binance's own seed nodes reject `eth_getLogs` ("limit exceeded"), which the indexer needs. Override with `RPC_URL`.

Notes:
- A re-deploy to a chain that already has `deployments/<network>.json` keeps a dated backup of the old file.
- Pools that include the wrapped coin are shallow, because the deployer's testnet coin is scarce (0.006 ETH or 0.01 tBNB per pool). Set `NATIVE_PER_POOL=0.05` before `seed` if you have more. The pools between test tokens hold $200k to $900k per side of minted tokens.
- The faucet also drips a little gas coin per claim (`FAUCET_ETH_AMOUNT`, 0.002 by default, 0 turns it off). Public chains can re-org, so the indexer waits for confirmations (2 on Sepolia, 3 on BNB testnet).
- There is no demo wallet and no demo admin on a testnet: use MetaMask or any WalletConnect wallet; it will offer to add or switch to the right network.
- Sepolia has been redeployed with the full build (stand-in pools, live prices); the previous version is kept in `deployments/sepolia.previous-*.json`.
- To host this later: build the apps with `NEXT_PUBLIC_CHAIN_ENV`, `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_USER_APP_URL` set to your addresses, and set `CORS_ORIGINS` on the API. One domain per app is enough: the networks are switched inside the app.

## Known limits (demo scope)

- Farms read state directly from the chain (not indexed), so farm TVL and APR are only as fresh as the 6 s page refresh.
- Launch history is read from the launchpad's events on each request (cached 3 s). That is fine for a demo but would need an indexer table at scale.
- Anyone can launch a token with any name. The risk banner and the 24h "new token" flag are the only guard; there is no name or symbol check.
- A limit order or DCA plan only executes while the API (keeper) is running.
- Single indexer instance. The API is rate-limited and CORS-restricted, and the admin console requires a password sign-in, but there is no per-user auth for the customer app (it is non-custodial: every action is signed by the user's own wallet).
- Quotes and swaps are verified on-chain, so swapping still works if the API is down.
- Seeded history is synthetic. It is generated by a random walk and then arbitrage-aligned.
- The contracts have not been audited.
