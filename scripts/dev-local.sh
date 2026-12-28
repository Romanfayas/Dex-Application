#!/usr/bin/env bash
# Developer/test chain: the same app with CHAIN_ENV=local (a throw-away Hardhat node, deployed and seeded fresh).
#   scripts/dev-local.sh [up|down|reseed|restart-api|status]
exec env CHAIN_ENV=local "$(dirname "$0")/app.sh" "${1:-up}"
