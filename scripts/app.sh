#!/usr/bin/env bash
# Run THE application. One API, one indexer, one customer app and one admin console serve every chain of the
# environment you pick (like the CEX app: the environment decides which networks are live, no per-network stacks).
#
#   CHAIN_ENV=testnet scripts/app.sh up        Sepolia + BNB Smart Chain testnet (default)
#   CHAIN_ENV=local   scripts/app.sh up        throw-away Hardhat chain for tests (starts its own node, deploys, seeds)
#   CHAIN_ENV=mainnet ALLOW_MAINNET=true scripts/app.sh up     real networks (refused without the opt-in; needs mainnet deployments)
#
#   up | down | status | restart-api | reseed (local only) | admin-password
#
# Ports (every environment): customer app :3110, admin console :3120, API :4110.   Database: dex_<env> (one schema per chain).
# Money-moving keys are read from the shell only and are never written to a file:
#   DEPLOYER_PRIVATE_KEY   testnets: pays for the faucet and the order keeper (without it the app runs read-only)
#   KEEPER_PRIVATE_KEY     mainnet: the keeper's own key (mainnet never falls back to the deployer key)
# Admin sign-in: ADMIN_EMAIL + ADMIN_PASSWORD (12+ chars) set the account; with neither, a strong password is generated on the
# first `up`, shown once, and only its scrypt hash is kept (.run/<env>-admin.users). Rotate: `scripts/app.sh admin-password`.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
RUN="$ROOT/.run"; mkdir -p "$RUN"
CMD="${1:-}"

# ---- .env: non-secret settings, loaded before anything else. Rules:
#  * values already exported in the shell win; empty values are skipped (so the built-in defaults apply)
#  * it describes ONE environment (its CHAIN_ENV line): if you start a different one (e.g. CHAIN_ENV=local for the tests) it is ignored
#  * a private key in it is refused: keys live in the shell only
load_env_file() {
  local f="$ROOT/.env"; [ -f "$f" ] || return 0
  if grep -Eq '^[[:space:]]*(export[[:space:]]+)?[A-Z0-9_]*PRIVATE_KEY[[:space:]]*=[[:space:]]*[^[:space:]#]' "$f"; then
    echo "Refusing to start: $f contains a private key. Remove it and 'export DEPLOYER_PRIVATE_KEY=...' in the shell instead."; exit 1
  fi
  local fenv; fenv="$(sed -nE 's/^[[:space:]]*CHAIN_ENV[[:space:]]*=[[:space:]]*"?([a-z]+)"?.*/\1/p' "$f" | tail -1)"
  if [ -n "${CHAIN_ENV:-}" ] && [ -n "$fenv" ] && [ "$CHAIN_ENV" != "$fenv" ]; then return 0; fi
  local line k v
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in ''|\#*|[[:space:]]\#*) continue ;; esac
    line="${line#export }"; k="${line%%=*}"; v="${line#*=}"
    k="${k//[[:space:]]/}"; case "$k" in [A-Za-z_][A-Za-z0-9_]*) ;; *) continue ;; esac
    v="${v%%[[:space:]]#*}"; v="${v%"${v##*[![:space:]]}"}"; v="${v#\"}"; v="${v%\"}"
    [ -z "$v" ] && continue
    [ -z "${!k+x}" ] && export "$k=$v"
  done < "$f"
  return 0
}
load_env_file
export CHAIN_ENV="${CHAIN_ENV:-testnet}"
case "$CHAIN_ENV" in local|testnet|mainnet) ;; *) echo "CHAIN_ENV must be local, testnet or mainnet (got '$CHAIN_ENV')"; exit 1 ;; esac
if [ "$CHAIN_ENV" = mainnet ] && [ "${ALLOW_MAINNET:-}" != "true" ]; then
  echo "CHAIN_ENV=mainnet is refused unless you also set ALLOW_MAINNET=true. Real money needs: a separate database, a KEEPER_PRIVATE_KEY from your key manager, audited contracts and deployments/<chain>.json."; exit 1
fi
WEB_PORT=3110; ADMIN_PORT=3120; API_PORT=4110; CHAIN_PORT=8545
DB="dex_$CHAIN_ENV"
PGBASE="postgres://dex:dex@127.0.0.1:5433"
DATABASE_URL="${DATABASE_URL:-$PGBASE/$DB}"
TAG="$CHAIN_ENV"

port_pid() { lsof -tiTCP:"$1" -sTCP:LISTEN 2>/dev/null | head -1 || true; }
wait_port() { for _ in $(seq 1 120); do [ -n "$(port_pid "$1")" ] && return 0; sleep 1; done; echo "timeout waiting for :$1"; return 1; }
# stops a process this script started (tracked via pidfile), with its children, and whatever still listens on its port
stop_svc() {
  local f="$RUN/app-$1.pid"; [ -s "$f" ] || return 0
  local pid; pid="$(cat "$f")"; pkill -P "$pid" 2>/dev/null || true; kill "$pid" 2>/dev/null || true
  if [ -n "${2:-}" ]; then local lp; lp="$(port_pid "$2")"; [ -n "$lp" ] && kill "$lp" 2>/dev/null || true; fi
  : > "$f"
}
# start a detached service: bg <name> <dir> <command...>  (env via `env A=b cmd`); pid -> .run/app-<name>.pid, log -> .run/app-<name>.log
bg() { local n="$1" d="$2"; shift 2; (cd "$d" && exec "$@") > "$RUN/app-$n.log" 2>&1 < /dev/null & echo $! > "$RUN/app-$n.pid"; }
psql_pg() { PGPASSWORD=dex psql -h 127.0.0.1 -p 5433 -U dex -qAt "$@"; }
hh() { (cd "$ROOT/contracts" && pnpm -s exec hardhat "$@"); }

# ---- admin account: only a scrypt hash is ever written to disk (.run/<env>-admin.users, mode 600), never the password
admin_hash() { PW="$1" node -e 'const c=require("crypto");const s=c.randomBytes(16);console.log("scrypt$"+s.toString("base64url")+"$"+c.scryptSync(process.env.PW,s,32).toString("base64url"))'; }
write_admin() {
  local email="$1" pw="$2"
  [[ "$email" =~ ^[^@[:space:]]+@[^@[:space:]]+$ ]] || { echo "ADMIN_EMAIL is not a valid e-mail address"; exit 1; }
  # 12+ characters. A demo can opt into a short password (8+) with ALLOW_SHORT_ADMIN_PASSWORD=true; never on mainnet.
  if [ "${ALLOW_SHORT_ADMIN_PASSWORD:-}" = true ] && [ "$CHAIN_ENV" != mainnet ]; then
    [ "${#pw}" -ge 8 ] || { echo "ADMIN_PASSWORD must be at least 8 characters"; exit 1; }
    echo "! admin password shorter than 12 characters allowed by ALLOW_SHORT_ADMIN_PASSWORD (demo only)" >&2
  else
    [ "${#pw}" -ge 12 ] || { echo "ADMIN_PASSWORD must be at least 12 characters (ALLOW_SHORT_ADMIN_PASSWORD=true allows 8+ on non-mainnet demos)"; exit 1; }
  fi
  ( umask 077; printf '%s=%s\n' "$(echo "$email" | tr 'A-Z' 'a-z')" "$(admin_hash "$pw")" > "$RUN/$TAG-admin.users" )
}
admin_users() {  # prints the ADMIN_USERS value ("" = use the API's own default); creates the account on first use
  if [ -n "${ADMIN_USERS:-}" ]; then printf '%s' "$ADMIN_USERS"; return; fi
  if [ "$CHAIN_ENV" = local ] && [ -z "${ADMIN_PASSWORD:-}" ] && [ ! -s "$RUN/$TAG-admin.users" ]; then return; fi   # local: built-in test admin
  if [ -n "${ADMIN_PASSWORD:-}" ]; then write_admin "${ADMIN_EMAIL:-admin@dex.local}" "$ADMIN_PASSWORD"
  elif [ ! -s "$RUN/$TAG-admin.users" ]; then
    local pw; pw="$(head -c 24 /dev/urandom | base64 | tr -d '/+=\n' | head -c 20)"
    write_admin "${ADMIN_EMAIL:-admin@dex.local}" "$pw"
    { echo ""; echo "  ADMIN ACCOUNT CREATED ($CHAIN_ENV; shown once, only a hash is stored)"; echo "    e-mail   : $(cut -d= -f1 "$RUN/$TAG-admin.users")"; echo "    password : $pw"
      echo "  Change it any time: ADMIN_EMAIL=... ADMIN_PASSWORD=... $0 admin-password"; echo ""; } >&2
  fi
  cat "$RUN/$TAG-admin.users"
}
admin_password() { rm -f "$RUN/$TAG-admin.users"; admin_users >/dev/null; echo "Restart so the API picks it up: $0 down && $0 up"; }

ensure_db() {
  psql_pg "$PGBASE/postgres" -c "select 1" >/dev/null 2>&1 || {
    echo "> postgres"; docker compose -f "$ROOT/infra/docker-compose.yml" up -d >/dev/null
    for _ in $(seq 1 30); do psql_pg "$PGBASE/postgres" -c "select 1" >/dev/null 2>&1 && break; sleep 1; done
    psql_pg "$PGBASE/postgres" -c "select 1" >/dev/null 2>&1 || { echo "Postgres is not reachable on :5433 (docker compose -f infra/docker-compose.yml up -d)"; exit 1; }
  }
  [ "$(psql_pg "$PGBASE/postgres" -c "select 1 from pg_database where datname='$DB'")" = "1" ] || psql_pg "$PGBASE/postgres" -c "CREATE DATABASE $DB" >/dev/null
}

up() {
  for p in $WEB_PORT $API_PORT $ADMIN_PORT; do [ -z "$(port_pid $p)" ] || { echo "port $p busy - run '$0 down' first"; exit 1; }; done
  ensure_db
  echo "> network registry"; (cd "$ROOT/services/api" && npx tsx ../../packages/networks/scripts/export.ts >/dev/null)

  if [ "$CHAIN_ENV" = local ]; then
    [ -z "$(port_pid $CHAIN_PORT)" ] || { echo "port $CHAIN_PORT busy - run '$0 down' first"; exit 1; }
    echo "> local chain (hardhat node with 8 days of back-dated history)"
    bg chain "$ROOT/contracts" pnpm node; wait_port $CHAIN_PORT
    echo "> deploy + seed"; (cd "$ROOT/contracts" && pnpm -s deploy:local && pnpm -s export:abi >/dev/null && pnpm -s seed:local)
    psql_pg "$DATABASE_URL" -c 'DROP SCHEMA IF EXISTS "local" CASCADE' >/dev/null     # a fresh chain needs a fresh index
  fi
  (cd "$ROOT/apps/web" && node scripts/sync-deployment.mjs >/dev/null)

  [ -s "$RUN/$TAG-admin.secret" ] || head -c 32 /dev/urandom | base64 | tr -d '/+=\n' > "$RUN/$TAG-admin.secret"   # keeps admin sessions valid across restarts
  local users; users="$(admin_users)"
  local key="${DEPLOYER_PRIVATE_KEY:-}"
  if [ "$CHAIN_ENV" = testnet ] && [ -z "$key" ]; then echo "  (no DEPLOYER_PRIVATE_KEY: the app runs read-only - no faucet, no keeper)"; fi

  echo "> api :$API_PORT (db $DB, one schema per chain)"
  bg api "$ROOT/services/api" env CHAIN_ENV="$CHAIN_ENV" DATABASE_URL="$DATABASE_URL" PORT=$API_PORT \
     ${key:+FAUCET_PRIVATE_KEY="$key"} ${KEEPER_PRIVATE_KEY:+KEEPER_PRIVATE_KEY="$KEEPER_PRIVATE_KEY"} \
     ADMIN_SECRET="$(cat "$RUN/$TAG-admin.secret")" ${users:+ADMIN_USERS="$users"} pnpm -s start
  wait_port $API_PORT
  echo "> indexer (one worker per chain)"
  (cd "$ROOT/services/indexer" && go build -o bin/indexer .)
  bg indexer "$ROOT/services/indexer" env CHAIN_ENV="$CHAIN_ENV" DATABASE_URL="$DATABASE_URL?sslmode=disable" ./bin/indexer
  echo "> customer app :$WEB_PORT"
  bg web "$ROOT/apps/web" env NEXT_PUBLIC_CHAIN_ENV="$CHAIN_ENV" NEXT_PUBLIC_API_URL="http://localhost:$API_PORT" NEXT_DIST_DIR=".next-$CHAIN_ENV" pnpm -s exec next dev -p $WEB_PORT
  wait_port $WEB_PORT
  echo "> admin console :$ADMIN_PORT"
  bg admin "$ROOT/apps/admin" env NEXT_PUBLIC_CHAIN_ENV="$CHAIN_ENV" NEXT_PUBLIC_API_URL="http://localhost:$API_PORT" NEXT_PUBLIC_USER_APP_URL="http://localhost:$WEB_PORT" NEXT_DIST_DIR=".next-$CHAIN_ENV" pnpm -s exec next dev -p $ADMIN_PORT
  wait_port $ADMIN_PORT

  # price keeper (testnets): every SYNC_EVERY seconds trade each chain's test pools back to the live market price.
  # Default on for BNB testnet (cheap gas); name others in PRICE_SYNC_CHAINS="bsc-testnet sepolia" to include them.
  if [ "$CHAIN_ENV" = testnet ] && [ -n "$key" ]; then
    local chains="${PRICE_SYNC_CHAINS-bsc-testnet}"
    if [ -n "$chains" ]; then
      echo "> price keeper for: $chains (every ${SYNC_EVERY:-900}s)"
      bg pricesync "$ROOT/contracts" env DEPLOYER_PRIVATE_KEY="$key" SYNC_EVERY="${SYNC_EVERY:-900}" CHAINS="$chains" \
         bash -c 'while true; do sleep "$SYNC_EVERY"; for c in $CHAINS; do echo "$(date) $c"; pnpm -s exec hardhat run scripts/sync-prices.ts --network "$c" || true; done; done'
    fi
  fi
  echo "ready ($CHAIN_ENV):  app http://localhost:$WEB_PORT   admin http://localhost:$ADMIN_PORT   api http://localhost:$API_PORT/healthz"
}

down() {
  stop_svc pricesync; stop_svc admin $ADMIN_PORT; stop_svc web $WEB_PORT; stop_svc indexer; stop_svc api $API_PORT
  stop_svc chain $CHAIN_PORT
  echo "stopped the app"
}
status() {
  for p in $WEB_PORT $ADMIN_PORT $API_PORT $CHAIN_PORT; do printf ":%s -> %s\n" "$p" "$(port_pid $p || true)"; done
  curl -s -m 6 "localhost:$API_PORT/healthz" || true; echo
}

case "$CMD" in
  up) up ;;
  down) down ;;
  status) status ;;
  restart-api) stop_svc api $API_PORT; sleep 1
    users="$(admin_users)"
    bg api "$ROOT/services/api" env CHAIN_ENV="$CHAIN_ENV" DATABASE_URL="$DATABASE_URL" PORT=$API_PORT \
       ${DEPLOYER_PRIVATE_KEY:+FAUCET_PRIVATE_KEY="$DEPLOYER_PRIVATE_KEY"} ${KEEPER_PRIVATE_KEY:+KEEPER_PRIVATE_KEY="$KEEPER_PRIVATE_KEY"} \
       ADMIN_SECRET="$(cat "$RUN/$TAG-admin.secret")" ${users:+ADMIN_USERS="$users"} pnpm -s start
    wait_port $API_PORT; echo "api restarted" ;;
  reseed) [ "$CHAIN_ENV" = local ] || { echo "reseed is only for CHAIN_ENV=local (a fresh throw-away chain)"; exit 1; }; down; sleep 2; up ;;
  admin-password) admin_password ;;
  *) echo "usage: [CHAIN_ENV=local|testnet|mainnet] $0 <up|down|status|restart-api|reseed|admin-password>"; exit 1 ;;
esac
