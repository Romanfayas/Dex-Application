#!/usr/bin/env bash
# Per-chain MAINTENANCE for a public network (deploying contracts, seeding pools, keeping prices in line).
# Running the application is `scripts/app.sh`: ONE app serves every chain, so there is no per-network stack any more.
#
#   scripts/testnet.sh <sepolia|bsc-testnet> <command>
#
#   check         show the deployer address, its balance and what the deploy + seed will cost
#   deploy        deploy the contracts, write deployments/<network>.json, export ABIs
#   seed          create the pools, farms and starter swaps (live prices, stand-in token for deep pools)
#   sync-prices   trade the test pools back to the live market price
#   verify        swap every token pair through the running app's swap API (start it first: CHAIN_ENV=testnet scripts/app.sh up)
#
# The deployer key is read from the DEPLOYER_PRIVATE_KEY environment variable and is never written to any file. Use a throw-away TEST wallet.
# A chain goes live in the app as soon as deployments/<network>.json exists; restart the app (`scripts/app.sh down && up`) to pick it up.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
NET="${1:-}"; CMD="${2:-}"
RUN="$ROOT/.run"; mkdir -p "$RUN"

case "$NET" in sepolia|bsc-testnet) ;; *) echo "usage: $0 <sepolia|bsc-testnet> <check|deploy|seed|sync-prices|verify>"; exit 1 ;; esac

# ---- network facts come from packages/networks (single source of truth)
info() { (cd "$ROOT/services/api" && npx tsx -e "import {networkInfo as n} from '@dex/networks'; const i=n('$NET'); console.log(JSON.stringify(i))"); }
INFO="$(info)"
J() { python3 -c "import json,sys; d=json.loads(sys.argv[1]); print(eval(sys.argv[2]))" "$INFO" "$1"; }
CHAIN_ID=$(J "d['chainId']"); NAME=$(J "d['name']"); NATIVE=$(J "d['native']['symbol']"); FAUCET_URL=$(J "d['faucetUrl'] or ''")
API_PORT=4110
SEED_NATIVE=$(J "d['seedNativePerPool']"); CONFS=$(J "d['confirmations']"); POLL=$(J "d['pollMs']"); RPC=${RPC_URL:-$(J "d['rpcUrls'][0]")}
DEP="$ROOT/deployments/$NET.json"
PGURL="postgres://dex:dex@127.0.0.1:5433"

port_pid() { lsof -tiTCP:"$1" -sTCP:LISTEN 2>/dev/null | head -1 || true; }
wait_port() { for _ in $(seq 1 120); do [ -n "$(port_pid "$1")" ] && return 0; sleep 1; done; echo "timeout waiting for :$1"; return 1; }
stop_svc() { local f="$RUN/$NET-$1.pid"; [ -s "$f" ] || return 0; local pid; pid="$(cat "$f")"; pkill -P "$pid" 2>/dev/null || true; kill "$pid" 2>/dev/null || true; [ -n "${2:-}" ] && { local lp; lp="$(port_pid "$2")"; [ -n "$lp" ] && kill "$lp" 2>/dev/null || true; }; : > "$f"; }
need_key() { [ -n "${DEPLOYER_PRIVATE_KEY:-}" ] || { echo "Set DEPLOYER_PRIVATE_KEY (a funded TEST wallet on $NAME) in this shell first. It is not stored anywhere."; exit 1; }; }
psql_pg() { PGPASSWORD=dex psql -h 127.0.0.1 -p 5433 -U dex -qAt "$@"; }
# start a detached service: bg <name> <dir> <command...>  (env vars via `env A=b cmd`); its pid goes to .run/<net>-<name>.pid
bg() { local n="$1" d="$2"; shift 2; (cd "$d" && exec "$@") > "$RUN/$NET-$n.log" 2>&1 < /dev/null & echo $! > "$RUN/$NET-$n.pid"; }
hh() { (cd "$ROOT/contracts" && pnpm -s exec hardhat "$@"); }

balance() {  # prints "<address> <balance in native coin>"
  (cd "$ROOT/services/api" && DEPLOYER_PRIVATE_KEY="$DEPLOYER_PRIVATE_KEY" node --input-type=module -e '
    import { createPublicClient, http, formatEther } from "viem";
    import { privateKeyToAccount } from "viem/accounts";
    const a = privateKeyToAccount(process.env.DEPLOYER_PRIVATE_KEY);
    const c = createPublicClient({ transport: http(process.argv[1]) });
    Promise.all([c.getBalance({ address: a.address }), c.getGasPrice()]).then(([b, g]) => console.log(a.address, formatEther(b), String(g)));' "$RPC")
}

check() {
  need_key
  read -r ADDR BAL GASP < <(balance)
  echo "Network   : $NAME (chain $CHAIN_ID)"; echo "RPC       : $RPC"
  echo "Deployer  : $ADDR"; echo "Balance   : $BAL $NATIVE"
  python3 - "$BAL" "$NATIVE" "$FAUCET_URL" "$GASP" "$SEED_NATIVE" <<'PY'
import sys
bal=float(sys.argv[1]); sym=sys.argv[2]; faucet=sys.argv[3]; gasp=int(sys.argv[4]); seed=float(sys.argv[5])
pools=2                                   # wrapped-coin pools in the seed
gas=150_000_000 * gasp * 1.5 / 1e18       # whole deploy + seed is well under 150M gas; +50% price margin
need=round(pools*seed + gas, 4)
print(f"Gas price : {gasp/1e9:.3f} gwei")
print(f"Needed    : about {need} {sym} ({pools} pools x {seed} {sym} + gas)")
if bal>=need: print("OK: enough to deploy and seed.")
else: print(f"NOT ENOUGH. Get {sym} from: {faucet}")
PY
}

deploy() {
  need_key
  # keep the previous deployment (e.g. the first Sepolia version) so nothing is lost when the new one replaces it
  [ ! -f "$DEP" ] || { cp "$DEP" "$ROOT/deployments/$NET.previous-$(date +%Y%m%d-%H%M%S).json"; echo "  (previous deployment backed up in deployments/)"; }
  echo "> deploying to $NAME"; (cd "$ROOT/contracts" && DEPLOYER_PRIVATE_KEY="$DEPLOYER_PRIVATE_KEY" pnpm -s exec hardhat run scripts/deploy.ts --network "$NET")
  (cd "$ROOT/contracts" && pnpm -s export:abi >/dev/null)
  (cd "$ROOT/apps/web" && node scripts/sync-deployment.mjs >/dev/null)
  echo "Deployed. Next: scripts/testnet.sh $NET seed"
}
seed() { need_key; echo "> seeding $NAME"; (cd "$ROOT/contracts" && DEPLOYER_PRIVATE_KEY="$DEPLOYER_PRIVATE_KEY" pnpm -s exec hardhat run scripts/seed-testnet.ts --network "$NET"); echo "Seeded. The app serves this chain after: scripts/app.sh down && CHAIN_ENV=testnet scripts/app.sh up"; }

sync_prices() { need_key; echo "> moving every test pool to the live market price on $NAME"; (cd "$ROOT/contracts" && DEPLOYER_PRIVATE_KEY="$DEPLOYER_PRIVATE_KEY" pnpm -s exec hardhat run scripts/sync-prices.ts --network "$NET"); }
verify() { need_key; echo "> swapping every token pair on $NAME through the swap API (needs the app running: CHAIN_ENV=testnet scripts/app.sh up)"; (cd "$ROOT/contracts" && API_URL="http://localhost:$API_PORT" CHAIN="$NET" DEPLOYER_PRIVATE_KEY="$DEPLOYER_PRIVATE_KEY" pnpm -s exec hardhat run scripts/swap-all-pairs.ts --network "$NET"); }

case "$CMD" in
  check) check ;; deploy) deploy ;; seed) seed ;;
  sync-prices) sync_prices ;; verify) verify ;;
  *) echo "usage: $0 $NET <check|deploy|seed|sync-prices|verify>"; exit 1 ;;
esac
