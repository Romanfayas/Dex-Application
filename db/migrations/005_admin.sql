-- Admin panel: token moderation flags and an audit trail of admin actions.
CREATE TABLE IF NOT EXISTS token_flags (
  token       TEXT PRIMARY KEY,
  status      TEXT NOT NULL CHECK (status IN ('flagged','hidden')),   -- flagged: warning on every screen. hidden: also removed from lists
  reason      TEXT NOT NULL DEFAULT '',
  created_by  TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS admin_log (
  id          BIGSERIAL PRIMARY KEY,
  actor       TEXT NOT NULL,
  action      TEXT NOT NULL,
  detail      JSONB NOT NULL DEFAULT '{}',
  tx_hash     TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS admin_log_time ON admin_log (created_at DESC);
