package main

import (
	"context"
	"testing"
	"time"
)

func TestManagerCloseCancelsConnectionAndWaitsForSessions(t *testing.T) {
	manager := newTurnManager(context.Background(), nil)
	queue := make(chan requestFrame)
	manager.mu.Lock()
	manager.sessions["session"] = queue
	manager.sessionWG.Add(1)
	go manager.runSession(queue)
	turnCtx, cancel := context.WithCancel(manager.ctx)
	manager.turns["queued"] = &managedTurn{ctx: turnCtx, cancel: cancel, queued: true}
	manager.mu.Unlock()
	manager.close()
	if manager.ctx.Err() == nil {
		t.Fatal("close must cancel the per-connection context")
	}
	if len(manager.sessions) != 0 {
		t.Fatalf("close must release per-session queues, got %d", len(manager.sessions))
	}
	select {
	case <-turnCtx.Done():
	case <-time.After(time.Second):
		t.Fatal("close did not cancel queued turn")
	}
	manager.sessionWG.Wait()
}
