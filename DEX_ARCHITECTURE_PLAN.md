# DEX Swap Exchange — Architecture & Development Plan

| | |
|---|---|
| **Document type** | Architecture + development plan |
| **Target** | Phase 1: client demo on **testnet (Sepolia)**. Phase 2: full-fledged production on **mainnet** |
| **Stack** | Next.js (frontend) · Node.js (API) · Go (indexer / workers) · PostgreSQL · Solidity (contracts) |
| **Status** | Draft v0.1 — for review |

---

## 1. Goal and scope

### 1.1 What we are building
A decentralized token-swap exchange (DEX): users connect a wallet, pick two tokens, see a live quote, and swap on-chain. They can also add/remove liquidity and view pools, prices and their own history.

### 1.2 Phase 1 — Client demo (this plan's focus)
- **UI is the priority.** It must look finished, respond instantly, and never dead-end in front of a client.
- Swaps are **real on-chain transactions on Sepolia**, not fakes. This is what makes the demo credible.
- The backend is **deliberately thin**: just enough to feed the UI (token list, pool stats, charts, history, faucet).
- No audits, no KYC, no fiat, no governance, no tokenomics.

### 1.3 Phase 2 — Production (later)
Same architecture, hardened: audited contracts, mainnet deployment, real RPC infra, monitoring, rate limiting, multi-chain. The design choices below are made so Phase 2 is *an upgrade of this codebase*, not a rewrite.

### 1.4 Explicit non-goals for Phase 1
Order-book trading, perpetuals, cross-chain bridging, fiat on-ramp, governance/token launch, mobile app, full auth/accounts (wallet address is the identity).

---

## 2. DEX landscape analysis

### 2.1 Types of DEX

| Model | Examples | How it works | Fit for us |
|---|---|---|---|
| **Constant-product AMM** (x·y=k) | Uniswap V2, SushiSwap, PancakeSwap | Liquidity pools; price set by reserve ratio | ✅ **Best fit for demo** — simple, well understood, easy to explain to a client |
| **Concentrated-liquidity AMM** | Uniswap V3/V4, Aerodrome Slipstream | LPs choose price ranges; capital efficient | ⏭ Phase 2 candidate — much more complex UI/math |
| **Stable-swap AMM** | Curve | Low-slippage curve for pegged assets | ⏭ Optional later (stablecoin pairs) |
| **Order-book DEX** | dYdX, Hyperliquid, Serum | On-chain/off-chain matching engine | ❌ Needs a matching engine; out of scope |
| **Aggregator / router** | 1inch, 0x, Matcha, Jupiter | Finds best route across many DEXs | ⏭ Phase 2 — can sit on top of our AMM |
| **RFQ / intent-based** | CowSwap, UniswapX | Market makers/solvers fill signed orders | ❌ Out of scope |

### 2.2 Features found in a typical full DEX

| Area | Features | Phase 1 demo | Phase 2 |
|---|---|:-:|:-:|
| **Swap** | Token select, quote, price impact, slippage, deadline, approve+swap, multi-hop routing, ETH wrap/unwrap, tx status | ✅ | ✅ |
| **Liquidity** | Add/remove liquidity, LP positions, fees earned | ✅ | ✅ |
| **Pools / Explore** | Pool list, TVL, 24h volume, APR, token pages | ✅ | ✅ |
| **Charts** | Price chart (candles), volume, TVL history | ✅ (seeded + indexed) | ✅ |
| **Wallet** | Connect (MetaMask, WalletConnect, Coinbase), network switch, balances | ✅ | ✅ |
| **History** | User swap / liquidity history | ✅ | ✅ |
| **Faucet** | Mint test tokens (testnet only) | ✅ | ❌ (removed on mainnet) |
| **Token list** | Curated list, search, import by address | ✅ (curated) | ✅ + import with warnings |
| **Settings** | Slippage, deadline, theme, expert mode | ✅ | ✅ |
| **Limit orders / TWAP** | Off-chain keeper + signed orders | ❌ | ⏭ |
| **Farming / staking** | Reward emissions | ❌ | ⏭ (if tokenomics needed) |
| **Analytics / admin** | Protocol dashboards, fee switch | ❌ (basic only) | ✅ |
| **Security / compliance** | Audit, token-risk scanning, geo-blocking, MEV protection | ❌ | ✅ |

---

## 3. Key decisions (with recommendations)

| # | Decision | Recommendation | Why |
|---|---|---|---|
| D1 | Which testnet | **Sepolia** | The standard Ethereum testnet for app developers; best wallet/RPC/faucet support. Goerli and Holesky are deprecated. |
| D2 | Use existing Uniswap deployments or deploy our own | **Deploy our own AMM (Uniswap V2-style) + our own test tokens** | On a testnet, public pools are empty or have unreliable tokens. Owning the contracts and tokens guarantees liquidity, stable prices and a working swap every time. Official Uniswap addresses on Sepolia should be verified from their docs before relying on them. |
| D3 | AMM model | **Constant product (V2-style)** | Smallest contract surface, clear UI, easiest to extend. |
| D4 | Chain strategy | **EVM, Ethereum Sepolia first**, config-driven chain list | Mainnet move = new config + redeploy. L2 (Base/Arbitrum) possible later because the code stays EVM. |
| D5 | Contract tooling | **Hardhat + TypeScript** (Foundry for fuzz tests in Phase 2) | The team is already JS/TS; Hardhat integrates with the Node tooling. |
| D6 | Wallet/web3 libs | **wagmi + viem + RainbowKit** (or Reown AppKit) | Standard, typed hooks; supports Next.js App Router with cookie-based SSR hydration. |
| D7 | Where does Go fit | **Chain indexer + price/candle aggregator** (long-running workers) | Go is a strong fit for concurrent, long-running event ingestion. |
| D8 | Where does Node fit | **REST API / BFF for the frontend** (+ faucet endpoint) | Same language as the frontend; share types; fast to build. |
| D9 | Database | **PostgreSQL** (single instance) | Relational data (pools, swaps, candles). Add TimescaleDB extension later if candle volume demands it. |
| D10 | Licensing | **Review before mainnet** | Uniswap V2 core is GPL-3.0 and V3 is BUSL-1.1. Fine for a demo; a commercial mainnet product needs a legal decision (fork under GPL, write original contracts, or license). |

> **Open items for you to confirm** are listed in section 14.

---

## 4. High-level architecture

```
                         ┌────────────────────────────────────┐
                         │            USER BROWSER            │
                         │  Next.js app (React, TypeScript)   │
                         │  wagmi + viem + RainbowKit         │
                         └───────┬──────────────────┬─────────┘
                                 │ REST (JSON)      │ JSON-RPC (reads, txs)
                                 │ + SSE/WebSocket  │ via wallet + public RPC
                                 ▼                  ▼
              ┌──────────────────────────┐   ┌──────────────────────────┐
              │   NODE.JS API (BFF)      │   │   SEPOLIA TESTNET        │
              │   Fastify/Express + TS   │   │   (RPC: Alchemy/Infura/  │
              │   tokens, pools, charts, │   │    public node)          │
              │   history, faucet, quote │   │                          │
              └─────┬──────────────┬─────┘   │  ┌────────────────────┐  │
                    │ SQL          │ sign &  │  │ Factory            │  │
                    │              │ send    │  │ Router             │  │
                    ▼              │ (faucet)│  │ Pair (per pool)    │  │
              ┌───────────────┐    └────────►│  │ WETH9              │  │
              │  POSTGRESQL   │              │  │ Test ERC-20s       │  │
              │  tokens,pools │              │  │ Faucet (optional)  │  │
              │  swaps,candles│              │  └────────────────────┘  │
              │  positions    │              └───────────▲──────────────┘
              └───────▲───────┘                          │ events (getLogs /
                      │ SQL (writes)                     │ eth_subscribe)
              ┌───────┴──────────────────────────────────┴──┐
              │              GO INDEXER SERVICE             │
              │  • block/log ingestion (Swap, Mint, Burn,   │
              │    Sync, PairCreated)                       │
              │  • reorg-safe cursor                        │
              │  • candle + TVL + volume aggregation        │
              └─────────────────────────────────────────────┘
```

### 4.1 Design principles
1. **The chain is the source of truth.** The backend never decides balances or prices; it only *indexes and presents*. Users sign everything from their own wallet.
2. **Reads for the swap itself go to the chain** (reserves, allowances, balances, quotes via the Router's view functions). This keeps the swap flow correct even if our backend is down.
3. **The backend powers everything "around" the swap**: lists, charts, stats, history.
4. **Config-driven networks.** Chain ID, RPC URLs, contract addresses and token lists live in one config per environment (`sepolia`, later `mainnet`).
5. **Stateless services.** Node API and Go workers can be restarted/scaled freely; all state is in Postgres + the chain.

---

## 5. Component design

### 5.1 Frontend — Next.js (the demo's main deliverable)

**Tech:** Next.js (App Router) · TypeScript · Tailwind CSS · shadcn/ui (or Radix) · wagmi · viem · RainbowKit · TanStack Query · lightweight-charts (TradingView) · Zustand (UI state) · Framer Motion (small transitions).

> Pin exact versions at project start (`npm view <pkg> version`) — these libraries move quickly.

**Pages / routes**

| Route | Purpose |
|---|---|
| `/swap` (home) | Swap card: token in/out, amount, quote, price impact, slippage, route, confirm modal, status toasts |
| `/pools` | Pool list (TVL, volume 24h, fees, APR) with search/sort |
| `/pools/[address]` | Pool detail: chart, stats, recent transactions, add-liquidity CTA |
| `/liquidity` | My positions, add/remove liquidity |
| `/explore` | Top tokens / top pools / global stats |
| `/tokens/[address]` | Token page: price chart, pools, transactions |
| `/history` | Connected wallet's activity |
| `/faucet` | Mint demo tokens (testnet only; hidden when `NETWORK=mainnet`) |

**Swap flow (UI state machine)**
```
idle → enterAmount → quoting → ready
  ready → needsApproval → approving → approved → ready
  ready → confirm modal → awaitingWallet → pending(txHash) → success | failed
```
Every state has explicit UI: skeleton loaders, disabled-with-reason buttons ("Insufficient balance", "Select a token", "Switch to Sepolia"), and error messages translated from raw RPC errors.

**Demo-quality UX requirements**
- Dark/light theme, responsive (desktop + mobile), smooth skeletons, no layout jumps.
- Debounced quoting (~300 ms), request cancellation, optimistic balance refresh after receipt.
- Wrong-network banner with one-click "Switch to Sepolia".
- Transaction toasts linking to Sepolia Etherscan.
- A **"Demo mode"** flag (env var): preloads a known-good token pair, hides developer-only errors, and pre-fills a sensible amount.
- Cookie-based wagmi SSR hydration so there is no wallet-connection flicker on page load.

**Folder layout**
```
apps/web/
  app/                    # routes (App Router)
  components/             # swap/, pools/, charts/, common/, layout/
  lib/
    web3/                 # wagmi config, ABIs, contract addresses, hooks
    api/                  # typed client for the Node API
    utils/                # formatting, bignumber helpers
  hooks/                  # useQuote, useSwap, useAllowance, usePools ...
  config/                 # network config (sepolia.ts, mainnet.ts)
  styles/
```

### 5.2 Smart contracts — Solidity

**Deployed set (Phase 1)**

| Contract | Role |
|---|---|
| `UniswapV2Factory`-style **Factory** | Creates pairs, tracks all pools |
| **Pair** (one per token pair) | Holds reserves, mints/burns LP tokens, executes swaps, 0.3% fee |
| **Router02**-style **Router** | User entry point: `swapExactTokensForTokens`, `swapExactETHForTokens`, `addLiquidity`, `removeLiquidity`, multi-hop path support, slippage + deadline checks |
| **WETH9** | Wrapped native token (Sepolia already has a canonical WETH; reuse or deploy our own) |
| **Test ERC-20 tokens** | e.g. `tUSDC` (6 decimals), `tUSDT`, `tDAI`, `tWBTC` (8 decimals), `tLINK` — different decimals on purpose, to exercise UI formatting |
| **Faucet** (optional) | Rate-limited `claim()` that mints test tokens; alternatively tokens expose a public `mint` |
| **Multicall3** | Batch reads (balances, reserves) to cut RPC calls |

**Rules**
- Tokens are clearly labeled **"TEST"** in names/symbols to avoid confusion with real assets.
- Seed script creates pools and adds initial liquidity at **realistic ratios** (e.g. ETH ≈ market price) so the demo looks natural.
- Deploy script outputs `deployments/sepolia.json` (addresses + deploy block) → consumed by frontend, Node and Go. **Single source of truth for addresses.**
- Verify all contracts on Etherscan (Sepolia).

### 5.3 Node.js API (thin BFF)

**Tech:** Node LTS · TypeScript · Fastify (or Express/NestJS if the team prefers) · Zod validation · `pg`/Drizzle or Prisma · viem (server-side reads + faucet signing) · Pino logging.

**Responsibilities**
- Serve token list, pool list/detail, stats, candles, and wallet history from Postgres.
- Faucet endpoint (rate-limited per address and IP) — only on testnet.
- Optional `/quote` endpoint (multi-hop best route computed server-side from indexed reserves) — frontend can also compute directly from chain; the endpoint exists mainly to showcase the architecture and to be the seam where a real router/aggregator goes in Phase 2.
- Push live updates via **SSE** (simple) or WebSocket (price ticks, new swaps).

**Endpoints (v1)**

| Method | Path | Description |
|---|---|---|
| GET | `/v1/config` | Chain ID, contract addresses, feature flags |
| GET | `/v1/tokens` | Token list (address, symbol, decimals, logo, price USD) |
| GET | `/v1/tokens/:address` | Token detail + stats |
| GET | `/v1/pools` | Pools with TVL, volume, fees, APR (pagination, sort) |
| GET | `/v1/pools/:address` | Pool detail |
| GET | `/v1/pools/:address/candles?interval=1h&from=&to=` | OHLCV candles |
| GET | `/v1/pools/:address/transactions` | Recent swaps/mints/burns |
| GET | `/v1/stats/global` | Total TVL, 24h volume, tx count |
| GET | `/v1/accounts/:address/history` | Wallet activity |
| GET | `/v1/accounts/:address/positions` | LP positions |
| GET | `/v1/quote?tokenIn=&tokenOut=&amountIn=` | Best route + expected out (optional) |
| POST | `/v1/faucet` | `{ address, token }` → mints test tokens (testnet only) |
| GET | `/v1/stream` | SSE: live swaps/price ticks |
| GET | `/healthz` | Liveness + indexer lag |

**Folder layout**
```
services/api/
  src/
    routes/        # one file per resource
    modules/       # tokens, pools, stats, faucet, quote
    db/            # schema, queries, migrations
    chain/         # viem client, ABIs
    plugins/       # rate-limit, cors, error handler
    config/
```

### 5.4 Go indexer service

**Tech:** Go · `go-ethereum` (`ethclient`) · `pgx` · `zerolog`/`slog` · `goose`/`golang-migrate`.

**Why Go:** concurrent block/log ingestion, low memory, a single static binary — and it becomes the base of the Phase 2 production indexer.

**Responsibilities**
1. **Ingest** events from Factory (`PairCreated`) and each Pair (`Swap`, `Mint`, `Burn`, `Sync`, `Transfer`).
   - *Backfill* with `FilterLogs` in block ranges from the deploy block (respect provider range limits; chunk the queries).
   - *Live tail* via `SubscribeFilterLogs` over WebSocket, with automatic reconnect and a polling fallback.
2. **Reorg safety:** logs carry a `removed` flag; keep a block-hash cursor, process with a confirmation depth (e.g. 2–6 blocks on testnet), and roll back affected rows when a reorg is detected.
3. **Idempotent writes:** unique key `(tx_hash, log_index)` so replays never duplicate data.
4. **Aggregate:** maintain `pools` (reserves, TVL, price), roll up `candles` (1m/5m/1h/1d), daily volume, and LP positions.
5. **Price/USD valuation:** derive USD prices through a stablecoin anchor pair (e.g. `tWETH/tUSDC`); on testnet there is no external oracle.
6. **Expose** a `/healthz` + lag metric (latest chain block vs. last indexed block).

**Folder layout**
```
services/indexer/
  cmd/indexer/main.go
  internal/
    chain/        # rpc client, log fetcher, subscription, reorg handling
    decoder/      # ABI event decoding
    store/        # Postgres repository
    aggregate/    # candles, TVL, volume
    config/
  migrations/
```

### 5.5 Data store — PostgreSQL

**Core schema (simplified)**

```sql
tokens        (address PK, symbol, name, decimals, logo_url, is_test bool)
pools         (address PK, token0, token1, reserve0 numeric, reserve1 numeric,
               total_supply numeric, tvl_usd numeric, created_block, created_at)
swaps         (id PK, tx_hash, log_index, pool, sender, recipient,
               amount0_in, amount1_in, amount0_out, amount1_out,
               amount_usd, block_number, block_time,
               UNIQUE (tx_hash, log_index))
liquidity_events (id PK, tx_hash, log_index, pool, provider, kind 'mint'|'burn',
               amount0, amount1, lp_amount, block_number, block_time)
candles       (pool, interval, bucket_start, open, high, low, close,
               volume_usd, PRIMARY KEY (pool, interval, bucket_start))
pool_day_data (pool, day, volume_usd, fees_usd, tvl_usd, tx_count)
lp_positions  (pool, owner, lp_balance numeric, PRIMARY KEY (pool, owner))
indexer_state (key PK, last_block bigint, last_block_hash, updated_at)
faucet_claims (address, token, claimed_at, ip)
```
Notes: use `numeric` for token amounts (never floats); index `swaps(pool, block_time)`, `swaps(sender)`, `candles(pool, interval, bucket_start)`.

---

## 6. Core user flows

### 6.1 Swap
```
1. User selects tokens A → B and enters amount.
2. Frontend reads reserves (Router.getAmountsOut / Multicall) → expected output.
3. UI computes price impact, min received = out × (1 − slippage), shows route.
4. If allowance(A, Router) < amount → "Approve A" → wallet tx → wait receipt.
5. User confirms → Router.swapExactTokensForTokens(amountIn, minOut, path, to, deadline).
6. UI shows pending → on receipt: success toast, balances refresh.
7. Go indexer picks up the Swap event → DB → charts / history / stats update.
```

### 6.2 Add liquidity
Pick two tokens → enter one amount, the other is auto-calculated from the pool ratio (or free input for a new pool) → approve both → `Router.addLiquidity` → LP tokens minted → position appears under `/liquidity`.

### 6.3 Faucet
Connect wallet → pick token → `POST /v1/faucet` (or contract `claim()`) → tokens arrive → balance refreshes.
*Gas ETH is not mintable* — see risk R2.

---

## 7. Testnet strategy

| Item | Plan |
|---|---|
| Network | Ethereum **Sepolia** (chain id `11155111`) |
| RPC | Paid-tier free plan from a provider (Alchemy / Infura / QuickNode) for both HTTP and WebSocket; public RPC as fallback. Keep keys server-side where possible. |
| Gas ETH | Sepolia ETH comes from public faucets, which are often rate-limited or require conditions. **Pre-fund the demo wallets** (and the faucet signer) days ahead. |
| Tokens | Own test tokens with open/limited mint → unlimited demo supply |
| Liquidity | Seed script gives every pool realistic depth so price impact on demo-size trades stays small (<0.5%) |
| Explorer | Sepolia Etherscan links on every tx |
| Config | `NEXT_PUBLIC_NETWORK=sepolia` switches addresses, RPC, faucet visibility and the "TESTNET" banner |
| Banner | A permanent "Testnet — tokens have no value" ribbon so nobody mistakes it for a live product |

### 7.1 Demo resilience plan (so the client demo never fails)
1. **Pre-recorded fallback** — screen-record a full successful run as a backup.
2. **Two demo wallets** funded with ETH + all tokens, already connected and approved on the main pair (skips one wallet popup).
3. **Health badge** in the UI footer (RPC latency, indexer lag) — spot problems before the client does.
4. **Seeded history**: backfill chart/transaction data so charts are rich on day one rather than empty; clearly flag seeded data as demo data in the DB (`is_seed` column) so it can be purged.
5. **RPC fallback list** in the wagmi transport (primary → secondary) so one provider outage doesn't stop the demo.
6. **Dry-run the exact demo script** on the actual demo machine and network the day before.

---

## 8. Repository structure (monorepo)

```
dex-application/
├── apps/
│   └── web/                  # Next.js frontend
├── services/
│   ├── api/                  # Node.js API
│   └── indexer/              # Go indexer
├── contracts/                # Hardhat project: contracts, tests, deploy, seed scripts
├── packages/
│   ├── abi/                  # Generated ABIs + typed addresses (shared by web + api)
│   └── config/               # Shared network config (sepolia / mainnet)
├── deployments/
│   └── sepolia.json          # Contract addresses + deploy blocks
├── infra/
│   ├── docker-compose.yml    # postgres + api + indexer (+ web) for local/dev
│   └── env/                  # .env.example per service
├── docs/
└── DEX_ARCHITECTURE_PLAN.md
```
Tooling: **pnpm workspaces** (+ Turborepo optional) for JS/TS, standard Go module for the indexer, GitHub Actions for CI.

---

## 9. Development plan (phased)

> Durations assume **~3–4 engineers** (1 contracts/Go, 1 backend/Node, 2 frontend). Adjust to your actual team. Frontend work starts early against mocked data and then switches to real endpoints.

### Phase 0 — Foundations *(≈ 3–4 days)*
- Monorepo, linting, CI, Docker Compose (Postgres), env conventions.
- Design system: tokens, theme, base components (Figma or direct in code).
- Pick RPC provider, create deployer + faucet wallets, fund with Sepolia ETH.
- **Exit:** `pnpm dev` starts web + api + db locally.

### Phase 1 — Contracts on Sepolia *(≈ 1 week)*
- Factory/Pair/Router/WETH, test tokens, faucet.
- Unit tests (swap math, fees, slippage reverts, add/remove liquidity).
- Deploy + verify on Etherscan; write `deployments/sepolia.json`.
- Seed script: create pools, add liquidity, run a few swaps.
- **Exit:** a swap works via a script on Sepolia; addresses published to the monorepo.

### Phase 2 — Swap UI, fully on-chain *(≈ 1.5 weeks, overlaps Phase 1)*
- Wallet connect, network guard, token selector, balances.
- Quote, slippage, price impact, approve → swap flow, tx toasts.
- Loading/empty/error states for every case.
- **Exit:** client-presentable swap page working end-to-end **without any backend**. This is the demo's core, and it is safe even if the backend isn't ready.

### Phase 3 — Indexer + API *(≈ 1.5 weeks, parallel with Phase 2)*
- Go: backfill + live tail + reorg-safe cursor; write swaps/pools/liquidity.
- Go: aggregators for candles, TVL, volume.
- Node: endpoints from §5.3, rate limiting, error shape, OpenAPI spec.
- **Exit:** `/v1/pools`, `/candles`, `/history` return real indexed data.

### Phase 4 — Pools, liquidity, analytics UI *(≈ 1.5 weeks)*
- Pools list/detail, charts, Explore page, token pages.
- Add/remove liquidity, My Positions, History page.
- Live updates (SSE) for new swaps/price.
- **Exit:** every nav item in the product is functional.

### Phase 5 — Demo polish & hardening *(≈ 1 week)*
- Visual polish, animations, responsive pass, accessibility basics.
- Demo mode, seeded history, health badge, RPC fallback, error copywriting.
- Demo script and rehearsal; backup recording.
- **Exit:** client demo-ready build, deployed (e.g. Vercel for web; a small VM/Railway/Fly for api + indexer + managed Postgres).

**Indicative total: ~5–6 weeks** for a polished demo with the feature set above. A reduced "swap + pools + charts" demo can be ready in **~3 weeks** by skipping Explore/Token pages and the liquidity management UI.

---

## 10. Deployment (demo)

| Piece | Where |
|---|---|
| Web (Next.js) | Vercel (or any Node host) |
| Node API | Small container host (Railway / Fly.io / Render / a VM) |
| Go indexer | Same host, separate container (needs a long-running process) |
| PostgreSQL | Managed (Neon / Supabase / RDS) — or Docker on the VM for the demo |
| Secrets | Env vars per service; faucet private key never exposed to the browser |
| Contracts | Sepolia, verified on Etherscan |

---

## 11. Testing strategy

| Layer | Approach |
|---|---|
| Contracts | Hardhat unit tests; invariant checks (k never decreases); later Foundry fuzz tests |
| Indexer | Replay a recorded log fixture; test idempotency (re-ingest = no change) and reorg rollback |
| API | Integration tests against a test Postgres; contract tests from the OpenAPI spec |
| Frontend | Component tests (Vitest/RTL); **Playwright** E2E of the swap flow against a local Hardhat fork with a mock wallet |
| Demo | Full manual rehearsal on Sepolia on the demo machine |

---

## 12. Path to production (what changes for mainnet)

| Topic | Demo (now) | Production (later) |
|---|---|---|
| Network | Sepolia | Ethereum mainnet (and/or L2s) |
| Contracts | Our test deployment | **Independent security audit**, formal review, timelock/multisig for admin, bug bounty; resolve licensing (D10) |
| Tokens | Test tokens + faucet | Real tokens; curated list; token-risk checks (fee-on-transfer, honeypots, spoofed symbols) |
| Pricing | Derived from our own pools | Chainlink/TWAP oracles, USD price feeds |
| Router | Simple V2 router | Aggregator/smart-order-router, optional concentrated liquidity |
| RPC | Free-tier provider | Dedicated nodes / multi-provider failover |
| Indexer | Single Go process | HA workers, queue (Kafka/NATS), TimescaleDB or ClickHouse for analytics, read replicas |
| API | Single service | Autoscaling, Redis cache, WAF, auth for private endpoints, API keys |
| Security | Basic rate limits | Geo/compliance policy, MEV protection options, phishing protections, secrets in KMS/HSM |
| Observability | Logs + health badge | Prometheus/Grafana, tracing, alerting, on-call |
| Operations | Manual deploy | IaC, staged environments, blue/green deploys |

The seams that make this upgrade clean are already in the demo: **config-driven chains**, **shared ABI/address package**, **indexer separated from the API**, **`/quote` endpoint as the router seam**, and **idempotent/reorg-safe ingestion**.

---

## 13. Risks and mitigations

| ID | Risk | Mitigation |
|---|---|---|
| R1 | RPC rate limits or outage mid-demo | Paid-tier key, fallback transports, health badge, backup recording |
| R2 | No Sepolia ETH for gas (faucets are limited) | Pre-fund demo wallets and the faucet signer well in advance; keep a reserve |
| R3 | Testnet congestion/slow confirmations | Show clear pending UI with Etherscan link; Sepolia blocks are ~12 s; rehearse timing |
| R4 | Empty or thin charts look unfinished | Seeded history (flagged) + seed script that generates swaps over time |
| R5 | Chain reorgs corrupt indexed data | Confirmation depth + reorg rollback + idempotent keys |
| R6 | Wallet quirks (MetaMask versions, mobile) | Test MetaMask, Coinbase Wallet, WalletConnect; keep a primary demo wallet |
| R7 | Scope creep before the demo | Freeze scope per §1.4; log extras in a Phase 2 backlog |
| R8 | Demo code mistaken for production-ready | Banner, README note, and §12 checklist shared with the client |
| R9 | Licensing of forked AMM code | Decide before mainnet (D10) |

---

## 14. Open questions for you

Reasonable defaults are assumed above; please confirm or correct:

1. **Chain:** Is Ethereum Sepolia acceptable, or does the client expect a specific chain (BNB testnet, Base Sepolia, Polygon Amoy, Solana devnet…)? *Note: Solana would change the contract language and the wallet/library stack entirely.*
2. **Contracts:** Is deploying our own V2-style contracts and test tokens OK, or must the demo trade tokens/liquidity on an existing public DEX deployment?
3. **Branding:** Does the client have a name, logo and color scheme, or should we propose a design?
4. **Feature cut:** Is the Phase 1 feature list (§2.2) right? Which items matter most for this client (e.g. charts? liquidity? faucet?)
5. **Demo date and team size:** needed to firm up the §9 timeline.
6. **Hosting:** Does the client want the demo on a public URL, or run locally on a presenter laptop?
7. **Monorepo vs separate repos:** monorepo is recommended for the demo; confirm.

---

## 15. Suggested next steps

1. Confirm the open questions in §14.
2. Scaffold the monorepo and local environment (Phase 0).
3. Deploy the contracts to Sepolia and publish `deployments/sepolia.json` (Phase 1).
4. Build the swap page against the live contracts (Phase 2) — the earliest point at which there is something to show the client.
