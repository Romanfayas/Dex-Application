// Bundles every deployments/<network>.json into the app (config/deployments/) so addresses are known at build time
// (the swap page must work even if the backend is down). The ONE app serves every chain of its CHAIN_ENV and
// the user switches between them inside the app. A network that has not been deployed yet
// gets a clearly-marked placeholder, which the UI treats as "not deployed".
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const NETWORKS = { local: 31337, sepolia: 11155111, "bsc-testnet": 97, ethereum: 1, bsc: 56 };
const destDir = resolve(here, "../config/deployments");
mkdirSync(destDir, { recursive: true });
for (const [id, chainId] of Object.entries(NETWORKS)) {
  const src = resolve(here, "../../../deployments", `${id}.json`);
  const dest = resolve(destDir, `${id}.json`);
  if (existsSync(src)) { copyFileSync(src, dest); console.log(`[sync-deployment] ${id}: deployed`); continue; }
  const zero = "0x0000000000000000000000000000000000000000";
  writeFileSync(dest, JSON.stringify({ network: id, chainId, deployBlock: 0, deployer: zero, notDeployed: true, contracts: { weth: zero, factory: zero, router: zero }, tokens: [], seeded: false }, null, 2));
  console.log(`[sync-deployment] ${id}: not deployed yet (placeholder)`);
}
