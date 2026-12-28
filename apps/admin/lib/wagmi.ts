"use client";

import { connectorsForWallets, type Wallet } from "@rainbow-me/rainbowkit";
import { coinbaseWallet, injectedWallet, metaMaskWallet, walletConnectWallet } from "@rainbow-me/rainbowkit/wallets";
import { createConfig, createConnector, fallback, http } from "wagmi";
import { mock } from "wagmi/connectors";
import { APP_NAME, CHAINS, DEMO_ADMIN_ACCOUNT, DEMO_USER_ACCOUNT, ENABLE_DEMO_WALLET, IS_LOCAL, VIEM_CHAINS, WALLETCONNECT_PROJECT_ID, localChain } from "./config";

const icon =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 40 40'><rect width='40' height='40' rx='10' fill='#7c5cff'/><path d='M20 9l9 4v7c0 6-4 9-9 11-5-2-9-5-9-11v-7z' fill='none' stroke='white' stroke-width='3' stroke-linejoin='round'/></svg>`
  );

/** Local-only wallets backed by wagmi's mock connector: they sign via the (unlocked) Hardhat accounts. */
const makeDemoWallet = (id: string, name: string, account: `0x${string}`) => (): Wallet => ({
  id, name, iconUrl: icon, iconBackground: "#12142a", installed: true,
  createConnector: (walletDetails) =>
    createConnector((config) => {
      const FLAG = `admin:${id}:connected`;   // reload keeps the session; a fresh browser must click Connect
      const base: any = mock({ accounts: [account], features: { reconnect: true, defaultConnected: true } })(config);
      return {
        ...base,
        ...walletDetails,
        async connect(p: unknown) { const r = await base.connect(p); localStorage.setItem(FLAG, "1"); return r; },
        async disconnect() { localStorage.removeItem(FLAG); await base.disconnect(); },
        async isAuthorized() { return typeof localStorage !== "undefined" && localStorage.getItem(FLAG) === "1" && (await base.isAuthorized()); },
      } as any;
    }),
});

function buildConnectors() {
  const projectId = WALLETCONNECT_PROJECT_ID || "00000000000000000000000000000000";
  const groups = [];
  if (ENABLE_DEMO_WALLET) groups.push({ groupName: "Local demo", wallets: [makeDemoWallet("demo-admin-wallet", "Demo Admin Wallet", DEMO_ADMIN_ACCOUNT), makeDemoWallet("demo-user-wallet", "Demo Other Wallet (not the owner)", DEMO_USER_ACCOUNT)] });
  const wallets = [metaMaskWallet, ...(IS_LOCAL ? [] : [coinbaseWallet]), ...(WALLETCONNECT_PROJECT_ID ? [walletConnectWallet] : []), injectedWallet];
  groups.push({ groupName: "Wallets", wallets });
  return connectorsForWallets(groups, { appName: APP_NAME, projectId });
}

// every chain of the environment is known to wagmi, so the owner wallet can follow the console's chain selector
const chains = VIEM_CHAINS as unknown as readonly [typeof localChain, ...(typeof localChain)[]];
export const wagmiConfig = createConfig({
  chains,
  connectors: buildConnectors(),
  ssr: true,
  transports: Object.fromEntries(
    CHAINS.map((c, i) => [
      VIEM_CHAINS[i].id,
      IS_LOCAL ? http(c.rpcUrls[0], { batch: true }) : fallback(c.rpcUrls.map((u) => http(u, { batch: true }))),
    ]),
  ) as unknown as Record<31337, ReturnType<typeof http>>,
});
