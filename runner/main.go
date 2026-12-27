package main

import (
	"context"
	"log"
	"os"
	"os/signal"
	"syscall"

	"github.com/coder/websocket"
)

func main() {
	if len(os.Args) > 1 && os.Args[1] == "__cli-wrapper" {
		cliWrapperMain(os.Args[2:])
		return
	}
	if len(os.Args) > 1 && os.Args[1] == "browser-install" {
		if err := installBrowser(); err != nil {
			log.Fatal("browser-install: ", err)
		}
		return
	}
	address := os.Getenv("RUNNER_URL")
	if address == "" {
		address = "ws://localhost:3000/api/runner"
	}
	token := os.Getenv("RUNNER_TOKEN")
	if token == "" {
		log.Fatal("RUNNER_TOKEN é obrigatório")
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	unlockRunnerHome, err := acquireRunnerHomeLockAndSweep(runnerHome())
	if err != nil {
		log.Fatal("could not start runner: ", err)
	}
	defer unlockRunnerHome()
	if err := startIsolation(); err != nil {
		log.Fatal("could not start runner: ", err)
	}
	bin := os.Getenv("CLAUDE_BIN")
	claude := detectClaude(bin)
	codex := detectCodex(os.Getenv("CODEX_BIN"))
	dial := func(ctx context.Context, address, token string, claude executorInfo) (*websocket.Conn, error) {
		return dialAndHandshakeWithCodex(ctx, address, token, claude, codex)
	}
	if err := runSupervisor(ctx, address, token, claude, dial, sleepContext, jitterBackoff); err != nil && ctx.Err() == nil {
		log.Fatal(err)
	}
}
