package main

import (
	"encoding/json"
	"fmt"
	"os"
	"strconv"
	"strings"
)

type Config struct {
	RPCURL        string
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

func LoadConfig() (*Config, error) {
	c := &Config{
		RPCURL:        env("RPC_URL", "http://127.0.0.1:8545"),
		DatabaseURL:   env("DATABASE_URL", "postgres://dex:dex@localhost:5433/dex?sslmode=disable"),
		Confirmations: uint64(envInt("CONFIRMATIONS", 0)),
		BatchBlocks:   uint64(envInt("BATCH_BLOCKS", 2000)),
		PollMS:        envInt("POLL_MS", 1500),
		StableSymbols: map[string]bool{},
	}
	for _, s := range strings.Split(env("STABLE_SYMBOLS", "tUSDC,tUSDT,tDAI"), ",") {
		if s = strings.TrimSpace(s); s != "" {
			c.StableSymbols[s] = true
		}
	}
	file := env("DEPLOYMENT_FILE", "../../deployments/local.json")
	raw, err := os.ReadFile(file)
	if err != nil {
		return nil, fmt.Errorf("read deployment file %s: %w", file, err)
	}
	if err := json.Unmarshal(raw, &c.Deployment); err != nil {
		return nil, fmt.Errorf("parse deployment file: %w", err)
	}
	if c.Deployment.Contracts.Factory == "" {
		return nil, fmt.Errorf("deployment file has no factory address")
	}
	return c, nil
}
