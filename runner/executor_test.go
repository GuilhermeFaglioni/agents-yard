package main

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestA3BrainTurnStreamsSessionTextUsageAndFinalResult(t *testing.T) {
	fixture, err := os.ReadFile(filepath.Join("testdata", "claude-2.1.323-success.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	fake := filepath.Join(t.TempDir(), "claude")
	if err := os.WriteFile(fake, []byte("#!/bin/sh\ncat >/dev/null\nprintf '%s' '"+strings.ReplaceAll(string(fixture), "'", "'\\''")+"'\n"), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLAUDE_BIN", fake)
	t.Setenv("RUNNER_HOME", t.TempDir())
	var events []brainEvent
	result := runTurn(context.Background(), brainTurnWire{
		RunID: "run-1", Agent: brainAgentWire{ID: "agent-12345678", Handle: "helper", Name: "Helper"},
		SessionKey: "agent-12345678:channel-1", SystemPrompt: "You are Helper.", Prompt: "diga oi",
	}, func(event brainEvent) error {
		events = append(events, event)
		return nil
	})
	if !result.OK || result.Text != "Oi! 👋 Tudo bem? Estou pronto para ajudar no projeto. O que você quer fazer?" || result.SessionID != "session-fixture" {
		t.Fatalf("A3: expected successful fixture result, got %+v", result)
	}
	var delta strings.Builder
	if len(events) < 3 || events[0].Type != "session" || events[len(events)-1].Type != "usage" || events[len(events)-1].Source != "plan" {
		t.Fatalf("A3: expected session, text_delta, usage events in order, got %+v", events)
	}
	for _, event := range events {
		if event.Type == "text_delta" {
			delta.WriteString(event.Text)
		}
	}
	if delta.String() != result.Text {
		t.Fatalf("A3: delta text duplicated or incomplete: %q != %q", delta.String(), result.Text)
	}
}
