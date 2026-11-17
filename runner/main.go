package main

import (
	"context"
	"log"
	"os"
	"os/signal"
	"syscall"
)

func main() {
	address := os.Getenv("RUNNER_URL")
	if address == "" {
		address = "ws://localhost:3000/api/runner"
	}
	token := os.Getenv("RUNNER_TOKEN")
	if token == "" {
		log.Fatal("RUNNER_TOKEN é obrigatório")
	}
	bin := os.Getenv("CLAUDE_BIN")
	claude := detectClaude(bin)
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := runSupervisor(ctx, address, token, claude, dialAndHandshake, sleepContext, jitterBackoff); err != nil && ctx.Err() == nil {
		log.Fatal(err)
	}
}
