import { HardhatUserConfig } from "hardhat/config";
import "@nomicfoundation/hardhat-toolbox";
import * as dotenv from "dotenv";
dotenv.config();

const DEPLOYER_KEY = process.env.DEPLOYER_PRIVATE_KEY;
const SEPOLIA_RPC = process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com";

// When set (e.g. CHAIN_HISTORY_DAYS=8) the local node starts N days in the past so the
// seed script can generate realistic chart history without waiting.
const historyDays = Number(process.env.CHAIN_HISTORY_DAYS ?? 0);
const initialDate = historyDays > 0 ? new Date(Date.now() - historyDays * 86_400_000).toISOString() : undefined;

const config: HardhatUserConfig = {
  solidity: {
    version: "0.8.24",
    settings: { optimizer: { enabled: true, runs: 200 }, viaIR: true, evmVersion: "cancun" },
  },
  networks: {
    hardhat: { chainId: 31337, ...(initialDate ? { initialDate } : {}) },
    localhost: { url: "http://127.0.0.1:8545", chainId: 31337 },
    // Testnet. Needs DEPLOYER_PRIVATE_KEY funded with Sepolia ETH.
    sepolia: {
      url: SEPOLIA_RPC,
      chainId: 11155111,
      accounts: DEPLOYER_KEY ? [DEPLOYER_KEY] : [],
    },
  },
  etherscan: { apiKey: process.env.ETHERSCAN_API_KEY || "" },
};
export default config;
