-- Hourly USD price history per token (powers 24h change + token sparkline/chart).
CREATE TABLE IF NOT EXISTS token_prices (
  token        TEXT NOT NULL REFERENCES tokens(address),
  bucket_start TIMESTAMPTZ NOT NULL,
  price_usd    DOUBLE PRECISION NOT NULL,
  PRIMARY KEY (token, bucket_start)
);
