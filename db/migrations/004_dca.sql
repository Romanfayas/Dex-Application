-- Recurring buys (DcaVault contract), indexed from chain events.
CREATE TABLE IF NOT EXISTS dca_plans (
  id               BIGINT PRIMARY KEY,
  maker            TEXT NOT NULL,
  token_in         TEXT NOT NULL,
  token_out        TEXT NOT NULL,
  amount_per_cycle NUMERIC NOT NULL,
  cycles_total     INT NOT NULL,
  cycles_left      INT NOT NULL,
  interval_secs    INT NOT NULL,
  min_out          NUMERIC NOT NULL,
  next_exec        TIMESTAMPTZ NOT NULL,
  status           TEXT NOT NULL DEFAULT 'active',   -- active | completed | cancelled
  native_in        BOOLEAN NOT NULL DEFAULT FALSE,
  native_out       BOOLEAN NOT NULL DEFAULT FALSE,
  total_in         NUMERIC NOT NULL DEFAULT 0,
  total_out        NUMERIC NOT NULL DEFAULT 0,
  refund           NUMERIC,
  create_tx        TEXT NOT NULL,
  created_block    BIGINT NOT NULL,
  created_at       TIMESTAMPTZ NOT NULL,
  closed_at        TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS dca_plans_maker ON dca_plans (maker, created_at DESC);
CREATE INDEX IF NOT EXISTS dca_plans_due ON dca_plans (status, next_exec);

CREATE TABLE IF NOT EXISTS dca_executions (
  id          BIGSERIAL PRIMARY KEY,
  plan        BIGINT NOT NULL REFERENCES dca_plans(id) ON DELETE CASCADE,
  tx_hash     TEXT NOT NULL,
  keeper      TEXT NOT NULL,
  amount_in   NUMERIC NOT NULL,
  amount_out  NUMERIC NOT NULL,
  executed_at TIMESTAMPTZ NOT NULL,
  UNIQUE (plan, tx_hash)
);
