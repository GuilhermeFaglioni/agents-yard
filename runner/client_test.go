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

func TestConnectionPingIntervalCanBeShortenedAndPongIsHandled(t *testing.T) {
	pongVerified := make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := websocket.Accept(w, r, nil)
		if err != nil {
			t.Error(err)
			return
		}
		defer conn.Close(websocket.StatusNormalClosure, "done")
		ctx := r.Context()
		_, data, err := conn.Read(ctx)
		if err != nil {
			t.Error(err)
			return
		}
		var ping pingFrame
		if err := json.Unmarshal(data, &ping); err != nil || ping.Type != "ping" {
			t.Errorf("expected ping, got %s (%v)", data, err)
			return
		}
		if err := conn.Write(ctx, websocket.MessageText, mustJSON(pingFrame{Type: "ping", Ts: 42})); err != nil {
			t.Error(err)
			return
		}
		// O runner continua pingando a cada 10 ms: ignorar pings até chegar o pong.
		for {
			_, data, err = conn.Read(ctx)
			if err != nil {
				t.Error(err)
				return
			}
			var pong pongFrame
			if json.Unmarshal(data, &pong) == nil && pong.Type == "ping" {
				continue
			}
			if pong.Type != "pong" || pong.Ts != 42 {
				t.Errorf("expected pong echo, got %s", data)
			}
			close(pongVerified)
			return
		}
	}))
	defer server.Close()
	conn, _, err := websocket.Dial(context.Background(), "ws"+server.URL[len("http"):], nil)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- runConnectionWithPingInterval(ctx, conn, 10*time.Millisecond) }()
	select {
	case <-time.After(5 * time.Second):
		cancel()
		t.Fatal("ping/pong exchange timed out")
	case <-pongVerified:
		cancel()
	}
	<-done
}

func TestSupervisorResetsBackoffAfterHealthyConnection(t *testing.T) {
	var waits []time.Duration
	var calls int
	clockReads := 0
	now := func() time.Time {
		clockReads++
		seconds := int64(0)
		if clockReads%2 == 0 {
			callsAt := clockReads / 2
			if callsAt == 3 {
				seconds = 31
			}
		}
		return time.Unix(seconds, 0)
	}
	ctx, cancel := context.WithCancel(context.Background())
	dial := func(context.Context, string, string, executorInfo) (*websocket.Conn, error) { return nil, nil }
	connection := func(context.Context, *websocket.Conn, time.Duration) error {
		calls++
		if calls == 4 {
			cancel()
		}
		return nil
	}
	_ = runSupervisorWithTiming(ctx, "", "", executorInfo{}, dial, func(_ context.Context, d time.Duration) error { waits = append(waits, d); return nil }, func(d time.Duration) time.Duration { return d }, now, 30*time.Second, connection)
	if len(waits) < 3 || waits[0] != time.Second || waits[1] != 2*time.Second || waits[2] != time.Second {
		t.Fatalf("healthy connection should reset backoff sequence to 1s: %v", waits)
	}
}
