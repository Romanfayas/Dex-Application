"use client";

import { connectorsForWallets, type Wallet } from "@rainbow-me/rainbowkit";
import { coinbaseWallet, injectedWallet, metaMaskWallet, walletConnectWallet } from "@rainbow-me/rainbowkit/wallets";
import { createConfig, createConnector, fallback, http } from "wagmi";
import { mock } from "wagmi/connectors";
import { APP_NAME, CHAINS, DEMO_ACCOUNTS, ENABLE_DEMO_WALLET, IS_LOCAL, VIEM_CHAINS, WALLETCONNECT_PROJECT_ID, localChain } from "./config";

const demoIcon =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 40 40'><defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'><stop stop-color='#7c5cff'/><stop offset='1' stop-color='#22d3ee'/></linearGradient></defs><rect width='40' height='40' rx='10' fill='url(#g)'/><path d='M12 20l6 6 10-12' stroke='white' stroke-width='3.5' fill='none' stroke-linecap='round' stroke-linejoin='round'/></svg>`
  );

/** Local-only wallets backed by wagmi's mock connector: they sign via the (unlocked) Hardhat accounts. */
const makeDemoWallet = (id: string, name: string, accounts: readonly `0x${string}`[]) => (): Wallet => ({
  id,
  name,
  iconUrl: demoIcon,
  iconBackground: "#12142a",
  installed: true,
  createConnector: (walletDetails) =>
    createConnector((config) => {
      // The mock connector keeps its "connected" flag in memory only. We persist the user's intent in
      // localStorage so a page reload restores the session, while a fresh browser still has to click "Connect".
      const FLAG = `dex:${id}:connected`;
      const base: any = mock({ accounts: accounts as unknown as readonly [`0x${string}`, ...`0x${string}`[]], features: { reconnect: true, defaultConnected: true } })(config);
      return {
        ...base,
        ...walletDetails,
        async connect(p: unknown) { const r = await base.connect(p); localStorage.setItem(FLAG, "1"); return r; },
        async disconnect() { localStorage.removeItem(FLAG); await base.disconnect(); },
        async isAuthorized() { return typeof localStorage !== "undefined" && localStorage.getItem(FLAG) === "1" && (await base.isAuthorized()); },
      } as any;
    }),
});
const demoWallet = makeDemoWallet("demo-wallet", "Demo Wallet", DEMO_ACCOUNTS);

function buildConnectors() {
  const projectId = WALLETCONNECT_PROJECT_ID || "00000000000000000000000000000000";
  const groups = [];
  if (ENABLE_DEMO_WALLET) groups.push({ groupName: "Demo", wallets: [demoWallet] });
  // Coinbase's SDK calls out to keys.coinbase.com on load, so it is only enabled for the public testnet build.
  const wallets = [metaMaskWallet, ...(IS_LOCAL ? [] : [coinbaseWallet]), ...(WALLETCONNECT_PROJECT_ID ? [walletConnectWallet] : []), injectedWallet];
  groups.push({ groupName: "Wallets", wallets });
  return connectorsForWallets(groups, { appName: APP_NAME, projectId });
}

// wagmi knows EVERY chain of the environment, so the wallet can follow the app's network switch
// (the app asks the wallet to switch; wagmi/RainbowKit add the chain to the wallet if it is missing).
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
