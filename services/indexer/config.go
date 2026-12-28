package main

import (
	"encoding/json"
	"fmt"
	"os"
	"strconv"
	"strings"
)

// Config is the settings of ONE chain's indexer worker. The process runs one worker per enabled chain.
type Config struct {
	Chain         string   // registry id, e.g. "bsc-testnet"
	Schema        string   // Postgres schema that holds this chain's tables, e.g. "bsc_testnet"
	RPCURLs       []string // first = primary
	RPCURL        string   // the URL in use
	DatabaseURL   string
	Deployment    Deployment
	Confirmations uint64
	BatchBlocks   uint64
	PollMS        int
	StableSymbols map[string]bool
}

type Deployment struct {
	Network     string `json:"network"`
	ChainID     int64  `json:"chainId"`
	DeployBlock uint64 `json:"deployBlock"`
	Contracts   struct {
		Weth           string `json:"weth"`
		Factory        string `json:"factory"`
		Router         string `json:"router"`
		LimitOrderBook string `json:"limitOrderBook"`
		DcaVault       string `json:"dcaVault"`
	} `json:"contracts"`
	Tokens []DeployedToken `json:"tokens"`
}

type DeployedToken struct {
	Symbol   string `json:"symbol"`
	Name     string `json:"name"`
	Decimals int    `json:"decimals"`
	Address  string `json:"address"`
	Color    string `json:"color"`
	IsTest   bool   `json:"isTest"`
}

func env(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

func envInt(key string, def int) int {
	if v := os.Getenv(key); v != "" {
		if n, err := strconv.Atoi(v); err == nil {
			return n
		}
	}
	return def
}

func stableSymbols() map[string]bool {
	m := map[string]bool{}
	for _, s := range strings.Split(env("STABLE_SYMBOLS", "tUSDC,tUSDT,tDAI"), ",") {
		if s = strings.TrimSpace(s); s != "" {
			m[s] = true
		}
	}
	return m
}

func readDeployment(file string) (Deployment, error) {
	var d Deployment
	raw, err := os.ReadFile(file)
	if err != nil {
		return d, fmt.Errorf("read deployment file %s: %w", file, err)
	}
	if err := json.Unmarshal(raw, &d); err != nil {
		return d, fmt.Errorf("parse deployment file: %w", err)
	}
	if d.Contracts.Factory == "" {
		return d, fmt.Errorf("deployment file has no factory address")
	}
	return d, nil
}

// registryNetwork mirrors one entry of packages/networks/networks.json (generated from the TypeScript registry).
type registryNetwork struct {
	ID            string   `json:"id"`
	Env           string   `json:"env"`
	ChainID       int64    `json:"chainId"`
	Name          string   `json:"name"`
	Schema        string   `json:"schema"`
	EnvPrefix     string   `json:"envPrefix"`
	RPCURLs       []string `json:"rpcUrls"`
	Confirmations uint64   `json:"confirmations"`
	PollMs        int      `json:"pollMs"`
}

// AppConfig is everything the process needs: the environment, the shared database and one Config per usable chain.
type AppConfig struct {
	Env         string
	DatabaseURL string
	Chains      []*Config
	Skipped     []string // chains of the environment that are not running, with the reason
}

var validEnvs = map[string]bool{"local": true, "testnet": true, "mainnet": true}

func defaultDatabase(chainEnv string) string {
	return "postgres://dex:dex@localhost:5433/dex_" + chainEnv + "?sslmode=disable"
}

// LoadApp reads CHAIN_ENV, the chain registry and each chain's deployment, like the API does, so both always agree
// on which chains exist. A chain without a deployment (or switched off with <PREFIX>_ENABLED=false) is skipped, not fatal.
func LoadApp() (*AppConfig, error) {
	chainEnv := strings.ToLower(strings.TrimSpace(env("CHAIN_ENV", "testnet")))
	if !validEnvs[chainEnv] {
		return nil, fmt.Errorf("CHAIN_ENV must be local, testnet or mainnet (got %q)", chainEnv)
	}
	if chainEnv == "mainnet" && os.Getenv("ALLOW_MAINNET") != "true" {
		return nil, fmt.Errorf("CHAIN_ENV=mainnet requires ALLOW_MAINNET=true")
	}
	app := &AppConfig{Env: chainEnv, DatabaseURL: env("DATABASE_URL", defaultDatabase(chainEnv))}

	regFile := env("NETWORKS_FILE", "../../packages/networks/networks.json")
	raw, err := os.ReadFile(regFile)
	if err != nil {
		return nil, fmt.Errorf("read network registry %s (run scripts/start.sh or `pnpm --filter @dex/networks export`): %w", regFile, err)
	}
	var reg struct {
		Networks []registryNetwork `json:"networks"`
	}
	if err := json.Unmarshal(raw, &reg); err != nil {
		return nil, fmt.Errorf("parse network registry: %w", err)
	}
	depDir := env("DEPLOYMENTS_DIR", "../../deployments")
	for _, n := range reg.Networks {
		if n.Env != chainEnv {
			continue
		}
		if os.Getenv(n.EnvPrefix+"_ENABLED") == "false" {
			app.Skipped = append(app.Skipped, n.ID+": switched off ("+n.EnvPrefix+"_ENABLED=false)")
			continue
		}
		dep, err := readDeployment(depDir + "/" + n.ID + ".json")
		if err != nil {
			app.Skipped = append(app.Skipped, n.ID+": not deployed")
			continue
		}
		if dep.ChainID != n.ChainID {
			app.Skipped = append(app.Skipped, fmt.Sprintf("%s: deployment is for chain %d, expected %d", n.ID, dep.ChainID, n.ChainID))
			continue
		}
		urls := []string{}
		for _, k := range []string{n.EnvPrefix + "_RPC_URL", n.EnvPrefix + "_RPC_URL_FALLBACK"} {
			if v := strings.TrimSpace(os.Getenv(k)); v != "" {
				urls = append(urls, v)
			}
		}
		if len(urls) == 0 {
			urls = n.RPCURLs
		}
		app.Chains = append(app.Chains, &Config{
			Chain: n.ID, Schema: n.Schema, RPCURLs: urls, RPCURL: urls[0], DatabaseURL: app.DatabaseURL, Deployment: dep,
			Confirmations: uint64(envInt(n.EnvPrefix+"_CONFIRMATIONS", int(n.Confirmations))),
			BatchBlocks:   uint64(envInt("BATCH_BLOCKS", 2000)),
			PollMS:        envInt(n.EnvPrefix+"_POLL_MS", n.PollMs),
			StableSymbols: stableSymbols(),
		})
	}
	return app, nil
}

// LoadConfig reads a single chain from DEPLOYMENT_FILE (used by tests and for pointing one worker at a custom deployment).
func LoadConfig() (*Config, error) {
	c := &Config{
		RPCURL:        env("RPC_URL", "http://127.0.0.1:8545"),
		DatabaseURL:   env("DATABASE_URL", defaultDatabase("local")),
		Confirmations: uint64(envInt("CONFIRMATIONS", 0)),
		BatchBlocks:   uint64(envInt("BATCH_BLOCKS", 2000)),
		PollMS:        envInt("POLL_MS", 1500),
		StableSymbols: stableSymbols(),
	}
	c.RPCURLs = []string{c.RPCURL}
	dep, err := readDeployment(env("DEPLOYMENT_FILE", "../../deployments/local.json"))
	if err != nil {
		return nil, err
	}
	c.Deployment = dep
	c.Chain = dep.Network
	return c, nil
}
