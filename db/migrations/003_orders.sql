-- Limit orders (LimitOrderBook contract), indexed from chain events.
CREATE TABLE IF NOT EXISTS orders (
  id            BIGINT PRIMARY KEY,                 -- on-chain order id
  maker         TEXT NOT NULL,
  token_in      TEXT NOT NULL,
  token_out     TEXT NOT NULL,
  amount_in     NUMERIC NOT NULL,
  min_amount_out NUMERIC NOT NULL,
  expiry        TIMESTAMPTZ NOT NULL,
  native_in     BOOLEAN NOT NULL DEFAULT FALSE,
  native_out    BOOLEAN NOT NULL DEFAULT FALSE,
  status        TEXT NOT NULL DEFAULT 'open',       -- open | filled | cancelled | expired
  amount_out    NUMERIC,                            -- actual output when filled
  filled_by     TEXT,
  create_tx     TEXT NOT NULL,
  close_tx      TEXT,
  created_block BIGINT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL,
  closed_at     TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS orders_maker ON orders (maker, created_at DESC);
CREATE INDEX IF NOT EXISTS orders_open ON orders (status, expiry);
