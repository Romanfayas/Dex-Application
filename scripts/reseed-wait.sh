#!/usr/bin/env bash
# Reseed the local stack and block until it is ready (used before e2e runs).
cd "$(dirname "$0")/.."
mkdir -p .run
(scripts/dev-local.sh reseed > .run/reseed.log 2>&1 < /dev/null &)
for _ in $(seq 1 90); do grep -q "^ready" .run/reseed.log 2>/dev/null && break; sleep 3; done
grep -q "^ready" .run/reseed.log || { echo "reseed failed:"; tail -20 .run/reseed.log; exit 1; }
for _ in $(seq 1 30); do curl -s localhost:4110/healthz | grep -q '"stale":false' && break; sleep 2; done
echo "stack ready"
