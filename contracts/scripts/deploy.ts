import { ethers, network } from "hardhat";
import * as fs from "fs";
import * as path from "path";
import { TOKENS, FARM_REWARD_PER_DAY, FARM_FUNDING } from "./config";
import { networkByChainId } from "../../packages/networks/src";

async function main() {
  const [deployer] = await ethers.getSigners();
  if (!deployer) throw new Error("No deployer account. Set DEPLOYER_PRIVATE_KEY for this network.");
  const chainId = Number((await ethers.provider.getNetwork()).chainId);
  // DEPLOY_NAME lets a rehearsal on a local node be recorded under a public network's name (see scripts/testnet.sh rehearse)
  const name = process.env.DEPLOY_NAME ?? (network.name === "localhost" ? "local" : network.name);
  console.log(`Deploying to ${name} (chainId ${chainId}) as ${deployer.address}`);

  const startBlock = await ethers.provider.getBlockNumber();

  // the wrapped native coin is called WETH on Ethereum chains and WBNB on BNB Smart Chain
  const info = networkByChainId(chainId);
  const wrapped = info?.wrapped ?? { symbol: "WETH", name: "Wrapped Ether", color: "#627EEA" };
  const weth = wrapped.symbol === "WETH"
    ? await (await ethers.getContractFactory("WETH9")).deploy()
    : await (await ethers.getContractFactory("WrappedNative")).deploy(wrapped.name, wrapped.symbol);
  await weth.waitForDeployment();
  console.log(`  ${wrapped.symbol} -> ${await weth.getAddress()}`);
  const factory = await (await ethers.getContractFactory("DexFactory")).deploy();
  await factory.waitForDeployment();
  const router = await (await ethers.getContractFactory("DexRouter")).deploy(await factory.getAddress(), await weth.getAddress());
  await router.waitForDeployment();

  const book = await (await ethers.getContractFactory("LimitOrderBook")).deploy(await router.getAddress());
  await book.waitForDeployment();
  console.log(`  LimitOrderBook -> ${await book.getAddress()}`);

  const dca = await (await ethers.getContractFactory("DcaVault")).deploy(await router.getAddress());
  await dca.waitForDeployment();
  console.log(`  DcaVault -> ${await dca.getAddress()}`);

  const launchpad = await (await ethers.getContractFactory("TokenLaunchpad")).deploy(await router.getAddress());
  await launchpad.waitForDeployment();
  console.log(`  TokenLaunchpad -> ${await launchpad.getAddress()}`);

  const T = await ethers.getContractFactory("TestToken");
  const tokens: any[] = [];
  // on public testnets a mintable stand-in for the native coin lets the main pools be deep without spending scarce testnet coin
  const standIn = info?.standIn ? [{ symbol: info.standIn.symbol, name: info.standIn.name, decimals: 18, color: info.standIn.color }] : [];
  for (const t of [...TOKENS, ...standIn]) {
    const c = await T.deploy(t.name, t.symbol, t.decimals, deployer.address);
    await c.waitForDeployment();
    tokens.push({ symbol: t.symbol, name: t.name, decimals: t.decimals, address: await c.getAddress(), color: t.color, isTest: true });
    console.log(`  ${t.symbol} -> ${await c.getAddress()}`);
  }

  const nova = tokens.find((t) => t.symbol === "NOVA")!;
  const rewardPerSecond = ethers.parseUnits(String(FARM_REWARD_PER_DAY), 18) / 86400n;
  const farm = await (await ethers.getContractFactory("LpFarm")).deploy(nova.address, rewardPerSecond, deployer.address);
  await farm.waitForDeployment();
  const novaC = await ethers.getContractAt("TestToken", nova.address);
  await (await novaC.mint(await farm.getAddress(), ethers.parseUnits(String(FARM_FUNDING), 18))).wait();
  console.log(`  LpFarm -> ${await farm.getAddress()} (${FARM_REWARD_PER_DAY} NOVA/day, funded ${FARM_FUNDING})`);

  const out = {
    network: name,
    chainId,
    deployer: deployer.address,
    deployBlock: startBlock + 1,
    contracts: {
      weth: await weth.getAddress(),
      factory: await factory.getAddress(),
      router: await router.getAddress(),
      limitOrderBook: await book.getAddress(),
      dcaVault: await dca.getAddress(),
      farm: await farm.getAddress(),
      launchpad: await launchpad.getAddress(),
      rewardToken: nova.address,
    },
    tokens: [
      { symbol: wrapped.symbol, name: wrapped.name, decimals: 18, address: await weth.getAddress(), color: wrapped.color, isTest: false, isNative: false },
      ...tokens,
    ],
    seeded: false,
  };
  const dir = path.join(__dirname, "..", "..", "deployments");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify(out, null, 2));
  console.log(`Wrote deployments/${name}.json (deployBlock ${out.deployBlock})`);
}

main().catch((e) => { console.error(e); process.exit(1); });
