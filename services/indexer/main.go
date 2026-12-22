package main

import (
	"context"
	"log/slog"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/ethereum/go-ethereum/ethclient"
	"github.com/jackc/pgx/v5/pgxpool"
)

func main() {
	log := slog.New(slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo}))
	slog.SetDefault(log)

	cfg, err := LoadConfig()
	if err != nil {
		log.Error("config", "err", err)
		os.Exit(1)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	pool, err := pgxpool.New(ctx, cfg.DatabaseURL)
	if err != nil {
		log.Error("db connect", "err", err)
		os.Exit(1)
	}
	defer pool.Close()

	// The RPC node may not be up yet: retry the first connection.
	var client *ethclient.Client
	for {
		client, err = ethclient.DialContext(ctx, cfg.RPCURL)
		if err == nil {
			if _, e := client.BlockNumber(ctx); e == nil {
				break
			}
		}
		log.Warn("waiting for RPC", "url", cfg.RPCURL)
		select {
		case <-ctx.Done():
			return
		case <-time.After(2 * time.Second):
		}
	}
	defer client.Close()

	idx := NewIndexer(cfg, client, pool, log)
	if err := idx.Init(ctx); err != nil {
		log.Error("init", "err", err)
		os.Exit(1)
	}
	log.Info("indexer started", "network", cfg.Deployment.Network, "factory", cfg.Deployment.Contracts.Factory,
		"confirmations", cfg.Confirmations, "deployBlock", cfg.Deployment.DeployBlock)
	idx.Run(ctx)
	log.Info("indexer stopped")
}
