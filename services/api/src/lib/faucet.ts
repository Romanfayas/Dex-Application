import { createPublicClient, createWalletClient, http, parseEther, parseUnits, defineChain, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { testTokenAbi } from "@dex/abi";
import { config, deployment } from "../config.js";

export const chain = defineChain({
  id: deployment.chainId,
  name: deployment.network,
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [config.rpcUrl] } },
});

export const publicClient = createPublicClient({ chain, transport: http(config.rpcUrl) });

const account = config.faucetKey ? privateKeyToAccount(config.faucetKey as Hex) : null;
const walletClient = account ? createWalletClient({ account, chain, transport: http(config.rpcUrl) }) : null;

export const faucetAddress = account?.address ?? null;

// Serialize faucet transactions so nonces never collide.
let queue: Promise<unknown> = Promise.resolve();
export function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

export function claimAmountFor(priceUsd: number, decimals: number): bigint {
  const units = priceUsd > 0 ? config.faucetUsdPerClaim / priceUsd : 1000;
  // round to a "nice" number of units
  const nice = units >= 100 ? Math.round(units) : Number(units.toPrecision(2));
  return parseUnits(String(nice), decimals);
}

export async function mintToken(token: `0x${string}`, to: `0x${string}`, amount: bigint) {
  if (!walletClient) throw new Error("Faucet is not configured");
  return serial(async () => {
    const hash = await walletClient.writeContract({ address: token, abi: testTokenAbi, functionName: "mint", args: [to, amount] });
    await publicClient.waitForTransactionReceipt({ hash });
    return hash;
  });
}

export async function sendEth(to: `0x${string}`) {
  if (!walletClient) throw new Error("Faucet is not configured");
  return serial(async () => {
    const hash = await walletClient.sendTransaction({ to, value: parseEther(config.faucetEthAmount) });
    await publicClient.waitForTransactionReceipt({ hash });
    return hash;
  });
}
