package main

import (
	"context"
	"fmt"
	"math/big"
	"strings"
	"time"

	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/types"
	"github.com/jackc/pgx/v5"
)

// Events of the "automation" contracts (limit orders; DCA and farms are added by later features).
const automationEventsJSON = `[
 {"type":"event","name":"OrderCreated","inputs":[
   {"name":"id","type":"uint256","indexed":true},
   {"name":"maker","type":"address","indexed":true},
   {"name":"tokenIn","type":"address","indexed":false},
   {"name":"tokenOut","type":"address","indexed":false},
   {"name":"amountIn","type":"uint256","indexed":false},
   {"name":"minAmountOut","type":"uint256","indexed":false},
   {"name":"expiry","type":"uint64","indexed":false},
   {"name":"nativeIn","type":"bool","indexed":false},
   {"name":"nativeOut","type":"bool","indexed":false}]},
 {"type":"event","name":"OrderFilled","inputs":[
   {"name":"id","type":"uint256","indexed":true},
   {"name":"keeper","type":"address","indexed":true},
   {"name":"amountOut","type":"uint256","indexed":false}]},
 {"type":"event","name":"OrderCancelled","inputs":[{"name":"id","type":"uint256","indexed":true}]},
 {"type":"event","name":"OrderExpired","inputs":[{"name":"id","type":"uint256","indexed":true}]},
 {"type":"event","name":"PlanCreated","inputs":[
   {"name":"id","type":"uint256","indexed":true},
   {"name":"maker","type":"address","indexed":true},
   {"name":"tokenIn","type":"address","indexed":false},
   {"name":"tokenOut","type":"address","indexed":false},
   {"name":"amountPerCycle","type":"uint256","indexed":false},
   {"name":"cycles","type":"uint32","indexed":false},
   {"name":"interval","type":"uint32","indexed":false},
   {"name":"minOutPerCycle","type":"uint256","indexed":false},
   {"name":"nativeIn","type":"bool","indexed":false},
   {"name":"nativeOut","type":"bool","indexed":false}]},
 {"type":"event","name":"PlanExecuted","inputs":[
   {"name":"id","type":"uint256","indexed":true},
   {"name":"keeper","type":"address","indexed":true},
   {"name":"amountIn","type":"uint256","indexed":false},
   {"name":"amountOut","type":"uint256","indexed":false},
   {"name":"cyclesLeft","type":"uint32","indexed":false},
   {"name":"nextExec","type":"uint64","indexed":false}]},
 {"type":"event","name":"PlanCompleted","inputs":[{"name":"id","type":"uint256","indexed":true}]},
 {"type":"event","name":"PlanCancelled","inputs":[
   {"name":"id","type":"uint256","indexed":true},
   {"name":"refund","type":"uint256","indexed":false}]}
]`

var (
	automationABI      abi.ABI
	topicOrderCreated  common.Hash
	topicOrderFilled   common.Hash
	topicOrderCanceled common.Hash
	topicOrderExpired  common.Hash
	topicPlanCreated   common.Hash
	topicPlanExecuted  common.Hash
	topicPlanCompleted common.Hash
	topicPlanCancelled common.Hash
)

func init() {
	var err error
	if automationABI, err = abi.JSON(strings.NewReader(automationEventsJSON)); err != nil {
		panic(err)
	}
	topicOrderCreated = automationABI.Events["OrderCreated"].ID
	topicOrderFilled = automationABI.Events["OrderFilled"].ID
	topicOrderCanceled = automationABI.Events["OrderCancelled"].ID
	topicOrderExpired = automationABI.Events["OrderExpired"].ID
	topicPlanCreated = automationABI.Events["PlanCreated"].ID
	topicPlanExecuted = automationABI.Events["PlanExecuted"].ID
	topicPlanCompleted = automationABI.Events["PlanCompleted"].ID
	topicPlanCancelled = automationABI.Events["PlanCancelled"].ID
}

// automationTopics are all events of the automation contracts (limit orders + DCA).
func automationTopics() []common.Hash {
	return []common.Hash{topicOrderCreated, topicOrderFilled, topicOrderCanceled, topicOrderExpired,
		topicPlanCreated, topicPlanExecuted, topicPlanCompleted, topicPlanCancelled}
}

// handleAutomationLog applies one LimitOrderBook / DcaVault event.
func (ix *Indexer) handleAutomationLog(ctx context.Context, tx pgx.Tx, l types.Log, bt time.Time) error {
	id := new(big.Int).SetBytes(l.Topics[1].Bytes()).String()
	switch l.Topics[0] {
	case topicOrderCreated:
		v, err := automationABI.Events["OrderCreated"].Inputs.NonIndexed().Unpack(l.Data)
		if err != nil {
			return err
		}
		tokenIn, tokenOut := lc(v[0].(common.Address).Hex()), lc(v[1].(common.Address).Hex())
		for _, t := range []string{tokenIn, tokenOut} {
			if err := ix.ensureToken(ctx, tx, t); err != nil {
				return err
			}
		}
		_, err = tx.Exec(ctx, `
			INSERT INTO orders(id,maker,token_in,token_out,amount_in,min_amount_out,expiry,native_in,native_out,status,create_tx,created_block,created_at)
			VALUES($1::bigint,$2,$3,$4,$5::numeric,$6::numeric,to_timestamp($7),$8,$9,'open',$10,$11,$12)
			ON CONFLICT (id) DO NOTHING`,
			id, addrFromTopic(l.Topics[2]), tokenIn, tokenOut, v[2].(*big.Int).String(), v[3].(*big.Int).String(),
			int64(v[4].(uint64)), v[5].(bool), v[6].(bool), l.TxHash.Hex(), int64(l.BlockNumber), bt)
		return err
	case topicOrderFilled:
		v, err := automationABI.Events["OrderFilled"].Inputs.NonIndexed().Unpack(l.Data)
		if err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `UPDATE orders SET status='filled', amount_out=$2::numeric, filled_by=$3, close_tx=$4, closed_at=$5 WHERE id=$1::bigint`,
			id, v[0].(*big.Int).String(), addrFromTopic(l.Topics[2]), l.TxHash.Hex(), bt)
		return err
	case topicOrderCanceled:
		_, err := tx.Exec(ctx, `UPDATE orders SET status='cancelled', close_tx=$2, closed_at=$3 WHERE id=$1::bigint`, id, l.TxHash.Hex(), bt)
		return err
	case topicOrderExpired:
		_, err := tx.Exec(ctx, `UPDATE orders SET status='expired', close_tx=$2, closed_at=$3 WHERE id=$1::bigint`, id, l.TxHash.Hex(), bt)
		return err
	}
	return ix.handlePlanLog(ctx, tx, l, bt, id)
}

func (ix *Indexer) handlePlanLog(ctx context.Context, tx pgx.Tx, l types.Log, bt time.Time, id string) error {
	switch l.Topics[0] {
	case topicPlanCreated:
		v, err := automationABI.Events["PlanCreated"].Inputs.NonIndexed().Unpack(l.Data)
		if err != nil {
			return err
		}
		tokenIn, tokenOut := lc(v[0].(common.Address).Hex()), lc(v[1].(common.Address).Hex())
		for _, t := range []string{tokenIn, tokenOut} {
			if err := ix.ensureToken(ctx, tx, t); err != nil {
				return err
			}
		}
		cycles, interval := int64(v[3].(uint32)), int64(v[4].(uint32))
		_, err = tx.Exec(ctx, `
			INSERT INTO dca_plans(id,maker,token_in,token_out,amount_per_cycle,cycles_total,cycles_left,interval_secs,min_out,next_exec,status,native_in,native_out,create_tx,created_block,created_at)
			VALUES($1::bigint,$2,$3,$4,$5::numeric,$6,$6,$7,$8::numeric,$9,'active',$10,$11,$12,$13,$9)
			ON CONFLICT (id) DO NOTHING`,
			id, addrFromTopic(l.Topics[2]), tokenIn, tokenOut, v[2].(*big.Int).String(), cycles, interval,
			v[5].(*big.Int).String(), bt, v[6].(bool), v[7].(bool), l.TxHash.Hex(), int64(l.BlockNumber))
		return err
	case topicPlanExecuted:
		v, err := automationABI.Events["PlanExecuted"].Inputs.NonIndexed().Unpack(l.Data)
		if err != nil {
			return err
		}
		in, out := v[0].(*big.Int).String(), v[1].(*big.Int).String()
		if _, err := tx.Exec(ctx, `
			INSERT INTO dca_executions(plan,tx_hash,keeper,amount_in,amount_out,executed_at) VALUES($1::bigint,$2,$3,$4::numeric,$5::numeric,$6)
			ON CONFLICT (plan,tx_hash) DO NOTHING`, id, l.TxHash.Hex(), addrFromTopic(l.Topics[2]), in, out, bt); err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `
			UPDATE dca_plans SET cycles_left=$2, next_exec=to_timestamp($3), total_in=total_in+$4::numeric, total_out=total_out+$5::numeric WHERE id=$1::bigint`,
			id, int64(v[2].(uint32)), int64(v[3].(uint64)), in, out)
		return err
	case topicPlanCompleted:
		_, err := tx.Exec(ctx, `UPDATE dca_plans SET status='completed', closed_at=$2 WHERE id=$1::bigint`, id, bt)
		return err
	case topicPlanCancelled:
		v, err := automationABI.Events["PlanCancelled"].Inputs.NonIndexed().Unpack(l.Data)
		if err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `UPDATE dca_plans SET status='cancelled', refund=$2::numeric, closed_at=$3 WHERE id=$1::bigint`, id, v[0].(*big.Int).String(), bt)
		return err
	}
	return fmt.Errorf("unknown automation topic %s", l.Topics[0].Hex())
}
