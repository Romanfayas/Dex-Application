package main

import (
	"encoding/json"
	"math"
	"math/big"
	"os"
	"testing"

	"github.com/ethereum/go-ethereum/common"
)

// Event signatures must match the deployed contracts exactly, otherwise logs are silently ignored.
func TestEventTopicsMatchUniswapV2Signatures(t *testing.T) {
	want := map[string]struct {
		got  common.Hash
		hash string
	}{
		"Swap":        {topicSwap, "0xd78ad95fa46c994b6551d0da85fc275fe613ce37657fb8d5e3d130840159d822"},
		"Sync":        {topicSync, "0x1c411e9a96e071241c2f21f7726b17ae89e3cab4c78be50e062b03a9fffbbad1"},
		"Mint":        {topicMint, "0x4c209b5fc8ad50758f13e2e1088ba56a560dff690a1c6fef26394f4c03821c4f"},
		"Burn":        {topicBurn, "0xdccd412f0b1252819cb1fd330b93224ca42612892bb3f4f789976e6d81936496"},
		"Transfer":    {topicTransfer, "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"},
		"PairCreated": {topicPairCreated, "0x0d3648bd0f6ba80134a33ba9275ac585d9d315f0ad8355cddefde31afa28d0e9"},
	}
	for name, w := range want {
		if w.got.Hex() != w.hash {
			t.Errorf("%s topic = %s, want %s", name, w.got.Hex(), w.hash)
		}
	}
}

// The indexer's hand-written event ABI must contain every event the compiled contracts emit.
func TestEventsExistInCompiledContractABI(t *testing.T) {
	raw, err := os.ReadFile("../../contracts/artifacts/contracts/DexPair.sol/DexPair.json")
	if err != nil {
		t.Skip("contracts not compiled: run `pnpm --filter contracts compile`")
	}
	var art struct {
		ABI []struct {
			Type   string `json:"type"`
			Name   string `json:"name"`
			Inputs []struct {
				Type    string `json:"type"`
				Indexed bool   `json:"indexed"`
			} `json:"inputs"`
		} `json:"abi"`
	}
	if err := json.Unmarshal(raw, &art); err != nil {
		t.Fatal(err)
	}
	have := map[string]int{}
	for _, e := range art.ABI {
		if e.Type == "event" {
			have[e.Name] = len(e.Inputs)
		}
	}
	for _, name := range []string{"Swap", "Sync", "Mint", "Burn", "Transfer"} {
		n, ok := have[name]
		if !ok {
			t.Errorf("contract has no %s event", name)
			continue
		}
		if got := len(eventsABI.Events[name].Inputs); got != n {
			t.Errorf("%s: indexer ABI has %d inputs, contract has %d", name, got, n)
		}
	}
}

func TestToFloat(t *testing.T) {
	cases := []struct {
		in       string
		decimals int
		want     float64
	}{
		{"1000000", 6, 1},
		{"1500000000000000000", 18, 1.5},
		{"0", 18, 0},
		{"12345678", 8, 0.12345678},
		{"3650000000", 6, 3650},
	}
	for _, c := range cases {
		v, _ := new(big.Int).SetString(c.in, 10)
		if got := toFloat(v, c.decimals); math.Abs(got-c.want) > 1e-12*math.Max(1, c.want) {
			t.Errorf("toFloat(%s,%d) = %v, want %v", c.in, c.decimals, got, c.want)
		}
	}
	if toFloat(nil, 18) != 0 {
		t.Error("nil must be 0")
	}
}

func TestIntervalsAreBucketAligned(t *testing.T) {
	ts := int64(1797866909) // arbitrary
	for _, iv := range intervals {
		b := ts / iv.Secs * iv.Secs
		if b > ts || ts-b >= iv.Secs || b%iv.Secs != 0 {
			t.Errorf("%s bucket %d not aligned for ts %d", iv.Name, b, ts)
		}
	}
}

func TestAddrFromTopicLowercases(t *testing.T) {
	h := common.HexToHash("0x000000000000000000000000F39Fd6e51aad88F6F4ce6aB8827279cffFb92266")
	if got := addrFromTopic(h); got != "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266" {
		t.Errorf("got %s", got)
	}
}

func TestLoadConfigFromDeployment(t *testing.T) {
	t.Setenv("DEPLOYMENT_FILE", "../../deployments/local.json")
	t.Setenv("STABLE_SYMBOLS", "tUSDC, tUSDT")
	cfg, err := LoadConfig()
	if err != nil {
		t.Skip("no local deployment available:", err)
	}
	if !cfg.StableSymbols["tUSDT"] || cfg.StableSymbols["tDAI"] {
		t.Errorf("stable symbols parsed wrong: %v", cfg.StableSymbols)
	}
	if cfg.Deployment.Contracts.Factory == "" || len(cfg.Deployment.Tokens) == 0 {
		t.Error("deployment not parsed")
	}
}

func TestPickPrice(t *testing.T) {
	deepStable := priceCand{Price: 106_000, DepthUSD: 900_000, CounterStable: true}
	thinStable := priceCand{Price: 90_000, DepthUSD: 5_000, CounterStable: true}
	deepVolatile := priceCand{Price: 107_000, DepthUSD: 5_000_000, CounterStable: false}
	thinMispriced := priceCand{Price: 135_000, DepthUSD: 4_000, CounterStable: false}

	cases := []struct {
		name  string
		in    []priceCand
		want  float64
		found bool
	}{
		{"no candidates", nil, 0, false},
		{"deepest stable pool wins", []priceCand{thinStable, deepStable}, 106_000, true},
		{"thin mispriced pool cannot override a deep one", []priceCand{deepStable, thinMispriced}, 106_000, true},
		{"stable tier beats a deeper non-stable pool", []priceCand{deepVolatile, deepStable}, 106_000, true},
		{"falls back to non-stable pools when no stable pool exists", []priceCand{thinMispriced, deepVolatile}, 107_000, true},
		{"dust pools are ignored", []priceCand{{Price: 1, DepthUSD: 0.5, CounterStable: true}}, 0, false},
		{"zero price is ignored", []priceCand{{Price: 0, DepthUSD: 1e6, CounterStable: true}}, 0, false},
	}
	for _, c := range cases {
		got, ok := pickPrice(c.in)
		if got != c.want || ok != c.found {
			t.Errorf("%s: got (%v,%v) want (%v,%v)", c.name, got, ok, c.want, c.found)
		}
	}
}

// The hand-written automation ABI must match the compiled contracts exactly (names, types, indexed flags).
func TestAutomationEventsMatchCompiledContracts(t *testing.T) {
	for _, c := range []struct {
		name  string
		count int
	}{{"LimitOrderBook", 4}, {"DcaVault", 4}} {
		raw, err := os.ReadFile("../../contracts/artifacts/contracts/" + c.name + ".sol/" + c.name + ".json")
		if err != nil {
			t.Skip("contracts not compiled")
		}
		var art struct {
			ABI []struct {
				Type   string `json:"type"`
				Name   string `json:"name"`
				Inputs []struct {
					Type    string `json:"type"`
					Indexed bool   `json:"indexed"`
				} `json:"inputs"`
			} `json:"abi"`
		}
		if err := json.Unmarshal(raw, &art); err != nil {
			t.Fatal(err)
		}
		checked := 0
		for _, e := range art.ABI {
			if e.Type != "event" {
				continue
			}
			ev, ok := automationABI.Events[e.Name]
			if !ok {
				t.Errorf("%s: indexer is missing contract event %s", c.name, e.Name)
				continue
			}
			if len(ev.Inputs) != len(e.Inputs) {
				t.Errorf("%s.%s: %d inputs in indexer, %d in contract", c.name, e.Name, len(ev.Inputs), len(e.Inputs))
				continue
			}
			for i, in := range e.Inputs {
				if ev.Inputs[i].Type.String() != in.Type || ev.Inputs[i].Indexed != in.Indexed {
					t.Errorf("%s.%s input %d: indexer (%s, indexed=%v) vs contract (%s, indexed=%v)", c.name, e.Name, i, ev.Inputs[i].Type, ev.Inputs[i].Indexed, in.Type, in.Indexed)
				}
			}
			checked++
		}
		if checked != c.count {
			t.Errorf("%s: expected %d events, checked %d", c.name, c.count, checked)
		}
	}
}
