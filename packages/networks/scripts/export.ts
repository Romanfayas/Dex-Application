// Writes packages/networks/networks.json: the registry in a form the Go indexer can read, so the chain list lives in ONE place
// (src/index.ts). Run by scripts/start.sh and `pnpm --filter @dex/networks export`.
import { writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { NETWORKS, NETWORK_IDS, envPrefix, schemaName } from "../src/index.ts";

const out = resolve(dirname(fileURLToPath(import.meta.url)), "../networks.json");
const list = NETWORK_IDS.map((id) => {
  const n = NETWORKS[id];
  return { id, env: n.env, chainId: n.chainId, name: n.name, schema: schemaName(id), envPrefix: envPrefix(id), rpcUrls: n.rpcUrls, confirmations: n.confirmations, pollMs: n.pollMs };
});
writeFileSync(out, JSON.stringify({ networks: list }, null, 2) + "\n");
console.log(`wrote ${out} (${list.length} networks)`);
