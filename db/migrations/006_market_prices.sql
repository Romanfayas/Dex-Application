-- Live market prices (Binance / CoinGecko) for the real assets the test tokens imitate, so the app can show
-- "market price" next to the pool price. Latest value per symbol plus an hourly history.
CREATE TABLE IF NOT EXISTS market_prices (
  symbol     TEXT PRIMARY KEY,
  label      TEXT NOT NULL,
  price_usd  DOUBLE PRECISION NOT NULL,
  source     TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS market_price_history (
  symbol       TEXT NOT NULL,
  bucket_start TIMESTAMPTZ NOT NULL,
  price_usd    DOUBLE PRECISION NOT NULL,
  PRIMARY KEY (symbol, bucket_start)
);
