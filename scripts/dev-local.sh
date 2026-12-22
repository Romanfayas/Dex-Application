#!/usr/bin/env bash
# One-shot local bootstrap: postgres -> chain -> deploy -> seed -> indexer -> api -> web.
# Usage: scripts/dev-local.sh [up|down|reseed|restart-api|status]
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
RUN="$ROOT/.run"; mkdir -p "$RUN"
CHAIN_PORT=8545; API_PORT=4110; WEB_PORT=3110; ADMIN_PORT=3120

port_pid() { lsof -tiTCP:"$1" -sTCP:LISTEN 2>/dev/null | head -1 || true; }
wait_port() { for _ in $(seq 1 90); do [ -n "$(port_pid "$1")" ] && return 0; sleep 1; done; echo "timeout waiting for :$1"; return 1; }
# stops the process started by this script (tracked via pidfile), including its children
stop_svc() {
  local f="$RUN/$1.pid"
  [ -f "$f" ] || return 0
  local pid; pid="$(cat "$f")"
  pkill -P "$pid" 2>/dev/null || true
  kill "$pid" 2>/dev/null || true
  [ -n "${2:-}" ] && { local lp; lp="$(port_pid "$2")"; [ -n "$lp" ] && kill "$lp" 2>/dev/null || true; }
  : > "$f"
}

down() { stop_svc admin $ADMIN_PORT; stop_svc web $WEB_PORT; stop_svc api $API_PORT; stop_svc indexer; stop_svc chain $CHAIN_PORT; }

# Talk to Postgres straight over its published port when possible, so a wedged Docker CLI cannot block the stack.
dbq() {
  if command -v psql >/dev/null 2>&1 && PGPASSWORD=dex PGCONNECT_TIMEOUT=3 psql -h 127.0.0.1 -p 5433 -U dex -d dex -qAtc "$1" >/dev/null 2>&1; then return 0; fi
  docker exec dex-postgres psql -U dex -d dex -qc "$1"
}
up() {
  if PGPASSWORD=dex PGCONNECT_TIMEOUT=3 psql -h 127.0.0.1 -p 5433 -U dex -d dex -qAtc "select 1" >/dev/null 2>&1; then echo "> postgres (already running)"
  else
    echo "> postgres";   docker compose -f "$ROOT/infra/docker-compose.yml" up -d >/dev/null
    for _ in $(seq 1 30); do docker exec dex-postgres pg_isready -U dex -d dex >/dev/null 2>&1 && break; sleep 1; done
  fi
  echo "> chain (hardhat node with 8 days of back-dated history)"
  if [ -n "$(port_pid $CHAIN_PORT)" ]; then echo "  port $CHAIN_PORT busy - run '$0 down' first"; exit 1; fi
  (cd "$ROOT/contracts" && nohup pnpm node > "$RUN/chain.log" 2>&1 < /dev/null & echo $! > "$RUN/chain.pid"); wait_port $CHAIN_PORT
  echo "> deploy + seed"
  (cd "$ROOT/contracts" && pnpm -s deploy:local && pnpm -s export:abi >/dev/null && pnpm -s seed:local)
  echo "> api (node) - runs DB migrations + keeper"
  (cd "$ROOT/services/api" && nohup pnpm -s start > "$RUN/api.log" 2>&1 < /dev/null & echo $! > "$RUN/api.pid"); wait_port $API_PORT
  echo "> reset index"
  dbq "TRUNCATE swaps, liquidity_events, candles, token_prices, pool_day_data, lp_positions, pools, orders, dca_plans, dca_executions, tokens, faucet_claims, token_flags, admin_log, indexer_state RESTART IDENTITY CASCADE" || true
  echo "> indexer (go)"
  (cd "$ROOT/services/indexer" && go build -o bin/indexer . && nohup ./bin/indexer > "$RUN/indexer.log" 2>&1 < /dev/null & echo $! > "$RUN/indexer.pid")
  echo "> web (next)";  (cd "$ROOT/apps/web" && nohup pnpm -s dev > "$RUN/web.log" 2>&1 < /dev/null & echo $! > "$RUN/web.pid"); wait_port $WEB_PORT
  echo "> admin console (next)"; (cd "$ROOT/apps/admin" && nohup pnpm -s dev > "$RUN/admin.log" 2>&1 < /dev/null & echo $! > "$RUN/admin.pid"); wait_port $ADMIN_PORT
  echo "ready:  web http://localhost:$WEB_PORT   admin http://localhost:$ADMIN_PORT   api http://localhost:$API_PORT/healthz   rpc http://127.0.0.1:$CHAIN_PORT"
}

case "${1:-up}" in
  up) up ;;
  down) down ;;
  reseed) down; sleep 2; up ;;
  restart-api) stop_svc api $API_PORT; sleep 1
    (cd "$ROOT/services/api" && nohup pnpm -s start > "$RUN/api.log" 2>&1 < /dev/null & echo $! > "$RUN/api.pid"); wait_port $API_PORT; echo "api restarted" ;;
  status) for p in $CHAIN_PORT $API_PORT $WEB_PORT $ADMIN_PORT; do printf ":%s -> %s\n" "$p" "$(port_pid $p || true)"; done ;;
  *) echo "usage: $0 [up|down|reseed|restart-api|status]"; exit 1 ;;
esac
