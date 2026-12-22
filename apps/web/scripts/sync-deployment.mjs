// Copies deployments/<NETWORK>.json into the web app so addresses are bundled at build time
// (the swap page must work even if the backend is down).
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const network = process.env.NEXT_PUBLIC_NETWORK || "local";
const src = resolve(here, "../../../deployments", `${network}.json`);
const dest = resolve(here, "../config/deployment.json");
if (!existsSync(src)) {
  console.error(`[sync-deployment] missing ${src}. Deploy contracts first (pnpm deploy:local / deploy:sepolia).`);
  process.exit(1);
}
mkdirSync(dirname(dest), { recursive: true });
copyFileSync(src, dest);
console.log(`[sync-deployment] ${network} -> config/deployment.json`);
