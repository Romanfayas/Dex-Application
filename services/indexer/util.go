package main

import (
	"math"
	"math/big"
	"strings"
)

func lc(s string) string { return strings.ToLower(s) }

// toFloat converts a raw token amount into a human readable float (decimal adjusted).
func toFloat(v *big.Int, decimals int) float64 {
	if v == nil || v.Sign() == 0 {
		return 0
	}
	f := new(big.Float).SetInt(v)
	d := new(big.Float).SetInt(new(big.Int).Exp(big.NewInt(10), big.NewInt(int64(decimals)), nil))
	out, _ := new(big.Float).Quo(f, d).Float64()
	return out
}

func maxF(a, b float64) float64 { return math.Max(a, b) }
func minF(a, b float64) float64 { return math.Min(a, b) }
