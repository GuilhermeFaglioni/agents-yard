package main

import (
	"context"
	"testing"
	"time"
)

func TestManagerCloseCancelsConnectionAndWaitsForSessions(t *testing.T) {
	for i := 0; i < 10; i++ {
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
			t.Fatalf("iteration %d: close must cancel the per-connection context", i)
		}
		if len(manager.sessions) != 0 {
			t.Fatalf("iteration %d: close must release per-session queues, got %d", i, len(manager.sessions))
		}
		select {
		case <-turnCtx.Done():
		case <-time.After(time.Second):
			t.Fatalf("iteration %d: close did not cancel queued turn", i)
		}
		manager.sessionWG.Wait()
	}
}
