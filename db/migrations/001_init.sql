-- DEX schema. Token amounts are stored as `numeric` (raw integer units); USD values as double precision.

CREATE TABLE IF NOT EXISTS tokens (
  address       TEXT PRIMARY KEY,           -- lowercase 0x...
  symbol        TEXT NOT NULL,
  name          TEXT NOT NULL,
  decimals      INT  NOT NULL,
  color         TEXT,
  is_test       BOOLEAN NOT NULL DEFAULT TRUE,
  is_stable     BOOLEAN NOT NULL DEFAULT FALSE,
  price_usd     DOUBLE PRECISION NOT NULL DEFAULT 0,
  price_usd_24h DOUBLE PRECISION,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS pools (
  address        TEXT PRIMARY KEY,
  token0         TEXT NOT NULL REFERENCES tokens(address),
  token1         TEXT NOT NULL REFERENCES tokens(address),
  reserve0       NUMERIC NOT NULL DEFAULT 0,
  reserve1       NUMERIC NOT NULL DEFAULT 0,
  total_supply   NUMERIC NOT NULL DEFAULT 0,
  price0         DOUBLE PRECISION NOT NULL DEFAULT 0,   -- token1 per 1 token0 (decimal adjusted)
  tvl_usd        DOUBLE PRECISION NOT NULL DEFAULT 0,
  volume_usd     DOUBLE PRECISION NOT NULL DEFAULT 0,   -- all time
  tx_count       BIGINT NOT NULL DEFAULT 0,
  created_block  BIGINT NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS swaps (
  id            BIGSERIAL PRIMARY KEY,
  tx_hash       TEXT NOT NULL,
  log_index     INT  NOT NULL,
  pool          TEXT NOT NULL REFERENCES pools(address),
  account       TEXT NOT NULL,         -- tx.from
  recipient     TEXT NOT NULL,
  amount0_in    NUMERIC NOT NULL,
  amount1_in    NUMERIC NOT NULL,
  amount0_out   NUMERIC NOT NULL,
  amount1_out   NUMERIC NOT NULL,
  amount_usd    DOUBLE PRECISION NOT NULL DEFAULT 0,
  block_number  BIGINT NOT NULL,
  block_time    TIMESTAMPTZ NOT NULL,
  UNIQUE (tx_hash, log_index)
);
CREATE INDEX IF NOT EXISTS swaps_pool_time ON swaps (pool, block_time DESC);
CREATE INDEX IF NOT EXISTS swaps_account_time ON swaps (account, block_time DESC);
CREATE INDEX IF NOT EXISTS swaps_time ON swaps (block_time DESC);

CREATE TABLE IF NOT EXISTS liquidity_events (
  id            BIGSERIAL PRIMARY KEY,
  tx_hash       TEXT NOT NULL,
  log_index     INT  NOT NULL,
  pool          TEXT NOT NULL REFERENCES pools(address),
  account       TEXT NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('mint','burn')),
  amount0       NUMERIC NOT NULL,
  amount1       NUMERIC NOT NULL,
  amount_usd    DOUBLE PRECISION NOT NULL DEFAULT 0,
  block_number  BIGINT NOT NULL,
  block_time    TIMESTAMPTZ NOT NULL,
  UNIQUE (tx_hash, log_index)
);
CREATE INDEX IF NOT EXISTS liq_pool_time ON liquidity_events (pool, block_time DESC);
CREATE INDEX IF NOT EXISTS liq_account_time ON liquidity_events (account, block_time DESC);

CREATE TABLE IF NOT EXISTS candles (
  pool          TEXT NOT NULL REFERENCES pools(address),
  interval      TEXT NOT NULL,          -- '15m' | '1h' | '1d'
  bucket_start  TIMESTAMPTZ NOT NULL,
  open          DOUBLE PRECISION NOT NULL,
  high          DOUBLE PRECISION NOT NULL,
  low           DOUBLE PRECISION NOT NULL,
  close         DOUBLE PRECISION NOT NULL,
  volume_usd    DOUBLE PRECISION NOT NULL DEFAULT 0,
  PRIMARY KEY (pool, interval, bucket_start)
);

CREATE TABLE IF NOT EXISTS pool_day_data (
  pool          TEXT NOT NULL REFERENCES pools(address),
  day           DATE NOT NULL,
  volume_usd    DOUBLE PRECISION NOT NULL DEFAULT 0,
  fees_usd      DOUBLE PRECISION NOT NULL DEFAULT 0,
  tvl_usd       DOUBLE PRECISION NOT NULL DEFAULT 0,
  tx_count      INT NOT NULL DEFAULT 0,
  PRIMARY KEY (pool, day)
);

CREATE TABLE IF NOT EXISTS lp_positions (
  pool          TEXT NOT NULL REFERENCES pools(address),
  owner         TEXT NOT NULL,
  lp_balance    NUMERIC NOT NULL DEFAULT 0,
  PRIMARY KEY (pool, owner)
);
CREATE INDEX IF NOT EXISTS lp_owner ON lp_positions (owner);

CREATE TABLE IF NOT EXISTS indexer_state (
  key           TEXT PRIMARY KEY,
  last_block    BIGINT NOT NULL,
  last_block_hash TEXT NOT NULL DEFAULT '',
  head_block    BIGINT NOT NULL DEFAULT 0,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS faucet_claims (
  id            BIGSERIAL PRIMARY KEY,
  address       TEXT NOT NULL,
  token         TEXT NOT NULL,
  amount        NUMERIC NOT NULL,
  ip            TEXT,
  tx_hash       TEXT,
  claimed_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS faucet_addr_time ON faucet_claims (address, claimed_at DESC);
