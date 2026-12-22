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
| Admin console: health, keeper and faucet controls, order/plan monitor, farm management, token moderation, audit log | separate app, http://localhost:3120 (e-mail + password or Google; wallet only for on-chain farm actions) |

The keeper runs inside the API process. Locally it uses Hardhat account #19; on a testnet it falls back to the faucet key unless `KEEPER_PRIVATE_KEY` is set. It can never take funds: every contract sends the full swap output to the maker.

## Admin console (a separate app)

The operator console is its own application, `apps/admin`, on its own port (**http://localhost:3120**). It shares nothing with the customer app (`apps/web`, port 3110) except the API and the chain: no common pages, navigation, wallet list or bundle. The customer app has no `/admin` route and no admin wallet option.

Open http://localhost:3120 and sign in with an **e-mail and password**. Locally the demo admin is:

| E-mail | Password |
|---|---|
| `admin@demo.com` | `Admin@123` |

(The sign-in screen shows this and has a "fill in" link on the local build.) No wallet is needed to get in, and every page except the on-chain farm controls works without one. When you want to change a farm, click **Connect wallet** (top right, or on the Farms page) and connect the contract owner's wallet. Locally choose **Demo Admin Wallet** (Hardhat account #0, the deployer and owner of the contracts); **Demo Other Wallet** shows what a non-owner sees.

Passwords are never stored: the API keeps only a salted scrypt hash per admin (`ADMIN_USERS`), checks it in constant time, answers "Wrong e-mail or password" without saying which part was wrong, and locks an e-mail for a minute after 5 wrong tries. The demo admin exists only on the local build. **For a real deployment** set your own: `pnpm --filter @dex/api admin:hash 'a long password'` prints a hash, then start the API with `ADMIN_USERS="you@company.com=<hash>"`. Without `ADMIN_USERS` there are no password admins.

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

## Run the demo (local chain)

Prerequisites: Node 20+, pnpm, Go 1.22+, Docker.

```bash
pnpm install
pnpm stack:up        # postgres -> hardhat node -> deploy -> seed 8 days of history -> indexer -> API -> web + admin console
pnpm stack:status
pnpm stack:reseed    # wipe and rebuild everything from scratch
pnpm stack:down
```

Open http://localhost:3110 (the landing page; **Launch app** goes to the swap at `/swap`). Click **Connect Wallet -> Demo Wallet** (local only), or use MetaMask on network `31337` / `http://127.0.0.1:8545`. Use the **Faucet** page to get test tokens.

Ports used: web 3110, admin console 3120, API 4110, chain 8545, Postgres 5433. Logs and pidfiles are in `.run/`.

## Tests

```bash
pnpm test:contracts            # 64 Hardhat tests (AMM, limit orders, DCA, farm, launchpad)
pnpm --filter @dex/api test    # 27 tests (route finder, risk rules, admin sessions)
(cd services/indexer && go test ./...)   # event signatures, ABI parity, config
pnpm stack:reseed && (cd e2e && npx playwright test)   # customer-app browser tests against the live stack
pnpm test:admin                # admin console browser tests (run after the line above)
```

Sepolia suite (needs the Sepolia stack from the section below running on :3111 / :4111):

```bash
(cd e2e && npx playwright test -c sepolia.config.ts)   # 6 tests: injected wallet, faucet (ETH + tokens), approve+swap, add/remove liquidity, ETH swap
```

It uses a fresh throwaway wallet each run, so no private key is needed. The faucet pays for its gas.

Reseed before the local e2e run. The tests trade against real pool state, so price-impact assertions drift after many runs.

## Sepolia testnet (deployed)

Chain 11155111, deploy block 12383929. Full list in `deployments/sepolia.json`.

| Contract | Address |
|---|---|
| Factory | `0xE003Fde59EBffB0F4c8409Bf77Fa39A3e3d75999` |
| Router | `0xFE311D95318A487E6d9d17D780Dc7F31fB9796eE` |
| WETH9 | `0x93cF78374a5E9923561E6d331E7E8e4ae3Be1678` |

Re-deploying or running your own copy (the key is read from the environment only; never commit it):

```bash
export DEPLOYER_PRIVATE_KEY=0x...            # funded with Sepolia ETH
pnpm --filter contracts deploy:sepolia       # writes deployments/sepolia.json
pnpm --filter contracts seed:sepolia         # mints test tokens + adds liquidity to 9 pools

createdb dex_sepolia                         # separate database
export DEPLOYMENT_FILE=$PWD/deployments/sepolia.json RPC_URL=https://ethereum-sepolia-rpc.publicnode.com
(cd services/api && DATABASE_URL=postgres://dex:dex@localhost:5433/dex_sepolia PORT=4111 \
   CORS_ORIGINS=http://localhost:3111 FAUCET_PRIVATE_KEY=$DEPLOYER_PRIVATE_KEY pnpm start)   # faucet key = token owner
(cd services/indexer && DATABASE_URL="postgres://dex:dex@localhost:5433/dex_sepolia?sslmode=disable" POLL_MS=6000 CONFIRMATIONS=2 go run .)
(cd apps/web && NEXT_PUBLIC_NETWORK=sepolia NEXT_PUBLIC_API_URL=http://localhost:4111 \
   NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID=<id> pnpm build && pnpm exec next start -p 3111)
```

Note that building for Sepolia overwrites `apps/web/config/deployment.json`. Before running the local dev stack again, run `NEXT_PUBLIC_NETWORK=local node apps/web/scripts/sync-deployment.mjs`.

The faucet also drips 0.002 ETH for gas per claim (`FAUCET_ETH_AMOUNT`, set to 0 to turn it off). On Sepolia we saw a real shallow reorg with `CONFIRMATIONS=0`. The indexer recovered by resyncing, but use `CONFIRMATIONS=2` on public networks.

The demo wallet is disabled outside local, so use MetaMask on Sepolia. Pools that include WETH are shallow (0.006 ETH each), because they are funded with real testnet ETH. The other pools hold $300k to $900k per side of minted test tokens. Mainnet needs audited contracts and real tokens. See the plan.

The Sepolia deployment above is the first version: it has the swap and liquidity contracts only. Limit orders, DCA, farms and the launchpad are deployed on the local chain; redeploying to Sepolia is a separate step.

## Known limits (demo scope)

- Farms read state directly from the chain (not indexed), so farm TVL and APR are only as fresh as the 6 s page refresh.
- Launch history is read from the launchpad's events on each request (cached 3 s). That is fine for a demo but would need an indexer table at scale.
- Anyone can launch a token with any name. The risk banner and the 24h "new token" flag are the only guard; there is no name or symbol check.
- A limit order or DCA plan only executes while the API (keeper) is running.
- The backend is intentionally basic: no auth and a single indexer instance.
- Quotes and swaps are verified on-chain, so swapping still works if the API is down.
- Seeded history is synthetic. It is generated by a random walk and then arbitrage-aligned.
- The contracts have not been audited.
