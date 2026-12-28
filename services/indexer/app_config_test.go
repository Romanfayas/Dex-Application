package main

import (
	"os"
	"path/filepath"
	"testing"
)

const testRegistry = `{"networks":[
 {"id":"local","env":"local","chainId":31337,"name":"Local","schema":"local","envPrefix":"LOCAL","rpcUrls":["http://127.0.0.1:8545"],"confirmations":0,"pollMs":1500},
 {"id":"sepolia","env":"testnet","chainId":11155111,"name":"Sepolia","schema":"sepolia","envPrefix":"SEPOLIA","rpcUrls":["https://a.example"],"confirmations":2,"pollMs":6000},
 {"id":"bsc-testnet","env":"testnet","chainId":97,"name":"BNB testnet","schema":"bsc_testnet","envPrefix":"BSC_TESTNET","rpcUrls":["https://b.example"],"confirmations":3,"pollMs":4000},
 {"id":"bsc","env":"mainnet","chainId":56,"name":"BNB","schema":"bsc","envPrefix":"BSC","rpcUrls":["https://c.example"],"confirmations":15,"pollMs":3000}
]}`

func writeFixture(t *testing.T, deployed map[string]int64) {
	t.Helper()
	dir := t.TempDir()
	reg := filepath.Join(dir, "networks.json")
	if err := os.WriteFile(reg, []byte(testRegistry), 0o600); err != nil {
		t.Fatal(err)
	}
	dep := filepath.Join(dir, "deployments")
	_ = os.Mkdir(dep, 0o700)
	for id, chainID := range deployed {
		body := `{"network":"` + id + `","chainId":` + itoa(chainID) + `,"deployBlock":5,"contracts":{"factory":"0xf","router":"0xr","weth":"0xw"},"tokens":[]}`
		if err := os.WriteFile(filepath.Join(dep, id+".json"), []byte(body), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv("NETWORKS_FILE", reg)
	t.Setenv("DEPLOYMENTS_DIR", dep)
}

func itoa(n int64) string {
	b := []byte{}
	if n == 0 {
		return "0"
	}
	for n > 0 {
		b = append([]byte{byte('0' + n%10)}, b...)
		n /= 10
	}
	return string(b)
}

func ids(cs []*Config) []string {
	out := []string{}
	for _, c := range cs {
		out = append(out, c.Chain)
	}
	return out
}

func TestLoadAppOnlyServesTheChosenEnvironment(t *testing.T) {
	writeFixture(t, map[string]int64{"sepolia": 11155111, "bsc-testnet": 97, "local": 31337})
	t.Setenv("CHAIN_ENV", "testnet")
	app, err := LoadApp()
	if err != nil {
		t.Fatal(err)
	}
	if got := ids(app.Chains); len(got) != 2 || got[0] != "sepolia" || got[1] != "bsc-testnet" {
		t.Fatalf("testnet should serve sepolia + bsc-testnet only, got %v", got)
	}
	if app.Chains[1].Schema != "bsc_testnet" || app.Chains[1].Confirmations != 3 {
		t.Errorf("registry values not applied: %+v", app.Chains[1])
	}
}

func TestLoadAppSkipsUndeployedAndSwitchedOffChains(t *testing.T) {
	writeFixture(t, map[string]int64{"sepolia": 11155111}) // bsc-testnet has no deployment
	t.Setenv("CHAIN_ENV", "testnet")
	app, err := LoadApp()
	if err != nil {
		t.Fatal(err)
	}
	if got := ids(app.Chains); len(got) != 1 || got[0] != "sepolia" || len(app.Skipped) != 1 {
		t.Fatalf("expected only sepolia and one skipped chain, got %v / %v", got, app.Skipped)
	}
	t.Setenv("SEPOLIA_ENABLED", "false")
	app, _ = LoadApp()
	if len(app.Chains) != 0 || len(app.Skipped) != 2 {
		t.Fatalf("sepolia should be switched off: %v / %v", ids(app.Chains), app.Skipped)
	}
}

func TestLoadAppRejectsADeploymentForTheWrongChain(t *testing.T) {
	writeFixture(t, map[string]int64{"sepolia": 97})
	t.Setenv("CHAIN_ENV", "testnet")
	app, _ := LoadApp()
	if len(app.Chains) != 0 {
		t.Fatalf("a deployment for another chain id must not be indexed: %v", ids(app.Chains))
	}
}

func TestLoadAppRpcOverrideAndMainnetGuard(t *testing.T) {
	writeFixture(t, map[string]int64{"sepolia": 11155111, "bsc": 56})
	t.Setenv("CHAIN_ENV", "testnet")
	t.Setenv("SEPOLIA_RPC_URL", "https://private.example/key")
	t.Setenv("SEPOLIA_RPC_URL_FALLBACK", "https://backup.example")
	app, _ := LoadApp()
	if got := app.Chains[0].RPCURLs; len(got) != 2 || got[0] != "https://private.example/key" {
		t.Errorf("env RPC override ignored: %v", got)
	}
	t.Setenv("CHAIN_ENV", "mainnet")
	if _, err := LoadApp(); err == nil {
		t.Error("mainnet must be refused without ALLOW_MAINNET=true")
	}
	t.Setenv("ALLOW_MAINNET", "true")
	app, err := LoadApp()
	if err != nil || len(app.Chains) != 1 || app.Chains[0].Chain != "bsc" {
		t.Errorf("mainnet with the opt-in should serve bsc: %v %v", err, app)
	}
	t.Setenv("CHAIN_ENV", "production")
	if _, err := LoadApp(); err == nil {
		t.Error("unknown CHAIN_ENV must be rejected")
	}
}
