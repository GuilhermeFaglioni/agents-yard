package main

import (
	"context"
	"log"
	"os"
	"os/signal"
	"syscall"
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
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := runSupervisor(ctx, address, token, claude, dialAndHandshake, sleepContext, jitterBackoff); err != nil && ctx.Err() == nil {
		log.Fatal(err)
	}
}
