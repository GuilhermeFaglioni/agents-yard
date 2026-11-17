package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"
)

func TestA1RunnerSendsV2HelloAndAcceptsWelcome(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := websocket.Accept(w, r, nil)
		if err != nil {
			t.Errorf("accept websocket: %v", err)
			return
		}
		defer conn.Close(websocket.StatusNormalClosure, "done")
		_, data, err := conn.Read(r.Context())
		if err != nil {
			t.Errorf("read hello: %v", err)
			return
		}
		var hello struct {
			Type            string `json:"type"`
			Token           string `json:"token"`
			ProtocolVersion int    `json:"protocolVersion"`
			Executors       struct {
				Claude struct {
					Available bool    `json:"available"`
					Version   *string `json:"version"`
				} `json:"claude"`
			} `json:"executors"`
		}
		if err := json.Unmarshal(data, &hello); err != nil {
			t.Errorf("decode hello: %v", err)
			return
		}
		if hello.Type != "hello" || hello.Token != "test-token" || hello.ProtocolVersion != 2 || !hello.Executors.Claude.Available || hello.Executors.Claude.Version == nil || *hello.Executors.Claude.Version != "2.1.323" {
			t.Errorf("unexpected hello: %+v", hello)
			return
		}
		if err := conn.Write(r.Context(), websocket.MessageText, []byte(`{"type":"welcome","protocolVersion":2,"machineId":"machine-1"}`)); err != nil {
			t.Errorf("write welcome: %v", err)
		}
	}))
	defer server.Close()

	ctx := context.Background()
	conn, err := dialAndHandshake(ctx, server.URL, "test-token", executorInfo{Available: true, Version: stringPtr("2.1.323")})
	if err != nil {
		t.Fatalf("A1: runner should complete v2 handshake: %v", err)
	}
	conn.Close(websocket.StatusNormalClosure, "test complete")
}

func TestA2RunnerReconnectsAndRepeatsHandshakeAfterSocketCloses(t *testing.T) {
	var connections atomic.Int32
	secondHello := make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := websocket.Accept(w, r, nil)
		if err != nil {
			t.Errorf("accept: %v", err)
			return
		}
		defer conn.Close(websocket.StatusNormalClosure, "test")
		if _, _, err := conn.Read(r.Context()); err != nil {
			t.Errorf("read hello: %v", err)
			return
		}
		n := connections.Add(1)
		if err := conn.Write(r.Context(), websocket.MessageText, []byte(`{"type":"welcome","protocolVersion":2,"machineId":"machine-1"}`)); err != nil {
			t.Errorf("write welcome: %v", err)
			return
		}
		if n == 2 {
			close(secondHello)
		}
	}))
	defer server.Close()
	ctx, cancel := context.WithCancel(context.Background())
	var waits []time.Duration
	finished := make(chan error, 1)
	go func() {
		finished <- runSupervisor(ctx, server.URL, "test-token", executorInfo{Available: true, Version: stringPtr("2.1.323")}, dialAndHandshake, func(_ context.Context, duration time.Duration) error { waits = append(waits, duration); return nil }, func(base time.Duration) time.Duration { return base })
	}()
	select {
	case <-secondHello:
		cancel()
	case <-time.After(3 * time.Second):
		cancel()
		t.Fatal("A2: runner did not reconnect and handshake again")
	}
	if err := <-finished; err != nil {
		t.Fatalf("A2: supervisor should stop cleanly: %v", err)
	}
	if connections.Load() != 2 {
		t.Fatalf("A2: expected two handshakes, got %d", connections.Load())
	}
	if len(waits) < 1 || waits[0] != time.Second {
		t.Fatalf("A2: first reconnect delay should be 1s (injected clock), got %v", waits)
	}
}

func stringPtr(value string) *string { return &value }
