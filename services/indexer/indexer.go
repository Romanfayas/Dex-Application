package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"math/big"
	"sort"
	"strings"
	"time"

	"github.com/ethereum/go-ethereum"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/ethclient"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const stateKey = "main"

type tokenInfo struct {
	Symbol   string
	Decimals int
}

type poolInfo struct {
	Token0 string
	Token1 string
}

type Indexer struct {
	cfg    *Config
	client *ethclient.Client
	db     *pgxpool.Pool
	log    *slog.Logger

	factory   common.Address
	orderBook common.Address       // zero when the deployment has no LimitOrderBook
	dcaVault  common.Address       // zero when the deployment has no DcaVault
	tokens    map[string]tokenInfo // lowercase address -> info
	pools     map[string]poolInfo  // lowercase pair address -> tokens

	tsCache   map[uint64]uint64
	fromCache map[common.Hash]string
}

func NewIndexer(cfg *Config, c *ethclient.Client, db *pgxpool.Pool, log *slog.Logger) *Indexer {
	var book, dca common.Address
	if cfg.Deployment.Contracts.LimitOrderBook != "" {
		book = common.HexToAddress(cfg.Deployment.Contracts.LimitOrderBook)
	}
	if cfg.Deployment.Contracts.DcaVault != "" {
		dca = common.HexToAddress(cfg.Deployment.Contracts.DcaVault)
	}
	return &Indexer{
		cfg: cfg, client: c, db: db, log: log,
		factory:   common.HexToAddress(cfg.Deployment.Contracts.Factory),
		orderBook: book,
		dcaVault:  dca,
		tokens:    map[string]tokenInfo{},
		pools:     map[string]poolInfo{},
		tsCache:   map[uint64]uint64{},
		fromCache: map[common.Hash]string{},
	}
}

// Init upserts the known tokens and loads caches from the DB.
func (ix *Indexer) Init(ctx context.Context) error {
	for _, t := range ix.cfg.Deployment.Tokens {
		stable := ix.cfg.StableSymbols[t.Symbol]
		price := 0.0
		if stable {
			price = 1
		}
		_, err := ix.db.Exec(ctx, `
			INSERT INTO tokens(address,symbol,name,decimals,color,is_test,is_stable,price_usd)
			VALUES($1,$2,$3,$4,$5,$6,$7,$8)
			ON CONFLICT (address) DO UPDATE SET symbol=EXCLUDED.symbol, name=EXCLUDED.name,
			  decimals=EXCLUDED.decimals, color=EXCLUDED.color, is_test=EXCLUDED.is_test, is_stable=EXCLUDED.is_stable,
			  price_usd = CASE WHEN EXCLUDED.is_stable THEN 1 ELSE tokens.price_usd END`,
			lc(t.Address), t.Symbol, t.Name, t.Decimals, t.Color, t.IsTest, stable, price)
		if err != nil {
			return fmt.Errorf("upsert token %s: %w", t.Symbol, err)
		}
	}
	return ix.reloadCaches(ctx)
}

func (ix *Indexer) reloadCaches(ctx context.Context) error {
	ix.tokens = map[string]tokenInfo{}
	ix.pools = map[string]poolInfo{}
	rows, err := ix.db.Query(ctx, `SELECT address, symbol, decimals FROM tokens`)
	if err != nil {
		return err
	}
	for rows.Next() {
		var a, s string
		var d int
		if err := rows.Scan(&a, &s, &d); err != nil {
			rows.Close()
			return err
		}
		ix.tokens[a] = tokenInfo{s, d}
	}
	rows.Close()
	prows, err := ix.db.Query(ctx, `SELECT address, token0, token1 FROM pools`)
	if err != nil {
		return err
	}
	defer prows.Close()
	for prows.Next() {
		var a, t0, t1 string
		if err := prows.Scan(&a, &t0, &t1); err != nil {
			return err
		}
		ix.pools[a] = poolInfo{t0, t1}
	}
	return prows.Err()
}

// Run is the main loop: poll head, process confirmed block ranges in DB transactions.
func (ix *Indexer) Run(ctx context.Context) {
	backoff := time.Duration(0)
	for ctx.Err() == nil {
		progressed, err := ix.step(ctx)
		if err != nil {
			if ctx.Err() != nil {
				return
			}
			ix.log.Error("step failed", "err", err)
			_ = ix.reloadCaches(ctx) // caches may hold rolled-back pools
			backoff = min(backoff*2+time.Second, 15*time.Second)
			sleep(ctx, backoff)
			continue
		}
		backoff = 0
		if !progressed {
			sleep(ctx, time.Duration(ix.cfg.PollMS)*time.Millisecond)
		}
	}
}

func sleep(ctx context.Context, d time.Duration) {
	select {
	case <-ctx.Done():
	case <-time.After(d):
	}
}

type state struct {
	LastBlock int64 // -1 when nothing indexed yet
	Hash      string
}

func (ix *Indexer) loadState(ctx context.Context) (state, error) {
	st := state{LastBlock: int64(ix.cfg.Deployment.DeployBlock) - 1}
	var last int64
	var hash string
	err := ix.db.QueryRow(ctx, `SELECT last_block, last_block_hash FROM indexer_state WHERE key=$1`, stateKey).Scan(&last, &hash)
	if errors.Is(err, pgx.ErrNoRows) {
		return st, nil
	}
	if err != nil {
		return st, err
	}
	return state{LastBlock: last, Hash: hash}, nil
}

// maxLogAddresses is the most contract addresses one log query may name on public RPC nodes.
const maxLogAddresses = 10

// step processes at most one batch. Returns true if it made progress.
func (ix *Indexer) step(ctx context.Context) (bool, error) {
	head, err := ix.client.BlockNumber(ctx)
	if err != nil {
		return false, fmt.Errorf("head: %w", err)
	}
	st, err := ix.loadState(ctx)
	if err != nil {
		return false, err
	}

	// Reorg / chain-reset detection: the block we last indexed must still have the same hash.
	if st.Hash != "" {
		if uint64(st.LastBlock) > head {
			ix.log.Warn("chain head behind cursor (chain reset?) - full resync", "head", head, "cursor", st.LastBlock)
			return true, ix.resync(ctx)
		}
		h, err := ix.client.HeaderByNumber(ctx, big.NewInt(st.LastBlock))
		if err != nil {
			return false, fmt.Errorf("verify cursor: %w", err)
		}
		if h.Hash().Hex() != st.Hash {
			ix.log.Warn("block hash mismatch (reorg/reset) - full resync", "block", st.LastBlock)
			return true, ix.resync(ctx)
		}
	}

	if head < ix.cfg.Confirmations {
		return false, ix.touchHead(ctx, head)
	}
	target := head - ix.cfg.Confirmations
	from := uint64(st.LastBlock + 1)
	if target < from {
		return false, ix.touchHead(ctx, head)
	}
	to := target
	if to-from+1 > ix.cfg.BatchBlocks {
		to = from + ix.cfg.BatchBlocks - 1
	}
	if err := ix.processRange(ctx, from, to, head); err != nil {
		return false, fmt.Errorf("range %d-%d: %w", from, to, err)
	}
	return true, nil
}

func (ix *Indexer) touchHead(ctx context.Context, head uint64) error {
	_, err := ix.db.Exec(ctx, `
		INSERT INTO indexer_state(key,last_block,last_block_hash,head_block,updated_at)
		VALUES($1,$2,'',$3,now())
		ON CONFLICT (key) DO UPDATE SET head_block=$3, updated_at=now()`,
		stateKey, int64(ix.cfg.Deployment.DeployBlock)-1, int64(head))
	return err
}

func (ix *Indexer) resync(ctx context.Context) error {
	_, err := ix.db.Exec(ctx, `
		TRUNCATE swaps, liquidity_events, candles, token_prices, pool_day_data, lp_positions, pools, orders, dca_executions, dca_plans, indexer_state RESTART IDENTITY CASCADE;
		UPDATE tokens SET price_usd = CASE WHEN is_stable THEN 1 ELSE 0 END;`)
	if err != nil {
		return err
	}
	ix.tsCache = map[uint64]uint64{}
	ix.fromCache = map[common.Hash]string{}
	return ix.reloadCaches(ctx)
}

func (ix *Indexer) blockTime(ctx context.Context, n uint64) (time.Time, error) {
	if ts, ok := ix.tsCache[n]; ok {
		return time.Unix(int64(ts), 0).UTC(), nil
	}
	h, err := ix.client.HeaderByNumber(ctx, new(big.Int).SetUint64(n))
	if err != nil {
		return time.Time{}, err
	}
	if len(ix.tsCache) > 5000 {
		ix.tsCache = map[uint64]uint64{}
	}
	ix.tsCache[n] = h.Time
	return time.Unix(int64(h.Time), 0).UTC(), nil
}

// txFrom returns tx.from (the real user for router-mediated swaps).
func (ix *Indexer) txFrom(ctx context.Context, hash common.Hash) (string, error) {
	if f, ok := ix.fromCache[hash]; ok {
		return f, nil
	}
	var res struct {
		From string `json:"from"`
	}
	if err := ix.client.Client().CallContext(ctx, &res, "eth_getTransactionByHash", hash); err != nil {
		return "", err
	}
	if res.From == "" {
		return "", fmt.Errorf("tx %s not found", hash)
	}
	if len(ix.fromCache) > 5000 {
		ix.fromCache = map[common.Hash]string{}
	}
	f := lc(res.From)
	ix.fromCache[hash] = f
	return f, nil
}

func (ix *Indexer) processRange(ctx context.Context, from, to, head uint64) error {
	fromB, toB := new(big.Int).SetUint64(from), new(big.Int).SetUint64(to)

	// 1) PairCreated from the factory
	fLogs, err := ix.client.FilterLogs(ctx, ethereum.FilterQuery{
		FromBlock: fromB, ToBlock: toB,
		Addresses: []common.Address{ix.factory},
		Topics:    [][]common.Hash{{topicPairCreated}},
	})
	if err != nil {
		return fmt.Errorf("factory logs: %w", err)
	}

	tx, err := ix.db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck

	sortLogs(fLogs)
	for _, l := range fLogs {
		if err := ix.handlePairCreated(ctx, tx, l); err != nil {
			return fmt.Errorf("PairCreated: %w", err)
		}
	}

	// 2) Pair events for all known pairs
	var addrs []common.Address
	for a := range ix.pools {
		addrs = append(addrs, common.HexToAddress(a))
	}
	var swaps, liq int
	if len(addrs) > 0 {
		// Public RPC nodes cap how many addresses one eth_getLogs may name (publicnode: 10), so ask in chunks.
		var pLogs []types.Log
		for i := 0; i < len(addrs); i += maxLogAddresses {
			j := i + maxLogAddresses
			if j > len(addrs) {
				j = len(addrs)
			}
			part, err := ix.client.FilterLogs(ctx, ethereum.FilterQuery{
				FromBlock: fromB, ToBlock: toB,
				Addresses: addrs[i:j],
				Topics:    [][]common.Hash{{topicSync, topicSwap, topicMint, topicBurn, topicTransfer}},
			})
			if err != nil {
				return fmt.Errorf("pair logs: %w", err)
			}
			pLogs = append(pLogs, part...)
		}
		sortLogs(pLogs)
		for _, l := range pLogs {
			if l.Removed {
				continue
			}
			bt, err := ix.blockTime(ctx, l.BlockNumber)
			if err != nil {
				return err
			}
			switch l.Topics[0] {
			case topicSync:
				err = ix.handleSync(ctx, tx, l, bt)
			case topicSwap:
				err = ix.handleSwap(ctx, tx, l, bt)
				swaps++
			case topicMint:
				err = ix.handleLiquidity(ctx, tx, l, bt, "mint")
				liq++
			case topicBurn:
				err = ix.handleLiquidity(ctx, tx, l, bt, "burn")
				liq++
			case topicTransfer:
				err = ix.handleTransfer(ctx, tx, l)
			}
			if err != nil {
				return fmt.Errorf("log %s#%d: %w", l.TxHash.Hex(), l.Index, err)
			}
		}
	}

	// 3) Automation events (limit orders + DCA plans)
	var orders int
	var autoAddrs []common.Address
	for _, a := range []common.Address{ix.orderBook, ix.dcaVault} {
		if a != (common.Address{}) {
			autoAddrs = append(autoAddrs, a)
		}
	}
	if len(autoAddrs) > 0 {
		oLogs, err := ix.client.FilterLogs(ctx, ethereum.FilterQuery{
			FromBlock: fromB, ToBlock: toB, Addresses: autoAddrs, Topics: [][]common.Hash{automationTopics()},
		})
		if err != nil {
			return fmt.Errorf("automation logs: %w", err)
		}
		sortLogs(oLogs)
		for _, l := range oLogs {
			if l.Removed {
				continue
			}
			bt, err := ix.blockTime(ctx, l.BlockNumber)
			if err != nil {
				return err
			}
			if err := ix.handleAutomationLog(ctx, tx, l, bt); err != nil {
				return fmt.Errorf("automation log %s#%d: %w", l.TxHash.Hex(), l.Index, err)
			}
			orders++
		}
	}

	hdr, err := ix.client.HeaderByNumber(ctx, toB)
	if err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO indexer_state(key,last_block,last_block_hash,head_block,updated_at)
		VALUES($1,$2,$3,$4,now())
		ON CONFLICT (key) DO UPDATE SET last_block=$2,last_block_hash=$3,head_block=$4,updated_at=now()`,
		stateKey, int64(to), hdr.Hash().Hex(), int64(head)); err != nil {
		return err
	}
	if swaps+liq+orders > 0 {
		if _, err := tx.Exec(ctx, `SELECT pg_notify('dex_events', $1)`,
			fmt.Sprintf(`{"chain":%q,"swaps":%d,"liquidity":%d,"orders":%d,"block":%d}`, ix.cfg.Chain, swaps, liq, orders, to)); err != nil {
			return err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	if len(fLogs) > 0 || swaps+liq+orders > 0 {
		ix.log.Info("indexed", "from", from, "to", to, "head", head, "pairs", len(fLogs), "swaps", swaps, "liquidity", liq, "orders", orders)
	}
	return nil
}

func sortLogs(ls []types.Log) {
	sort.Slice(ls, func(i, j int) bool {
		if ls[i].BlockNumber != ls[j].BlockNumber {
			return ls[i].BlockNumber < ls[j].BlockNumber
		}
		return ls[i].Index < ls[j].Index
	})
}

// ensureToken makes sure a token exists in the tokens table (reads ERC-20 metadata on-chain if unknown).
func (ix *Indexer) ensureToken(ctx context.Context, tx pgx.Tx, addr string) error {
	if _, ok := ix.tokens[addr]; ok {
		return nil
	}
	a := common.HexToAddress(addr)
	call := func(method string, out interface{}) error {
		data, err := erc20ABI.Pack(method)
		if err != nil {
			return err
		}
		res, err := ix.client.CallContract(ctx, ethereum.CallMsg{To: &a, Data: data}, nil)
		if err != nil {
			return err
		}
		return erc20ABI.UnpackIntoInterface(out, method, res)
	}
	var symbol, name string
	var decimals uint8
	if err := call("symbol", &symbol); err != nil {
		symbol = "UNKNOWN"
	}
	if err := call("name", &name); err != nil {
		name = symbol
	}
	if err := call("decimals", &decimals); err != nil {
		decimals = 18
	}
	_, err := tx.Exec(ctx, `INSERT INTO tokens(address,symbol,name,decimals,is_test) VALUES($1,$2,$3,$4,FALSE) ON CONFLICT DO NOTHING`,
		addr, symbol, name, int(decimals))
	if err != nil {
		return err
	}
	ix.tokens[addr] = tokenInfo{symbol, int(decimals)}
	return nil
}

func addrFromTopic(t common.Hash) string { return lc(common.BytesToAddress(t.Bytes()).Hex()) }

func (ix *Indexer) handlePairCreated(ctx context.Context, tx pgx.Tx, l types.Log) error {
	t0, t1 := addrFromTopic(l.Topics[1]), addrFromTopic(l.Topics[2])
	vals, err := eventsABI.Events["PairCreated"].Inputs.NonIndexed().Unpack(l.Data)
	if err != nil {
		return err
	}
	pair := lc(vals[0].(common.Address).Hex())
	for _, t := range []string{t0, t1} {
		if err := ix.ensureToken(ctx, tx, t); err != nil {
			return err
		}
	}
	bt, err := ix.blockTime(ctx, l.BlockNumber)
	if err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO pools(address,token0,token1,created_block,created_at) VALUES($1,$2,$3,$4,$5)
		ON CONFLICT DO NOTHING`, pair, t0, t1, int64(l.BlockNumber), bt); err != nil {
		return err
	}
	ix.pools[pair] = poolInfo{t0, t1}
	return nil
}

var intervals = []struct {
	Name string
	Secs int64
}{{"15m", 900}, {"1h", 3600}, {"1d", 86400}}

func (ix *Indexer) handleSync(ctx context.Context, tx pgx.Tx, l types.Log, bt time.Time) error {
	pool := lc(l.Address.Hex())
	pi, ok := ix.pools[pool]
	if !ok {
		return nil
	}
	vals, err := eventsABI.Events["Sync"].Inputs.NonIndexed().Unpack(l.Data)
	if err != nil {
		return err
	}
	r0, r1 := vals[0].(*big.Int), vals[1].(*big.Int)
	t0, t1 := ix.tokens[pi.Token0], ix.tokens[pi.Token1]
	h0, h1 := toFloat(r0, t0.Decimals), toFloat(r1, t1.Decimals)

	var oldPrice float64
	if err := tx.QueryRow(ctx, `SELECT price0 FROM pools WHERE address=$1`, pool).Scan(&oldPrice); err != nil {
		return err
	}
	newPrice := 0.0
	if h0 > 0 {
		newPrice = h1 / h0
	}

	// reserves first: token prices are derived from every pool's stored reserves
	if _, err := tx.Exec(ctx, `UPDATE pools SET reserve0=$2::numeric, reserve1=$3::numeric, price0=$4 WHERE address=$1`,
		pool, r0.String(), r1.String(), newPrice); err != nil {
		return err
	}
	p0, p1, err := ix.updateTokenPrices(ctx, tx, pi, bt)
	if err != nil {
		return err
	}
	tvl := h0*p0 + h1*p1
	switch {
	case p0 > 0 && p1 == 0:
		tvl = 2 * h0 * p0
	case p1 > 0 && p0 == 0:
		tvl = 2 * h1 * p1
	}
	if _, err := tx.Exec(ctx, `UPDATE pools SET tvl_usd=$2 WHERE address=$1`, pool, tvl); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO pool_day_data(pool,day,tvl_usd) VALUES($1,$2::date,$3)
		ON CONFLICT (pool,day) DO UPDATE SET tvl_usd=$3`, pool, bt.Format("2006-01-02"), tvl); err != nil {
		return err
	}

	if newPrice > 0 {
		open := oldPrice
		if open == 0 {
			open = newPrice
		}
		for _, iv := range intervals {
			bucket := bt.Unix() / iv.Secs * iv.Secs
			if _, err := tx.Exec(ctx, `
				INSERT INTO candles(pool,interval,bucket_start,open,high,low,close,volume_usd)
				VALUES($1,$2,to_timestamp($3),$4,$5,$6,$7,0)
				ON CONFLICT (pool,interval,bucket_start) DO UPDATE SET
				  high=GREATEST(candles.high,EXCLUDED.high), low=LEAST(candles.low,EXCLUDED.low), close=EXCLUDED.close`,
				pool, iv.Name, bucket, open, maxF(open, newPrice), minF(open, newPrice), newPrice); err != nil {
				return err
			}
		}
	}
	return nil
}

// priceCand is one pool's opinion of a token's USD price.
type priceCand struct {
	Price         float64 // USD price implied by this pool
	DepthUSD      float64 // USD value of the counter-asset side (how expensive it is to move this price)
	CounterStable bool
}

// pickPrice chooses a token's USD price from all pools it trades in. Stablecoin-paired pools win over
// other pools; within a tier the deepest pool wins. A thin or mispriced pool therefore can never override
// a deep one (otherwise anyone could distort a displayed price by creating a tiny pool).
func pickPrice(cands []priceCand) (float64, bool) {
	best, found, bestStable := priceCand{}, false, false
	for _, c := range cands {
		if c.Price <= 0 || c.DepthUSD < 1 {
			continue
		}
		switch {
		case !found,
			c.CounterStable && !bestStable,
			c.CounterStable == bestStable && c.DepthUSD > best.DepthUSD:
			best, found, bestStable = c, true, c.CounterStable
		}
	}
	return best.Price, found
}

// updateTokenPrices re-derives the USD price of both tokens of a pool (stablecoins are anchors at $1)
// and returns the resulting prices. Reserves of this pool must already be stored.
func (ix *Indexer) updateTokenPrices(ctx context.Context, tx pgx.Tx, pi poolInfo, bt time.Time) (float64, float64, error) {
	p0, err := ix.repriceToken(ctx, tx, pi.Token0, bt)
	if err != nil {
		return 0, 0, err
	}
	p1, err := ix.repriceToken(ctx, tx, pi.Token1, bt)
	if err != nil {
		return 0, 0, err
	}
	return p0, p1, nil
}

func (ix *Indexer) repriceToken(ctx context.Context, tx pgx.Tx, token string, bt time.Time) (float64, error) {
	var stable bool
	var cur float64
	if err := tx.QueryRow(ctx, `SELECT is_stable, price_usd FROM tokens WHERE address=$1`, token).Scan(&stable, &cur); err != nil {
		return 0, err
	}
	if stable {
		return 1, nil
	}
	rows, err := tx.Query(ctx, `
		SELECT p.token0, p.token1, p.reserve0::text, p.reserve1::text FROM pools p WHERE p.token0=$1 OR p.token1=$1`, token)
	if err != nil {
		return 0, err
	}
	type row struct{ t0, t1, r0, r1 string }
	var ps []row
	for rows.Next() {
		var r row
		if err := rows.Scan(&r.t0, &r.t1, &r.r0, &r.r1); err != nil {
			rows.Close()
			return 0, err
		}
		ps = append(ps, r)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return 0, err
	}
	var cands []priceCand
	for _, r := range ps {
		ownR, cntR, cnt := r.r0, r.r1, r.t1
		if r.t1 == token {
			ownR, cntR, cnt = r.r1, r.r0, r.t0
		}
		own, cntT := ix.tokens[token], ix.tokens[cnt]
		own0, _ := new(big.Int).SetString(ownR, 10)
		cnt0, _ := new(big.Int).SetString(cntR, 10)
		ho, hc := toFloat(own0, own.Decimals), toFloat(cnt0, cntT.Decimals)
		if ho <= 0 || hc <= 0 {
			continue
		}
		var cStable bool
		var cPrice float64
		if err := tx.QueryRow(ctx, `SELECT is_stable, price_usd FROM tokens WHERE address=$1`, cnt).Scan(&cStable, &cPrice); err != nil {
			return 0, err
		}
		if cStable {
			cPrice = 1
		}
		cands = append(cands, priceCand{Price: cPrice * hc / ho, DepthUSD: hc * cPrice, CounterStable: cStable})
	}
	price, ok := pickPrice(cands)
	if !ok || price == cur {
		return cur, nil
	}
	return price, setTokenPrice(ctx, tx, token, price, bt)
}

// setTokenPrice updates the current price and records the hourly close in token_prices.
func setTokenPrice(ctx context.Context, tx pgx.Tx, token string, price float64, bt time.Time) error {
	if _, err := tx.Exec(ctx, `UPDATE tokens SET price_usd=$2, updated_at=now() WHERE address=$1`, token, price); err != nil {
		return err
	}
	bucket := bt.Unix() / 3600 * 3600
	_, err := tx.Exec(ctx, `
		INSERT INTO token_prices(token,bucket_start,price_usd) VALUES($1,to_timestamp($2),$3)
		ON CONFLICT (token,bucket_start) DO UPDATE SET price_usd=EXCLUDED.price_usd`, token, bucket, price)
	return err
}

func (ix *Indexer) usdValue(ctx context.Context, tx pgx.Tx, pi poolInfo, a0, a1 *big.Int) (float64, error) {
	var p0, p1 float64
	if err := tx.QueryRow(ctx, `SELECT price_usd FROM tokens WHERE address=$1`, pi.Token0).Scan(&p0); err != nil {
		return 0, err
	}
	if err := tx.QueryRow(ctx, `SELECT price_usd FROM tokens WHERE address=$1`, pi.Token1).Scan(&p1); err != nil {
		return 0, err
	}
	v0 := toFloat(a0, ix.tokens[pi.Token0].Decimals) * p0
	v1 := toFloat(a1, ix.tokens[pi.Token1].Decimals) * p1
	if v0 > 0 && v1 > 0 {
		return (v0 + v1) / 2, nil
	}
	return maxF(v0, v1), nil
}

func (ix *Indexer) handleSwap(ctx context.Context, tx pgx.Tx, l types.Log, bt time.Time) error {
	pool := lc(l.Address.Hex())
	pi := ix.pools[pool]
	vals, err := eventsABI.Events["Swap"].Inputs.NonIndexed().Unpack(l.Data)
	if err != nil {
		return err
	}
	a0In, a1In, a0Out, a1Out := vals[0].(*big.Int), vals[1].(*big.Int), vals[2].(*big.Int), vals[3].(*big.Int)
	recipient := addrFromTopic(l.Topics[2])
	account, err := ix.txFrom(ctx, l.TxHash)
	if err != nil {
		return err
	}
	// USD value of the trade = value of what went in (falls back to out side)
	usd, err := ix.usdValue(ctx, tx, pi, a0In, a1In)
	if err != nil {
		return err
	}
	if usd == 0 {
		if usd, err = ix.usdValue(ctx, tx, pi, a0Out, a1Out); err != nil {
			return err
		}
	}

	tag, err := tx.Exec(ctx, `
		INSERT INTO swaps(tx_hash,log_index,pool,account,recipient,amount0_in,amount1_in,amount0_out,amount1_out,amount_usd,block_number,block_time)
		VALUES($1,$2,$3,$4,$5,$6::numeric,$7::numeric,$8::numeric,$9::numeric,$10,$11,$12)
		ON CONFLICT (tx_hash,log_index) DO NOTHING`,
		l.TxHash.Hex(), int(l.Index), pool, account, recipient,
		a0In.String(), a1In.String(), a0Out.String(), a1Out.String(), usd, int64(l.BlockNumber), bt)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return nil // already indexed (idempotent replay)
	}
	if _, err := tx.Exec(ctx, `UPDATE pools SET volume_usd=volume_usd+$2, tx_count=tx_count+1 WHERE address=$1`, pool, usd); err != nil {
		return err
	}
	for _, iv := range intervals {
		bucket := bt.Unix() / iv.Secs * iv.Secs
		if _, err := tx.Exec(ctx, `UPDATE candles SET volume_usd=volume_usd+$4 WHERE pool=$1 AND interval=$2 AND bucket_start=to_timestamp($3)`,
			pool, iv.Name, bucket, usd); err != nil {
			return err
		}
	}
	_, err = tx.Exec(ctx, `
		INSERT INTO pool_day_data(pool,day,volume_usd,fees_usd,tx_count) VALUES($1,$2::date,$3,$4,1)
		ON CONFLICT (pool,day) DO UPDATE SET volume_usd=pool_day_data.volume_usd+$3,
		  fees_usd=pool_day_data.fees_usd+$4, tx_count=pool_day_data.tx_count+1`,
		pool, bt.Format("2006-01-02"), usd, usd*0.003)
	return err
}

func (ix *Indexer) handleLiquidity(ctx context.Context, tx pgx.Tx, l types.Log, bt time.Time, kind string) error {
	pool := lc(l.Address.Hex())
	pi := ix.pools[pool]
	ev := "Mint"
	if kind == "burn" {
		ev = "Burn"
	}
	vals, err := eventsABI.Events[ev].Inputs.NonIndexed().Unpack(l.Data)
	if err != nil {
		return err
	}
	a0, a1 := vals[0].(*big.Int), vals[1].(*big.Int)
	account, err := ix.txFrom(ctx, l.TxHash)
	if err != nil {
		return err
	}
	usd, err := ix.usdValue(ctx, tx, pi, a0, a1)
	if err != nil {
		return err
	}
	usd *= 2 // both sides
	if _, err := tx.Exec(ctx, `
		INSERT INTO liquidity_events(tx_hash,log_index,pool,account,kind,amount0,amount1,amount_usd,block_number,block_time)
		VALUES($1,$2,$3,$4,$5,$6::numeric,$7::numeric,$8,$9,$10) ON CONFLICT (tx_hash,log_index) DO NOTHING`,
		l.TxHash.Hex(), int(l.Index), pool, account, kind, a0.String(), a1.String(), usd, int64(l.BlockNumber), bt); err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `UPDATE pools SET tx_count=tx_count+1 WHERE address=$1`, pool)
	return err
}

var zeroAddr = strings.ToLower(common.Address{}.Hex())

// handleTransfer tracks LP token balances (the pair contract is the LP token).
func (ix *Indexer) handleTransfer(ctx context.Context, tx pgx.Tx, l types.Log) error {
	if len(l.Topics) != 3 {
		return nil
	}
	pool := lc(l.Address.Hex())
	from, to := addrFromTopic(l.Topics[1]), addrFromTopic(l.Topics[2])
	vals, err := eventsABI.Events["Transfer"].Inputs.NonIndexed().Unpack(l.Data)
	if err != nil {
		return err
	}
	v := vals[0].(*big.Int)
	if from == zeroAddr {
		if _, err := tx.Exec(ctx, `UPDATE pools SET total_supply=total_supply+$2::numeric WHERE address=$1`, pool, v.String()); err != nil {
			return err
		}
	} else if err := addPosition(ctx, tx, pool, from, new(big.Int).Neg(v)); err != nil {
		return err
	}
	if to == zeroAddr {
		if _, err := tx.Exec(ctx, `UPDATE pools SET total_supply=total_supply-$2::numeric WHERE address=$1`, pool, v.String()); err != nil {
			return err
		}
	} else if err := addPosition(ctx, tx, pool, to, v); err != nil {
		return err
	}
	return nil
}

func addPosition(ctx context.Context, tx pgx.Tx, pool, owner string, delta *big.Int) error {
	_, err := tx.Exec(ctx, `
		INSERT INTO lp_positions(pool,owner,lp_balance) VALUES($1,$2,$3::numeric)
		ON CONFLICT (pool,owner) DO UPDATE SET lp_balance=lp_positions.lp_balance+$3::numeric`,
		pool, owner, delta.String())
	return err
}
