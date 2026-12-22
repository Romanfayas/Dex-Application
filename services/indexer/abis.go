package main

import (
	"strings"

	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/common"
)

const eventsJSON = `[
 {"type":"event","name":"PairCreated","inputs":[
   {"name":"token0","type":"address","indexed":true},
   {"name":"token1","type":"address","indexed":true},
   {"name":"pair","type":"address","indexed":false},
   {"name":"pairCount","type":"uint256","indexed":false}]},
 {"type":"event","name":"Sync","inputs":[
   {"name":"reserve0","type":"uint112","indexed":false},
   {"name":"reserve1","type":"uint112","indexed":false}]},
 {"type":"event","name":"Swap","inputs":[
   {"name":"sender","type":"address","indexed":true},
   {"name":"amount0In","type":"uint256","indexed":false},
   {"name":"amount1In","type":"uint256","indexed":false},
   {"name":"amount0Out","type":"uint256","indexed":false},
   {"name":"amount1Out","type":"uint256","indexed":false},
   {"name":"to","type":"address","indexed":true}]},
 {"type":"event","name":"Mint","inputs":[
   {"name":"sender","type":"address","indexed":true},
   {"name":"amount0","type":"uint256","indexed":false},
   {"name":"amount1","type":"uint256","indexed":false}]},
 {"type":"event","name":"Burn","inputs":[
   {"name":"sender","type":"address","indexed":true},
   {"name":"amount0","type":"uint256","indexed":false},
   {"name":"amount1","type":"uint256","indexed":false},
   {"name":"to","type":"address","indexed":true}]},
 {"type":"event","name":"Transfer","inputs":[
   {"name":"from","type":"address","indexed":true},
   {"name":"to","type":"address","indexed":true},
   {"name":"value","type":"uint256","indexed":false}]}
]`

const erc20JSON = `[
 {"type":"function","name":"symbol","stateMutability":"view","inputs":[],"outputs":[{"type":"string"}]},
 {"type":"function","name":"name","stateMutability":"view","inputs":[],"outputs":[{"type":"string"}]},
 {"type":"function","name":"decimals","stateMutability":"view","inputs":[],"outputs":[{"type":"uint8"}]}
]`

var (
	eventsABI abi.ABI
	erc20ABI  abi.ABI

	topicPairCreated common.Hash
	topicSync        common.Hash
	topicSwap        common.Hash
	topicMint        common.Hash
	topicBurn        common.Hash
	topicTransfer    common.Hash
)

func init() {
	var err error
	if eventsABI, err = abi.JSON(strings.NewReader(eventsJSON)); err != nil {
		panic(err)
	}
	if erc20ABI, err = abi.JSON(strings.NewReader(erc20JSON)); err != nil {
		panic(err)
	}
	topicPairCreated = eventsABI.Events["PairCreated"].ID
	topicSync = eventsABI.Events["Sync"].ID
	topicSwap = eventsABI.Events["Swap"].ID
	topicMint = eventsABI.Events["Mint"].ID
	topicBurn = eventsABI.Events["Burn"].ID
	topicTransfer = eventsABI.Events["Transfer"].ID
}
