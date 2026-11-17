package main

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
	"unicode/utf8"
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

func TestA6MissingClaudeBinaryIsPermanentCliMissing(t *testing.T) {
	t.Setenv("CLAUDE_BIN", filepath.Join(t.TempDir(), "missing-claude"))
	t.Setenv("RUNNER_HOME", t.TempDir())
	result := runTurn(context.Background(), brainTurnWire{Agent: brainAgentWire{ID: "agent-12345678", Handle: "helper"}}, func(brainEvent) error { return nil })
	if result.OK || result.Error == nil || result.Error.Code != "cli_missing" || result.Error.Retryable {
		t.Fatalf("A6: expected permanent cli_missing, got %+v", result)
	}
}

func TestA7AuthenticationPlanLimitAndLostSessionFixtures(t *testing.T) {
	cases := []struct {
		name, fixture, code string
		resume              bool
	}{
		{"not logged in", "not-logged-in.jsonl", "cli_not_logged_in", false},
		{"plan limit", "plan-limit.jsonl", "plan_limit", false},
		{"lost session", "session-not-found.jsonl", "session_lost", true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			fixture, err := os.ReadFile(filepath.Join("testdata", "claude-errors", tc.fixture))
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
			turn := brainTurnWire{RunID: "run-a7", Agent: brainAgentWire{ID: "agent-12345678", Handle: "helper"}, Prompt: "diga oi"}
			if tc.resume {
				resume := "00000000-0000-4000-8000-000000000001"
				turn.ResumeSessionID = &resume
			}
			result := runTurn(context.Background(), turn, func(brainEvent) error { return nil })
			if result.Error == nil || result.Error.Code != tc.code {
				t.Fatalf("A7: fixture should classify as %s, got %+v", tc.code, result)
			}
		})
	}
}

func TestA7UnrecognizedCLIErrorIsUnknown(t *testing.T) {
	fixture, err := os.ReadFile(filepath.Join("testdata", "claude-errors", "unknown-error.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	fake := filepath.Join(t.TempDir(), "claude")
	if err := os.WriteFile(fake, []byte("#!/bin/sh\ncat >/dev/null\nprintf '%s' '"+strings.ReplaceAll(string(fixture), "'", "'\\''")+"'\n"), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLAUDE_BIN", fake)
	t.Setenv("RUNNER_HOME", t.TempDir())
	result := runTurn(context.Background(), brainTurnWire{Agent: brainAgentWire{ID: "agent-12345678", Handle: "helper"}, Prompt: "x"}, func(brainEvent) error { return nil })
	if result.Error == nil || result.Error.Code != "unknown" || result.Error.Retryable {
		t.Fatalf("A7: unrecognized CLI errors should be permanent unknown: %+v", result)
	}
}

func TestA8NonzeroExitWithoutResultIsRetryableCrash(t *testing.T) {
	fake := filepath.Join(t.TempDir(), "claude")
	if err := os.WriteFile(fake, []byte("#!/bin/sh\ncat >/dev/null\necho 'process failed' >&2\nexit 1\n"), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLAUDE_BIN", fake)
	t.Setenv("RUNNER_HOME", t.TempDir())
	result := runTurn(context.Background(), brainTurnWire{Agent: brainAgentWire{ID: "agent-12345678", Handle: "helper"}, Prompt: "x"}, func(brainEvent) error { return nil })
	if result.Error == nil || result.Error.Code != "crashed" || !result.Error.Retryable {
		t.Fatalf("A8: expected retryable crash, got %+v", result)
	}
}

func TestA9SilentClaudeProcessTimesOut(t *testing.T) {
	fake := filepath.Join(t.TempDir(), "claude")
	if err := os.WriteFile(fake, []byte("#!/bin/sh\ncat >/dev/null\nsleep 10\n"), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLAUDE_BIN", fake)
	t.Setenv("RUNNER_HOME", t.TempDir())
	result := runTurnWithTimeout(context.Background(), brainTurnWire{Agent: brainAgentWire{ID: "agent-12345678", Handle: "helper"}, Prompt: "x"}, func(brainEvent) error { return nil }, 100*time.Millisecond)
	if result.Error == nil || result.Error.Code != "timeout" || !result.Error.Retryable {
		t.Fatalf("A9: expected retryable timeout, got %+v", result)
	}
}

func TestA9TurnIdleTimeoutIsConfigurableWithTenMinuteDefault(t *testing.T) {
	t.Setenv("TURN_IDLE_TIMEOUT", "37ms")
	if got := turnIdleTimeout(); got != 37*time.Millisecond {
		t.Fatalf("A9: configured timeout is %s", got)
	}
	t.Setenv("TURN_IDLE_TIMEOUT", "not-a-duration")
	if got := turnIdleTimeout(); got != 10*time.Minute {
		t.Fatalf("A9: invalid timeout should use 10m default, got %s", got)
	}
}

func TestA13InvalidHandleReturnsProtocolWithoutCreatingEscapedPath(t *testing.T) {
	base := t.TempDir()
	fake := filepath.Join(base, "claude")
	marker := filepath.Join(base, "started")
	if err := os.WriteFile(fake, []byte("#!/bin/sh\ntouch \"$STARTED_MARKER\"\n"), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLAUDE_BIN", fake)
	t.Setenv("RUNNER_HOME", filepath.Join(base, "home"))
	t.Setenv("STARTED_MARKER", marker)
	result := runTurn(context.Background(), brainTurnWire{Agent: brainAgentWire{ID: "agent-12345678", Handle: "../x"}}, func(brainEvent) error { return nil })
	if result.Error == nil || result.Error.Code != "protocol" || result.Error.Retryable {
		t.Fatalf("A13: invalid handle should be permanent protocol error: %+v", result)
	}
	if _, err := os.Stat(marker); !os.IsNotExist(err) {
		t.Fatalf("A13: invalid handle started Claude: %v", err)
	}
	if _, err := os.Stat(filepath.Join(base, "home", "agents")); !os.IsNotExist(err) {
		t.Fatalf("A13: invalid handle created agents path: %v", err)
	}
}

func TestA14LargeResultIsMarkedAndStaysBelowFrameLimit(t *testing.T) {
	text := truncateResult(strings.Repeat("x", 512*1024+200))
	if !strings.HasSuffix(text, "…[truncado]") {
		t.Fatal("A14: truncation marker is missing")
	}
	if len(text) > 512*1024 {
		t.Fatalf("A14: truncated result text is %d bytes", len(text))
	}
	data, err := json.Marshal(resultSuccessFrame{Type: "result", ID: "id", Ok: true, Text: text, SessionID: stringPtr("session")})
	if err != nil {
		t.Fatal(err)
	}
	if len(data) >= 1<<20 {
		t.Fatalf("A14: result frame is %d bytes", len(data))
	}
	unicodeText := truncateResult(strings.Repeat("😀", 512*1024))
	if !utf8.ValidString(unicodeText) {
		t.Fatal("A14: truncation must preserve UTF-8")
	}
}

func TestA5SystemPromptFileIsPrivateDuringTurnAndRemovedAfterward(t *testing.T) {
	fixture, err := os.ReadFile(filepath.Join("testdata", "claude-2.1.323-success.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	base := t.TempDir()
	pathFile, releaseFile := filepath.Join(base, "system-path"), filepath.Join(base, "release")
	fake := filepath.Join(base, "claude")
	script := "#!/bin/sh\nwhile [ \"$1\" != \"--append-system-prompt-file\" ]; do shift; done\nshift\nprintf '%s' \"$1\" > \"$SYSTEM_PATH_FILE\"\nwhile [ ! -f \"$RELEASE_FILE\" ]; do sleep 0.01; done\ncat >/dev/null\nprintf '%s' '" + strings.ReplaceAll(string(fixture), "'", "'\\''") + "'\n"
	if err := os.WriteFile(fake, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLAUDE_BIN", fake)
	t.Setenv("RUNNER_HOME", filepath.Join(base, "home"))
	t.Setenv("SYSTEM_PATH_FILE", pathFile)
	t.Setenv("RELEASE_FILE", releaseFile)
	finished := make(chan turnResult, 1)
	go func() {
		finished <- runTurn(context.Background(), brainTurnWire{RunID: "run-a5", Agent: brainAgentWire{ID: "agent-12345678", Handle: "helper"}, SystemPrompt: "secret system prompt", Prompt: "hello"}, func(brainEvent) error { return nil })
	}()
	deadline := time.Now().Add(3 * time.Second)
	for {
		if _, err := os.Stat(pathFile); err == nil {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("A5: fake CLI did not receive system prompt path")
		}
		time.Sleep(10 * time.Millisecond)
	}
	pathData, err := os.ReadFile(pathFile)
	if err != nil {
		t.Fatal(err)
	}
	systemPath := string(pathData)
	info, err := os.Stat(systemPath)
	if err != nil {
		t.Fatalf("A5: system prompt must exist during turn: %v", err)
	}
	if info.Mode().Perm() != 0600 {
		t.Fatalf("A5: expected 0600 system prompt permissions, got %o", info.Mode().Perm())
	}
	content, err := os.ReadFile(systemPath)
	if err != nil || string(content) != "secret system prompt" {
		t.Fatalf("A5: unexpected system prompt file content %q, %v", content, err)
	}
	if err := os.WriteFile(releaseFile, nil, 0600); err != nil {
		t.Fatal(err)
	}
	result := <-finished
	if !result.OK {
		t.Fatalf("A5: fake turn failed: %+v", result)
	}
	if _, err := os.Stat(systemPath); !os.IsNotExist(err) {
		t.Fatalf("A5: system prompt file should be removed after turn, stat error: %v", err)
	}
}

func TestA4PromptIsStdinAndResumeIsAnArgument(t *testing.T) {
	fixture, err := os.ReadFile(filepath.Join("testdata", "claude-2.1.323-success.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	argsFile, stdinFile := filepath.Join(t.TempDir(), "args"), filepath.Join(t.TempDir(), "stdin")
	fake := filepath.Join(t.TempDir(), "claude")
	script := "#!/bin/sh\nprintf '%s\\n' \"$@\" > \"$ARGS_CAPTURE\"\ncat > \"$STDIN_CAPTURE\"\nprintf '%s' '" + strings.ReplaceAll(string(fixture), "'", "'\\''") + "'\n"
	if err := os.WriteFile(fake, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLAUDE_BIN", fake)
	t.Setenv("RUNNER_HOME", t.TempDir())
	t.Setenv("ARGS_CAPTURE", argsFile)
	t.Setenv("STDIN_CAPTURE", stdinFile)
	resume := "resume-123"
	result := runTurn(context.Background(), brainTurnWire{
		RunID: "run-1", Agent: brainAgentWire{ID: "agent-12345678", Handle: "helper", Name: "Helper", Model: stringPtr("sonnet")},
		SessionKey: "agent-12345678:channel-1", ResumeSessionID: &resume, SystemPrompt: "Stable system prompt", Prompt: "prompt only on stdin",
	}, func(brainEvent) error { return nil })
	if !result.OK {
		t.Fatalf("A4: expected successful fake CLI call: %+v", result)
	}
	argsData, err := os.ReadFile(argsFile)
	if err != nil {
		t.Fatal(err)
	}
	args := strings.Split(strings.TrimSpace(string(argsData)), "\n")
	for _, required := range []string{"-p", "--input-format", "stream-json", "--output-format", "--verbose", "--include-partial-messages", "--tools", "", "--permission-prompts", "none", "--strict-mcp-config", "--append-system-prompt-file", "--model", "sonnet", "--resume", resume} {
		if !slices.Contains(args, required) {
			t.Errorf("A4: missing CLI arg %q in %q", required, args)
		}
	}
	if slices.Contains(args, "prompt only on stdin") {
		t.Fatal("A4: prompt must not be in argv")
	}
	stdin, err := os.ReadFile(stdinFile)
	if err != nil {
		t.Fatal(err)
	}
	var input struct {
		Type    string `json:"type"`
		Message struct {
			Role    string `json:"role"`
			Content []struct {
				Type string `json:"type"`
				Text string `json:"text"`
			} `json:"content"`
		} `json:"message"`
	}
	if err := json.Unmarshal(stdin, &input); err != nil {
		t.Fatalf("A4: invalid stdin JSON: %v", err)
	}
	if input.Type != "user" || input.Message.Role != "user" || len(input.Message.Content) != 1 || input.Message.Content[0].Text != "prompt only on stdin" {
		t.Fatalf("A4: unexpected prompt stdin: %+v", input)
	}
}
