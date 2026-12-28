import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_DB, MARKET_REFS, NETWORKS, NETWORK_IDS, PUBLIC_NETWORK_IDS, chainEnabledByEnv, chainsForEnv, envPrefix, isChainEnv, networkByChainId, networkInfo, rpcUrlsFor, schemaName } from "@dex/networks";

describe("network registry", () => {
  it("every chain belongs to exactly one environment, and testnet/local chains are flagged as testnets", () => {
    for (const n of Object.values(NETWORKS)) {
      assert.ok(isChainEnv(n.env), `${n.id}: bad env ${n.env}`);
      assert.equal(n.testnet, n.env !== "mainnet", `${n.id}: testnet flag must match its environment`);
    }
    assert.deepEqual(chainsForEnv("testnet").map((n) => n.id).sort(), ["bsc-testnet", "sepolia"]);
    assert.deepEqual(chainsForEnv("local").map((n) => n.id), ["local"]);
    assert.deepEqual(chainsForEnv("mainnet").map((n) => n.id).sort(), ["bsc", "ethereum"]);
    assert.deepEqual([...PUBLIC_NETWORK_IDS].sort(), ["bsc-testnet", "sepolia"]);
  });
  it("mainnets carry the canonical wrapped-coin contract and never get test-only features", () => {
    assert.equal(NETWORKS.ethereum.chainId, 1);
    assert.equal(NETWORKS.bsc.chainId, 56);
    for (const n of chainsForEnv("mainnet")) {
      assert.match(n.wrapped.address ?? "", /^0x[0-9a-fA-F]{40}$/, `${n.id} needs the real wrapped-coin address`);
      assert.equal(n.standIn, undefined, `${n.id} must not have a mintable stand-in token`);
      assert.equal(n.faucetNativeDrip, "0", `${n.id} must not have a faucet`);
      assert.equal(n.faucetUrl, null);
    }
  });
  it("Sepolia and BNB testnet have the right ids, coins and explorers", () => {
    assert.equal(NETWORKS.sepolia.chainId, 11155111);
    assert.equal(NETWORKS.sepolia.native.symbol, "ETH");
    assert.equal(NETWORKS.sepolia.wrapped.symbol, "WETH");
    assert.equal(NETWORKS["bsc-testnet"].chainId, 97);
    assert.equal(NETWORKS["bsc-testnet"].native.symbol, "tBNB");
    assert.equal(NETWORKS["bsc-testnet"].wrapped.symbol, "WBNB");
    assert.equal(NETWORKS["bsc-testnet"].explorer, "https://testnet.bscscan.com");
    for (const n of NETWORK_IDS.map((i) => NETWORKS[i]).filter((n) => n.env !== "local")) assert.match(n.rpcUrls[0], /^https:\/\//, "public RPCs use TLS");
  });
  it("chain ids, schema names and env-variable prefixes never collide", () => {
    const uniq = (xs: unknown[]) => new Set(xs).size === xs.length;
    assert.ok(uniq(NETWORK_IDS.map((i) => NETWORKS[i].chainId)));
    assert.ok(uniq(NETWORK_IDS.map(schemaName)));
    assert.ok(uniq(NETWORK_IDS.map(envPrefix)));
    assert.equal(schemaName("bsc-testnet"), "bsc_testnet");
    assert.equal(envPrefix("bsc-testnet"), "BSC_TESTNET");
    assert.ok(uniq(Object.values(DEFAULT_DB)), "each environment has its own database");
  });
  it("RPC urls can be overridden per chain and a chain can be switched off from the environment", () => {
    assert.deepEqual(rpcUrlsFor("sepolia", {}), NETWORKS.sepolia.rpcUrls);
    assert.deepEqual(rpcUrlsFor("sepolia", { SEPOLIA_RPC_URL: " https://rpc.example/key ", SEPOLIA_RPC_URL_FALLBACK: "https://b.example" }), ["https://rpc.example/key", "https://b.example"]);
    assert.deepEqual(rpcUrlsFor("bsc-testnet", { SEPOLIA_RPC_URL: "https://x" }), NETWORKS["bsc-testnet"].rpcUrls);
    assert.equal(chainEnabledByEnv("sepolia", {}), true);
    assert.equal(chainEnabledByEnv("sepolia", { SEPOLIA_ENABLED: "false" }), false);
    assert.equal(chainEnabledByEnv("bsc-testnet", { SEPOLIA_ENABLED: "false" }), true);
  });
  it("looks networks up by name and chain id, and rejects unknown names", () => {
    assert.equal(networkInfo("bsc-testnet").chainId, 97);
    assert.equal(networkByChainId(11155111)?.id, "sepolia");
    assert.equal(networkByChainId(56)?.id, "bsc");
    assert.equal(networkByChainId(999999), undefined);
    assert.throws(() => networkInfo("mainnet"), /Unknown network/);
  });
});

describe("market prices", () => {
  it("every public network's wrapped coin and stand-in token follow the same real asset", () => {
    for (const id of PUBLIC_NETWORK_IDS) {
      const n = NETWORKS[id];
      assert.ok(MARKET_REFS[n.wrapped.symbol], `${id}: no market price for ${n.wrapped.symbol}`);
      assert.ok(n.standIn, `${id}: needs a mintable stand-in so deep pools do not use scarce testnet coin`);
      assert.ok(MARKET_REFS[n.standIn!.symbol], `${id}: no market price for ${n.standIn!.symbol}`);
      assert.equal(MARKET_REFS[n.standIn!.symbol].label, MARKET_REFS[n.wrapped.symbol].label, `${id}: stand-in follows a different asset than the wrapped coin`);
    }
  });
});
