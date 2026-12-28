package main

import (
	"context"
	"fmt"
	"log/slog"
	"os"
	"os/signal"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/ethereum/go-ethereum/ethclient"
	"github.com/jackc/pgx/v5/pgxpool"
)

// One process indexes every enabled chain of CHAIN_ENV. Each chain gets its own worker (own RPC client, own cursor,
// own confirmations) writing into its own Postgres schema, so a slow or failing chain never holds back the others.
func main() {
	log := slog.New(slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo}))
	slog.SetDefault(log)

	app, err := LoadApp()
	if err != nil {
		log.Error("config", "err", err)
		os.Exit(1)
	}
	for _, s := range app.Skipped {
		log.Warn("chain not indexed", "why", s)
	}
	if len(app.Chains) == 0 {
		log.Error("no chain to index", "env", app.Env)
		os.Exit(1)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	if err := checkMarker(ctx, app); err != nil {
		log.Error("environment guard", "err", err)
		os.Exit(1)
	}

	var wg sync.WaitGroup
	for _, cfg := range app.Chains {
		wg.Add(1)
		go func(cfg *Config) {
			defer wg.Done()
			runChain(ctx, cfg, log.With("chain", cfg.Chain))
		}(cfg)
	}
	log.Info("indexer started", "env", app.Env, "chains", chainIDs(app.Chains))
	wg.Wait()
	log.Info("indexer stopped")
}

func chainIDs(cs []*Config) []string {
	out := make([]string, 0, len(cs))
	for _, c := range cs {
		out = append(out, c.Chain)
	}
	return out
}

// checkMarker refuses to run against a database that was created for another CHAIN_ENV (the API sets the marker on first run).
func checkMarker(ctx context.Context, app *AppConfig) error {
	pool, err := pgxpool.New(ctx, app.DatabaseURL)
	if err != nil {
		return fmt.Errorf("db connect: %w", err)
	}
	defer pool.Close()
	var v string
	err = pool.QueryRow(ctx, `SELECT value FROM public.app_meta WHERE key='chain_env'`).Scan(&v)
	if err != nil {
		return nil // no marker yet (the API has not started once): nothing to compare
	}
	if v != app.Env {
		return fmt.Errorf("database is marked %q but CHAIN_ENV=%q: use a separate database per environment", v, app.Env)
	}
	return nil
}

// newPool connects with the chain's schema first on the search_path, so the indexer's unqualified SQL hits that chain's tables.
func newPool(ctx context.Context, cfg *Config) (*pgxpool.Pool, error) {
	pc, err := pgxpool.ParseConfig(cfg.DatabaseURL)
	if err != nil {
		return nil, err
	}
	pc.ConnConfig.RuntimeParams["search_path"] = cfg.Schema + ",public"
	return pgxpool.NewWithConfig(ctx, pc)
}

// waitForSchema blocks until the API has created this chain's tables (the API owns migrations).
func waitForSchema(ctx context.Context, pool *pgxpool.Pool, log *slog.Logger) bool {
	for {
		var ok bool
		err := pool.QueryRow(ctx, `SELECT to_regclass('indexer_state') IS NOT NULL`).Scan(&ok)
		if err == nil && ok {
			return true
		}
		log.Info("waiting for the API to create the schema")
		select {
		case <-ctx.Done():
			return false
		case <-time.After(2 * time.Second):
		}
	}
}

// dial connects to the first RPC URL that answers; the rest are fallbacks.
func dial(ctx context.Context, urls []string, log *slog.Logger) (*ethclient.Client, string, bool) {
	for {
		for _, u := range urls {
			c, err := ethclient.DialContext(ctx, u)
			if err == nil {
				if _, e := c.BlockNumber(ctx); e == nil {
					return c, u, true
				}
				c.Close()
			}
		}
		log.Warn("waiting for RPC", "urls", strings.Join(urls, ", "))
		select {
		case <-ctx.Done():
			return nil, "", false
		case <-time.After(2 * time.Second):
		}
	}
}

func runChain(ctx context.Context, cfg *Config, log *slog.Logger) {
	pool, err := newPool(ctx, cfg)
	if err != nil {
		log.Error("db connect", "err", err)
		return
	}
	defer pool.Close()
	if !waitForSchema(ctx, pool, log) {
		return
	}
	client, url, ok := dial(ctx, cfg.RPCURLs, log)
	if !ok {
		return
	}
	defer client.Close()
	cfg.RPCURL = url

	idx := NewIndexer(cfg, client, pool, log)
	if err := idx.Init(ctx); err != nil {
		log.Error("init", "err", err)
		return
	}
	log.Info("worker started", "network", cfg.Deployment.Network, "factory", cfg.Deployment.Contracts.Factory,
		"confirmations", cfg.Confirmations, "deployBlock", cfg.Deployment.DeployBlock, "schema", cfg.Schema)
	idx.Run(ctx)
	log.Info("worker stopped")
}
