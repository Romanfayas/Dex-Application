# Feature plan from `exchangelist.md`

Analysis of the 18 reference exchanges, mapped onto NovaSwap (a V2-style AMM with a Go indexer, Node API and Next.js UI).

## Already built

| Feature (seen in) | Status |
|---|---|
| Token swaps, best-route multi-hop, slippage, approvals (Uniswap, 1inch, Jupiter) | Done, e2e tested |
| Pool creation, add/remove liquidity, position management (Uniswap, Sushi, Pancake) | Done, e2e tested |
| Token/pool charts, pool analytics, market exploration (Uniswap, Pancake) | Done |
| Transaction history, price-impact indicator, wrap/unwrap | Done |
| Developer API for quotes (0x, 1inch portal, Jupiter API) | Done in F7 (`/v1/swap` with calldata, plus the `/developers` page) |

## Built (in this order, each tested before the next). Status: F1 to F7 all done

| # | Feature | Seen in | Approach as built |
|---|---|---|---|
| F1 | Token discovery: trending, new, top gainers/losers + token risk warnings | Jupiter, 1inch, Raydium | `/v1/discover` ranking + risk flags (`lib/risk.ts`) shown on Explore tabs, token pages and as a banner in the swap card. Done, tested |
| F2 | Portfolio: balances in USD, LP positions, farm stakes, allocation, activity | 1inch | `/portfolio` page. Net worth = wallet + LP + staked LP. Done, tested |
| F3 | Limit orders | Uniswap, Pancake, 1inch, Jupiter, CoW | `LimitOrderBook` escrow contract, keeper inside the API, Limit tab with open/closed orders, ETH in and out, expiry refunds. Done, tested |
| F4 | Recurring orders (DCA) | Jupiter | `DcaVault` contract with a per-cycle price floor, keeper runs each interval, Recurring tab. Done, tested |
| F5 | Yield farming + staking | Pancake, Aerodrome, Raydium | `LpFarm` (MasterChef-style, reward token NOVA), 4 LP farms + NOVA single-asset staking, `/farms` page with stake/unstake/harvest and APR. Done, tested |
| F6 | Token launchpad | Raydium LaunchLab, Pancake | `TokenLaunchpad`: one transaction deploys a fixed-supply token, seeds the ETH pool and locks the LP tokens. `/launch` page, token import by address, dynamic token list. Done, tested |
| F7 | Swap API for integrators | 0x, 1inch, LI.FI | `GET /v1/swap`: route, router calldata (priced on-chain), approval info, slippage and deadline. `/developers` page with a live playground. Done, tested |

## Will not build (and why)

| Feature | Why |
|---|---|
| Perpetuals, leverage, order-book trading (Hyperliquid, dYdX, GMX) | A separate product (margin, oracles, liquidation engine). Not an AMM feature |
| Cross-chain swaps and bridging (THORSwap, Rango, Jumper, deBridge) | Needs bridge and relayer infrastructure on several chains. Not demonstrable on one testnet |
| Concentrated liquidity, hooks (Uniswap V3/V4, Orca) | A new AMM core needing a full audit. The V2 core stays |
| Curve-style stable pools, weighted pools (Curve, Balancer) | New pool maths. Possible later as extra pool types |
| MEV protection, gasless/solver auctions (CoW, 1inch) | Needs relayers/solvers. Our keeper pattern (F3, F4) covers the user-facing part |
| Governance and vote-locked incentives (Aerodrome, Curve) | Out of demo scope. F5 covers the farming side |
| Lending, lottery, prediction markets, native BTC | Unrelated products |

## Test approach

Each feature gets (a) contract/unit tests where there is new logic and (b) Playwright e2e on the local stack. Run the full suite before moving to the next feature.
