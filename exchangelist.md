# DEX Exchange Applications — URLs and Feature List

Product research reference for decentralized exchange development.

## AMM and aggregator exchanges

### 1. Uniswap
- Application: https://app.uniswap.org/
- Documentation: https://docs.uniswap.org/
- Type: Multi-chain AMM
- Features: Wallet connection, token swaps, liquidity pool creation, add/remove liquidity, concentrated liquidity, token charts, market exploration, limit orders on supported networks, slippage settings, token approvals, transaction history, V4 hooks.
- Differentiator: Permissionless pools and customizable AMM infrastructure.

### 2. PancakeSwap
- Application: https://pancakeswap.finance/
- Documentation: https://docs.pancakeswap.finance/
- Type: Multi-chain AMM and DeFi ecosystem
- Features: Token swaps, liquidity pools, concentrated liquidity, yield farming, CAKE staking, cross-chain swaps, limit orders, perpetual trading integrations, token launch offerings, lottery, prediction markets, pool analytics.
- Differentiator: Broad DeFi ecosystem with reward mechanisms.

### 3. 1inch
- Application: https://1inch.com/swap
- Developer portal: https://portal.1inch.dev/
- Type: Multi-chain DEX aggregator
- Features: Token swaps, liquidity aggregation, optimized routing, split trades, cross-chain swaps, gasless execution in supported modes, limit orders, MEV protection, portfolio management, token security warnings, developer APIs, self-custodial wallet.
- Differentiator: Optimizes execution across multiple liquidity sources.

### 4. Jupiter
- Application: https://jup.ag/
- Documentation: https://dev.jup.ag/
- Type: Solana DEX aggregator
- Features: Token swaps, liquidity aggregation, optimized routes, limit orders, recurring orders/DCA, perpetual trading, bridge integrations, lending, token discovery, swap APIs, transaction execution optimization.
- Differentiator: Solana-focused aggregation and automated trading.

### 5. SushiSwap
- Application: https://www.sushi.com/swap
- GitHub: https://github.com/sushiswap
- Type: Multi-chain AMM and aggregator
- Features: Token swaps, liquidity pool creation, add/remove liquidity, aggregated routing, concentrated liquidity, cross-chain integrations, position management, pool analytics, integrator fees, open-source infrastructure.
- Differentiator: Combines its own pools with external liquidity sources.

### 6. Curve Finance
- Application: https://curve.fi/
- Documentation: https://docs.curve.finance/
- Type: Stablecoin-focused AMM
- Features: Stablecoin swaps, low-slippage trading for correlated assets, liquidity pools, pool creation, liquidity rewards, CRV governance and locking, lending and borrowing, crvUSD, liquidity gauges, pool analytics.
- Differentiator: Specialized pricing formulas for similarly priced assets.

### 7. Raydium
- Application: https://raydium.io/
- Documentation: https://docs.raydium.io/
- Type: Solana AMM
- Features: SPL token swaps, pool creation, concentrated liquidity, constant-product pools, yield farming, liquidity position management, LaunchLab token launchpad, token discovery, pool analytics, developer SDK.
- Differentiator: Token launches and initial liquidity creation on Solana.

### 8. Orca
- Application: https://www.orca.so/
- Documentation: https://docs.orca.so/
- Type: Solana concentrated liquidity AMM
- Features: SPL token swaps, Whirlpools, concentrated liquidity, custom price ranges, liquidity rewards, price impact indicators, pool analytics, token pair exploration, developer SDK.
- Differentiator: User-friendly concentrated liquidity management.

### 9. Aerodrome Finance
- Application: https://aerodrome.finance/
- Type: Base AMM and liquidity incentive protocol
- Features: Token swaps, stable and volatile pools, concentrated liquidity, farming, AERO rewards, governance voting, token locking, liquidity incentives, pool analytics.
- Differentiator: Voting-based distribution of liquidity incentives.

### 10. Balancer
- Application: https://balancer.fi/
- Documentation: https://docs.balancer.fi/
- Type: Customizable multi-chain AMM
- Features: Token swaps, multi-token pools, configurable token weights, weighted and stable pools, liquidity position management, governance, liquidity incentives, custom AMM infrastructure.
- Differentiator: Multi-token pools with configurable weight distributions.

## Cross-chain exchanges

### 11. THORSwap
- Application: https://app.thorswap.finance/
- Features: Native asset swaps, native BTC swaps, cross-chain liquidity routing, swap estimates, wallet integrations, liquidity products.
- Differentiator: Native asset swaps without manually wrapping BTC.

### 12. Rango Exchange
- Application: https://rango.exchange/
- Documentation: https://docs.rango.exchange/
- Features: Cross-chain swaps, bridge aggregation, multi-wallet support, route optimization, transaction tracking, API and SDK.
- Differentiator: Unified routing across bridges and DEX protocols.

### 13. Jumper Exchange
- Application: https://jumper.exchange/
- Features: Cross-chain swaps, bridging, route comparison, estimated execution time, gas estimates, transaction history, wallet connection.
- Differentiator: Powered by LI.FI aggregation infrastructure.

### 14. deBridge
- Application: https://debridge.finance/
- Features: Cross-chain trading, intent-based execution, cross-chain limit orders, transaction tracking, developer APIs.
- Differentiator: Competing liquidity providers fulfill cross-chain orders.

## Advanced trading exchanges

### 15. Hyperliquid
- Application: https://app.hyperliquid.xyz/
- Features: Spot trading, perpetual futures, order book, market and limit orders, leverage, stop-loss, take-profit, trading charts, vaults.
- Differentiator: High-performance on-chain order book.

### 16. dYdX
- Application: https://dydx.trade/
- Features: Perpetual futures, order book, leverage, market and limit orders, conditional orders, charts, position management.
- Differentiator: Decentralized derivatives trading on a dedicated blockchain.

### 17. GMX
- Application: https://gmx.io/
- Features: Spot swaps, perpetual trading, long/short positions, leverage, liquidity pools, oracle-based pricing, position management.
- Differentiator: Liquidity pool-backed perpetual trading.

### 18. CoW Swap
- Application: https://swap.cow.fi/
- Features: Token swaps, batch auctions, MEV protection, limit orders, automated orders, solver-based execution.
- Differentiator: Competing solvers optimize user order execution.

## White-label DEX and integration providers

| Provider | Website | Features |
|---|---|---|
| DexKit | https://dexkit.com/ | No-code Web3 application builder, branded DEX, customization |
| 0x | https://0x.org/ | Swap API, liquidity aggregation, integrator fees |
| LI.FI | https://li.fi/ | Cross-chain swap widget, API, SDK, bridge aggregation |
| 1inch Developer Portal | https://portal.1inch.dev/ | Swap APIs, token data, routing, limit orders |
| Jupiter API | https://dev.jup.ag/ | Solana swaps, token data, optimized routing |
| Rango API | https://docs.rango.exchange/ | Cross-chain API, SDK, customizable widget |

## Product reference shortlist

| Requirement | Reference |
|---|---|
| Basic swap interface | Uniswap |
| Token discovery and automated trading | Jupiter |
| Liquidity aggregation | 1inch |
| Cross-chain swaps | Jumper |
| Liquidity pools and farming | PancakeSwap |
| Token launchpad | Raydium |
| Advanced trading terminal | Hyperliquid |
| Branded DEX creation | DexKit |
| EVM swap integration | 0x |
| Cross-chain integration | LI.FI |

**Scope note:** This document consolidates the preceding product research. URLs and features have not been independently reverified for this file. Availability varies by network, protocol version, region and integration. Some features are provided by associated products or third-party integrations rather than the core exchange.
