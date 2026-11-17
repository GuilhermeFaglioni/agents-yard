package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
)

func openTestRunner(t *testing.T) *websocket.Conn {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := websocket.Accept(w, r, nil)
		if err != nil {
			return
		}
		defer conn.Close(websocket.StatusNormalClosure, "test complete")
		_ = runConnection(r.Context(), conn)
	}))
	t.Cleanup(server.Close)
	address := "ws" + strings.TrimPrefix(server.URL, "http")
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	t.Cleanup(cancel)
	conn, _, err := websocket.Dial(ctx, address, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = conn.Close(websocket.StatusNormalClosure, "test complete") })
	return conn
}

func writeRequest(t *testing.T, conn *websocket.Conn, id, sessionKey string) {
	t.Helper()
	request := requestFrame{Type: "request", ID: id, Op: "brain.turn", Turn: brainTurnWire{RunID: id, Agent: brainAgentWire{ID: "agent-12345678", Handle: "helper", Name: "Helper"}, SessionKey: sessionKey, SystemPrompt: "Stable system", Prompt: "diga oi"}}
	data, err := json.Marshal(request)
	if err != nil {
		t.Fatal(err)
	}
	if err := conn.Write(context.Background(), websocket.MessageText, data); err != nil {
		t.Fatal(err)
	}
}

func TestA3WebsocketBrainTurnEmitsEventsBeforeSuccessfulResult(t *testing.T) {
	fixture, err := os.ReadFile(filepath.Join("testdata", "claude-2.1.323-success.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	fake := filepath.Join(t.TempDir(), "claude")
	script := "#!/bin/sh\ncat >/dev/null\nprintf '%s' '" + strings.ReplaceAll(string(fixture), "'", "'\\''") + "'\n"
	if err := os.WriteFile(fake, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLAUDE_BIN", fake)
	t.Setenv("RUNNER_HOME", t.TempDir())
	conn := openTestRunner(t)
	writeRequest(t, conn, "run-3", "agent-1:channel-1")
	var events []brainEvent
	for {
		_, data, err := conn.Read(context.Background())
		if err != nil {
			t.Fatal(err)
		}
		var base struct {
			Type      string     `json:"type"`
			ID        string     `json:"id"`
			Event     brainEvent `json:"event"`
			Ok        *bool      `json:"ok"`
			Text      string     `json:"text"`
			SessionID *string    `json:"sessionId"`
		}
		if err := json.Unmarshal(data, &base); err != nil {
			t.Fatal(err)
		}
		if base.Type == "event" {
			events = append(events, base.Event)
			continue
		}
		if base.Type != "result" {
			t.Fatalf("A3: unexpected frame %s", data)
		}
		if base.Ok == nil || !*base.Ok || base.Text != "Oi! 👋 Tudo bem? Estou pronto para ajudar no projeto. O que você quer fazer?" || base.SessionID == nil || *base.SessionID != "session-fixture" {
			t.Fatalf("A3: unexpected final result: %s", data)
		}
		break
	}
	if len(events) < 3 || events[0].Type != "session" || events[len(events)-1].Type != "usage" || events[len(events)-1].Source != "plan" {
		t.Fatalf("A3: wrong event order: %+v", events)
	}
	var text strings.Builder
	for _, event := range events {
		if event.Type == "text_delta" {
			text.WriteString(event.Text)
		}
	}
	if text.String() != "Oi! 👋 Tudo bem? Estou pronto para ajudar no projeto. O que você quer fazer?" {
		t.Fatalf("A3: duplicated/incomplete text: %q", text.String())
	}
}

func TestA10CancelActiveAndQueuedTurns(t *testing.T) {
	base := t.TempDir()
	fake := filepath.Join(base, "claude")
	starts := filepath.Join(base, "starts")
	if err := os.WriteFile(fake, []byte("#!/bin/sh\necho start >> \"$START_LOG\"\ncat >/dev/null\nsleep 30\n"), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLAUDE_BIN", fake)
	t.Setenv("RUNNER_HOME", filepath.Join(base, "home"))
	t.Setenv("START_LOG", starts)
	conn := openTestRunner(t)
	writeRequest(t, conn, "active", "same-session")
	deadline := time.Now().Add(3 * time.Second)
	for {
		data, err := os.ReadFile(starts)
		if err == nil && strings.Count(string(data), "start") >= 1 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("A10: first CLI did not start")
		}
		time.Sleep(10 * time.Millisecond)
	}
	writeRequest(t, conn, "queued", "same-session")
	if err := conn.Write(context.Background(), websocket.MessageText, []byte(`{"type":"cancel","id":"queued"}`)); err != nil {
		t.Fatal(err)
	}
	queued := readResult(t, conn, "queued")
	if queued.Ok || queued.Error.Code != "canceled" || queued.Error.Retryable {
		t.Fatalf("A10: queued turn should cancel without retry: %+v", queued)
	}
	data, _ := os.ReadFile(starts)
	if strings.Count(string(data), "start") != 1 {
		t.Fatalf("A10: queued cancel started an extra CLI: %q", data)
	}
	if err := conn.Write(context.Background(), websocket.MessageText, []byte(`{"type":"cancel","id":"active"}`)); err != nil {
		t.Fatal(err)
	}
	active := readResult(t, conn, "active")
	if active.Ok || active.Error.Code != "canceled" || active.Error.Retryable {
		t.Fatalf("A10: active turn should be canceled: %+v", active)
	}
}

func readResult(t *testing.T, conn *websocket.Conn, wantID string) resultFailureFrame {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	for {
		_, data, err := conn.Read(ctx)
		if err != nil {
			t.Fatalf("waiting for %s result: %v", wantID, err)
		}
		var base struct {
			Type  string    `json:"type"`
			ID    string    `json:"id"`
			Ok    bool      `json:"ok"`
			Error turnError `json:"error"`
		}
		if err := json.Unmarshal(data, &base); err != nil {
			t.Fatal(err)
		}
		if base.Type == "result" && base.ID == wantID {
			return resultFailureFrame{Type: base.Type, ID: base.ID, Ok: base.Ok, Error: base.Error}
		}
	}
}
