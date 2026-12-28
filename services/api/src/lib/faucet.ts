import { createWalletClient, fallback, http, parseEther, parseUnits, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { testTokenAbi } from "@dex/abi";
import { config } from "../config.js";
import type { Chain } from "../chains.js";

/** Mints test tokens and sends gas coin on ONE chain (testnet/local only: no key is ever loaded on mainnet). */
export interface Faucet {
  address: string | null;
  /** Native coin sent with each claim, for gas (decimal string). */
  ethAmount: string;
  mint(token: `0x${string}`, to: `0x${string}`, amount: bigint): Promise<`0x${string}`>;
  sendEth(to: `0x${string}`): Promise<`0x${string}`>;
}

export function createFaucet(chain: Chain): Faucet {
  // never load a signing key for a real-money chain, whatever the environment says
  const account = config.faucetKey && chain.net.testnet ? privateKeyToAccount(config.faucetKey as Hex) : null;
  const wallet = account
    ? createWalletClient({
        account, chain: chain.viemChain,
        transport: chain.rpcUrls.length > 1 ? fallback(chain.rpcUrls.map((u) => http(u)), { rank: false }) : http(chain.rpcUrls[0]),
      })
    : null;
  const ethAmount = config.faucetEthAmount || chain.net.faucetNativeDrip;
  return {
    address: account?.address ?? null,
    ethAmount,
    async mint(token, to, amount) {
      if (!wallet) throw new Error("Faucet is not configured");
      return chain.serial(async () => {
        const hash = await wallet.writeContract({ address: token, abi: testTokenAbi, functionName: "mint", args: [to, amount] });
        await chain.publicClient.waitForTransactionReceipt({ hash });
        return hash;
      });
    },
    async sendEth(to) {
      if (!wallet) throw new Error("Faucet is not configured");
      return chain.serial(async () => {
        const hash = await wallet.sendTransaction({ to, value: parseEther(ethAmount) });
        await chain.publicClient.waitForTransactionReceipt({ hash });
        return hash;
      });
    },
  };
}

const STABLE_RE = /^(t|m|w)?(usd[ct]|dai|busd|fdusd|usde)$/i;
const isStableToken = (symbol?: string, isStable?: boolean) => !!isStable || (!!symbol && STABLE_RE.test(symbol));

/**
 * What one claim of a test token pays: the same USD value for every token (config.faucetUsdPerClaim), converted at the
 * REAL price when we have one (live market feed), else the pool's price. Stablecoins are $1 so they pay that many tokens.
 * A token listed in FAUCET_AMOUNTS (tWBTC = 0.3 by default) pays exactly that many tokens instead.
 * Test tokens are free to mint, so this is a demo amount, not a balance of anything real.
 */
export function claimAmountFor(priceUsd: number, decimals: number, symbol?: string, isStable?: boolean): bigint {
  const fixed = symbol ? config.faucetAmounts[symbol] : undefined;
  if (fixed) return parseUnits(fixed, decimals);
  const usd = config.faucetUsdPerClaim;
  if (isStableToken(symbol, isStable)) return parseUnits(String(usd), decimals);
  const units = priceUsd > 0 ? usd / priceUsd : usd;
  // two significant digits keeps the number readable (0.021 tWBTC, 4,300 tLINK); big amounts are whole tokens
  const nice = units >= 100 ? Math.round(units) : Number(units.toPrecision(2));
  return parseUnits(nice.toFixed(Math.min(decimals, 12)).replace(/\.?0+$/, ""), decimals);
}

/** The price a claim is converted at: live market price when the token follows a real asset, else the pool price. */
export function dripPriceUsd(marketPrice: number | null | undefined, poolPrice: number): number {
  return marketPrice && marketPrice > 0 ? marketPrice : poolPrice;
}
