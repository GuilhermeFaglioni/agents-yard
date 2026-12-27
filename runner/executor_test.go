package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"syscall"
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
	if usage := events[len(events)-1]; usage.Model != "claude-sonnet-5-5" || usage.CostUSD != 0 || usage.Partial {
		t.Fatalf("A3: incorrect plan usage details: %+v", usage)
	}
	deltaCount := 0
	if len(events) < 3 || events[0].Type != "session" || events[len(events)-1].Type != "usage" || events[len(events)-1].Source != "plan" {
		t.Fatalf("A3: expected session, text_delta, usage events in order, got %+v", events)
	}
	for _, event := range events {
		if event.Type == "text_delta" {
			deltaCount++
			delta.WriteString(event.Text)
		}
	}
	if deltaCount >= 10 {
		t.Fatalf("A3: immediate stream deltas should be batched, got %d", deltaCount)
	}
	if delta.String() != result.Text {
		t.Fatalf("A3: delta text duplicated or incomplete: %q != %q", delta.String(), result.Text)
	}
}

func TestSuccessfulFinalTextRedactsTurnSecrets(t *testing.T) {
	fixture, err := os.ReadFile(filepath.Join("testdata", "claude-2.1.323-success.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	secret := "unique-final-secret"
	fixture = []byte(strings.ReplaceAll(string(fixture), "Oi! 👋 Tudo bem? Estou pronto para ajudar no projeto. O que você quer fazer?", secret))
	fake := filepath.Join(t.TempDir(), "claude")
	if err := os.WriteFile(fake, []byte("#!/bin/sh\ncat >/dev/null\nprintf '%s' '"+strings.ReplaceAll(string(fixture), "'", "'\\''")+"'\n"), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLAUDE_BIN", fake)
	t.Setenv("RUNNER_HOME", t.TempDir())
	result := runTurn(context.Background(), brainTurnWire{Agent: brainAgentWire{ID: "agent-12345678", Handle: "helper"}, Env: map[string]map[string]string{"cli": {"TOKEN": secret}}}, func(brainEvent) error { return nil })
	if !result.OK || strings.Contains(result.Text, secret) || !strings.Contains(result.Text, "[redacted]") {
		t.Fatalf("successful final text leaked a secret: %+v", result)
	}
}

func TestTextFlushRetainsShortUTF8FragmentUntilFinalRedaction(t *testing.T) {
	base := t.TempDir()
	fake := filepath.Join(base, "claude")
	stream := `{"type":"stream_event","session_id":"s","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"é"}}}`
	result := `{"type":"result","result":"done","session_id":"s","usage":{}}`
	script := "#!/bin/sh\ncat >/dev/null\nprintf '%s\\n' '" + stream + "'\nsleep 0.12\nprintf '%s\\n' '" + result + "'\n"
	if err := os.WriteFile(fake, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLAUDE_BIN", fake)
	t.Setenv("RUNNER_HOME", filepath.Join(base, "home"))
	var deltas []string
	turn := brainTurnWire{Agent: brainAgentWire{ID: "agent-12345678", Handle: "helper"}, Env: map[string]map[string]string{"cli": {"TOKEN": "0123456789"}}}
	resultTurn := runTurn(context.Background(), turn, func(event brainEvent) error {
		if event.Type == "text_delta" {
			deltas = append(deltas, event.Text)
		}
		return nil
	})
	if !resultTurn.OK || strings.Join(deltas, "") != "é" {
		t.Fatalf("short UTF-8 text was dropped or corrupted: result=%+v deltas=%q", resultTurn, strings.Join(deltas, ""))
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
			wantRetryable := tc.code == "plan_limit" || tc.code == "session_lost"
			if result.Error == nil || string(result.Error.Code) != tc.code || result.Error.Retryable != wantRetryable {
				t.Fatalf("A7: fixture should classify as %s, got %+v", tc.code, result)
			}
		})
	}
}

func TestRateLimitEventEmitsLimit(t *testing.T) {
	fake := filepath.Join(t.TempDir(), "claude")
	output := `{"type":"rate_limit_event","rate_limit_info":{"status":"rejected"}}` + "\n" + `{"type":"system","session_id":"s"}` + "\n" + `{"type":"result","result":"ok","session_id":"s","usage":{}}` + "\n"
	if err := os.WriteFile(fake, []byte("#!/bin/sh\ncat >/dev/null\nprintf '%s' '"+output+"'\n"), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLAUDE_BIN", fake)
	t.Setenv("RUNNER_HOME", t.TempDir())
	var events []brainEvent
	runTurn(context.Background(), brainTurnWire{Agent: brainAgentWire{ID: "agent-12345678", Handle: "helper"}, Prompt: "x"}, func(e brainEvent) error { events = append(events, e); return nil })
	for _, e := range events {
		if e.Type == "limit" {
			return
		}
	}
	t.Fatalf("rate_limit_event should emit limit, got %+v", events)
}

func TestPlanLimitRecognizesHandWrittenHitYourLimitFixture(t *testing.T) {
	// Hand-written fixture: Claude CLI wording observed in user reports, independent of captured fixtures.
	got := classifyCLIError("You've hit your limit. Try again later.", "")
	if got.Error == nil || got.Error.Code != "plan_limit" || !got.Error.Retryable {
		t.Fatalf("expected retryable plan_limit, got %+v", got)
	}
	got = classifyCLIError("limit reached", "")
	if got.Error == nil || got.Error.Code != "plan_limit" {
		t.Fatalf("expected plan_limit for 'limit reached', got %+v", got)
	}
}

func TestEmptyResumeSessionIDIsOmitted(t *testing.T) {
	base := t.TempDir()
	fake := filepath.Join(base, "claude")
	argsFile := filepath.Join(base, "args")
	fixture, err := os.ReadFile(filepath.Join("testdata", "claude-2.1.323-success.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	script := "#!/bin/sh\nprintf '%s\\n' \"$@\" > \"$ARGS_CAPTURE\"\ncat >/dev/null\nprintf '%s' '" + strings.ReplaceAll(string(fixture), "'", "'\\''") + "'\n"
	if err := os.WriteFile(fake, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLAUDE_BIN", fake)
	t.Setenv("RUNNER_HOME", filepath.Join(base, "home"))
	t.Setenv("ARGS_CAPTURE", argsFile)
	empty := ""
	result := runTurn(context.Background(), brainTurnWire{Agent: brainAgentWire{ID: "agent-12345678", Handle: "helper"}, ResumeSessionID: &empty}, func(brainEvent) error { return nil })
	if !result.OK {
		t.Fatalf("turn failed: %+v", result)
	}
	args, err := os.ReadFile(argsFile)
	if err != nil {
		t.Fatal(err)
	}
	if slices.Contains(strings.Split(strings.TrimSpace(string(args)), "\n"), "--resume") {
		t.Fatalf("empty resume must be omitted: %q", args)
	}
}

func TestAgentIDPrefixMustBeSafe(t *testing.T) {
	for _, id := range []string{"../../xx!!", "abc/efgh-evil"} {
		if _, err := agentWorkDir(brainAgentWire{ID: id, Handle: "helper"}); err == nil {
			t.Errorf("unsafe id prefix %q accepted", id)
		}
	}
}

func TestTruncateResultPreservesUTF8AtBoundary(t *testing.T) {
	input := strings.Repeat("a", 512*1024-len("…[truncado]")-1) + "😀" + strings.Repeat("z", 20)
	got := truncateResult(input)
	if !utf8.ValidString(got) || !strings.HasSuffix(got, "…[truncado]") || len(got) <= len("…[truncado]") {
		t.Fatalf("invalid boundary truncation: bytes=%d valid=%v", len(got), utf8.ValidString(got))
	}
}

func TestProcessIsReapedWhenEventDeliveryFails(t *testing.T) {
	for _, scenario := range []string{"rate_limit_flush", "usage"} {
		t.Run(scenario, func(t *testing.T) {
			base := t.TempDir()
			fake := filepath.Join(base, "claude")
			pidFile := filepath.Join(base, "pid")
			prefix := "#!/bin/sh\necho $$ > \"$PID_FILE\"\ncat >/dev/null\n"
			var output string
			if scenario == "rate_limit_flush" {
				output = `{"type":"stream_event","session_id":"s","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"x"}}}` + "\n" + `{"type":"rate_limit_event","rate_limit_info":{"status":"rejected"}}` + "\n"
			} else {
				output = `{"type":"system","session_id":"s"}` + "\n" + `{"type":"result","result":"done","session_id":"s","usage":{}}` + "\n"
			}
			script := prefix + "printf '%s' '" + strings.ReplaceAll(output, "'", "'\\''") + "'\nexec sleep 10\n"
			if err := os.WriteFile(fake, []byte(script), 0700); err != nil {
				t.Fatal(err)
			}
			t.Setenv("CLAUDE_BIN", fake)
			t.Setenv("RUNNER_HOME", filepath.Join(base, "home"))
			t.Setenv("PID_FILE", pidFile)
			result := runTurn(context.Background(), brainTurnWire{Agent: brainAgentWire{ID: "agent-12345678", Handle: "helper"}}, func(brainEvent) error { return errors.New("socket closed") })
			if result.Error == nil || result.Error.Code != "canceled" {
				t.Fatalf("expected canceled event delivery, got %+v", result)
			}
			data, err := os.ReadFile(pidFile)
			if err != nil {
				t.Fatal(err)
			}
			pid, err := strconv.Atoi(strings.TrimSpace(string(data)))
			if err != nil {
				t.Fatal(err)
			}
			deadline := time.Now().Add(time.Second)
			for {
				err := syscall.Kill(pid, 0)
				if errors.Is(err, syscall.ESRCH) {
					break
				}
				if time.Now().After(deadline) {
					t.Fatalf("child process %d survived event delivery failure (kill check: %v)", pid, err)
				}
				time.Sleep(10 * time.Millisecond)
			}
		})
	}
}

func TestCanceledContextDoesNotCreatePromptOrStartProcess(t *testing.T) {
	base := t.TempDir()
	marker := filepath.Join(base, "started")
	fake := filepath.Join(base, "claude")
	if err := os.WriteFile(fake, []byte("#!/bin/sh\ntouch \"$MARKER\"\n"), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLAUDE_BIN", fake)
	t.Setenv("RUNNER_HOME", filepath.Join(base, "home"))
	t.Setenv("MARKER", marker)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	result := runTurn(ctx, brainTurnWire{Agent: brainAgentWire{ID: "agent-12345678", Handle: "helper"}, SystemPrompt: "secret"}, func(brainEvent) error { return nil })
	if result.Error == nil || result.Error.Code != "canceled" {
		t.Fatalf("expected canceled result, got %+v", result)
	}
	if _, err := os.Stat(marker); !os.IsNotExist(err) {
		t.Fatalf("canceled turn started CLI: %v", err)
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
	if err := os.WriteFile(fake, []byte("#!/bin/sh\ncat >/dev/null\nexec sleep 10\n"), 0700); err != nil {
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
	workdirCapture := filepath.Join(base, "workdir")
	script := "#!/bin/sh\npwd > \"$WORKDIR_CAPTURE\"\ntouch \"$STARTED_MARKER\"\ncat >/dev/null\nprintf '%s\\n' '{\"type\":\"system\",\"subtype\":\"init\",\"session_id\":\"session-fixture\"}' '{\"type\":\"result\",\"result\":\"ok\",\"session_id\":\"session-fixture\",\"usage\":{}}'\n"
	if err := os.WriteFile(fake, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLAUDE_BIN", fake)
	home := filepath.Join(base, "home")
	t.Setenv("RUNNER_HOME", home)
	t.Setenv("STARTED_MARKER", marker)
	t.Setenv("WORKDIR_CAPTURE", workdirCapture)
	valid := runTurn(context.Background(), brainTurnWire{Agent: brainAgentWire{ID: "agent-12345678", Handle: "helper"}, Prompt: "hello"}, func(brainEvent) error { return nil })
	if !valid.OK {
		t.Fatalf("A13: valid identity should run: %+v", valid)
	}
	workdirData, err := os.ReadFile(workdirCapture)
	if err != nil {
		t.Fatal(err)
	}
	wantWorkdir := filepath.Join(home, "agents", "helper-agent-12")
	resolvedWant, err := filepath.EvalSymlinks(wantWorkdir)
	if err != nil {
		t.Fatal(err)
	}
	if strings.TrimSpace(string(workdirData)) != resolvedWant {
		t.Fatalf("A13: CLI cwd %q, expected %q", workdirData, resolvedWant)
	}
	info, err := os.Stat(wantWorkdir)
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0700 {
		t.Fatalf("A13: workdir permissions %o", info.Mode().Perm())
	}
	if err := os.Remove(marker); err != nil {
		t.Fatal(err)
	}
	result := runTurn(context.Background(), brainTurnWire{Agent: brainAgentWire{ID: "agent-12345678", Handle: "../x"}}, func(brainEvent) error { return nil })
	if result.Error == nil || result.Error.Code != "protocol" || result.Error.Retryable {
		t.Fatalf("A13: invalid handle should be permanent protocol error: %+v", result)
	}
	if _, err := os.Stat(marker); !os.IsNotExist(err) {
		t.Fatalf("A13: invalid handle started Claude: %v", err)
	}
	if _, err := os.Stat(filepath.Join(home, "x")); !os.IsNotExist(err) {
		t.Fatalf("A13: invalid handle created escaped directory: %v", err)
	}
}

func TestA13SymlinkedAgentsRootCannotEscapeRunnerHome(t *testing.T) {
	base := t.TempDir()
	home := filepath.Join(base, "home")
	outside := filepath.Join(base, "outside")
	if err := os.MkdirAll(home, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(outside, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(home, "agents")); err != nil {
		t.Fatal(err)
	}
	fake := filepath.Join(base, "claude")
	if err := os.WriteFile(fake, []byte("#!/bin/sh\n"), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLAUDE_BIN", fake)
	t.Setenv("RUNNER_HOME", home)
	result := runTurn(context.Background(), brainTurnWire{Agent: brainAgentWire{ID: "agent-12345678", Handle: "helper"}}, func(brainEvent) error { return nil })
	if result.Error == nil || result.Error.Code != "protocol" {
		t.Fatalf("A13: symlink escape should be protocol error: %+v", result)
	}
	if _, err := os.Stat(filepath.Join(outside, "helper-agent-12")); !os.IsNotExist(err) {
		t.Fatalf("A13: runner wrote outside agents directory: %v", err)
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

func TestSandboxSettingsArePassedPrivateAndRemovedAfterTurn(t *testing.T) {
	fixture, err := os.ReadFile(filepath.Join("testdata", "claude-2.1.323-success.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	base := t.TempDir()
	runnerHome := filepath.Join(base, "runner-home")
	if err := os.MkdirAll(runnerHome, 0700); err != nil {
		t.Fatal(err)
	}
	argsFile := filepath.Join(base, "args")
	settingsPathFile := filepath.Join(base, "settings-path")
	releaseFile := filepath.Join(base, "release")
	fake := filepath.Join(base, "claude")
	script := "#!/bin/sh\nprintf '%s\\n' \"$@\" > \"$ARGS_CAPTURE\"\nprevious=''\nfor arg in \"$@\"; do if [ \"$previous\" = '--settings' ]; then printf '%s' \"$arg\" > \"$SETTINGS_PATH_CAPTURE\"; while [ ! -e \"$RELEASE_FILE\" ]; do sleep 0.01; done; fi; previous=\"$arg\"; done\ncat >/dev/null\nprintf '%s' '" + strings.ReplaceAll(string(fixture), "'", "'\\''") + "'\n"
	if err := os.WriteFile(fake, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLAUDE_BIN", fake)
	t.Setenv("RUNNER_HOME", runnerHome)
	t.Setenv("ARGS_CAPTURE", argsFile)
	t.Setenv("SETTINGS_PATH_CAPTURE", settingsPathFile)
	t.Setenv("RELEASE_FILE", releaseFile)
	finished := make(chan turnResult, 1)
	go func() {
		finished <- runTurn(context.Background(), brainTurnWire{
			RunID: "run-sandbox", Agent: brainAgentWire{ID: "agent-12345678", Handle: "helper"},
			SessionKey: "agent-12345678:channel-1", SystemPrompt: "system", Prompt: "prompt",
		}, func(brainEvent) error { return nil })
	}()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		if _, err := os.Stat(settingsPathFile); err == nil {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	pathBytes, err := os.ReadFile(settingsPathFile)
	if err != nil {
		t.Fatal("sandbox settings path was not passed to CLI:", err)
	}
	settingsPath := string(pathBytes)
	info, err := os.Stat(settingsPath)
	if err != nil {
		t.Fatal("sandbox settings must exist during the turn:", err)
	}
	if info.Mode().Perm() != 0600 {
		t.Fatalf("sandbox settings permissions = %o, want 600", info.Mode().Perm())
	}
	settingsData, err := os.ReadFile(settingsPath)
	if err != nil {
		t.Fatal(err)
	}
	var settings struct {
		AutoMemoryEnabled *bool `json:"autoMemoryEnabled"`
		Sandbox           struct {
			Enabled                  bool `json:"enabled"`
			AutoAllowBashIfSandboxed bool `json:"autoAllowBashIfSandboxed"`
			AllowUnsandboxedCommands bool `json:"allowUnsandboxedCommands"`
			Filesystem               struct {
				DenyRead []string `json:"denyRead"`
			} `json:"filesystem"`
			Network struct {
				AllowedDomains []string `json:"allowedDomains"`
			} `json:"network"`
		} `json:"sandbox"`
	}
	if err := json.Unmarshal(settingsData, &settings); err != nil {
		t.Fatalf("invalid sandbox settings JSON: %v", err)
	}
	if settings.AutoMemoryEnabled == nil || *settings.AutoMemoryEnabled || !settings.Sandbox.Enabled || settings.Sandbox.AutoAllowBashIfSandboxed || !settings.Sandbox.AllowUnsandboxedCommands {
		t.Fatalf("sandbox flags were incorrect: %+v", settings.Sandbox)
	}
	for _, want := range []string{filepath.Join(userHome(), ".ssh"), filepath.Join(userHome(), ".config", "gh"), filepath.Join(userHome(), ".config", "glab-cli"), filepath.Join(userHome(), ".config", "stripe"), filepath.Join(userHome(), ".vercel"), filepath.Join(userHome(), ".supabase"), filepath.Join(userHome(), ".fly"), filepath.Join(userHome(), "Library", "Application Support", "com.vercel.cli"), filepath.Join(runnerHome, "config.json"), filepath.Join(runnerHome, "git"), filepath.Join(runnerHome, "run")} {
		if !slices.Contains(settings.Sandbox.Filesystem.DenyRead, want) {
			t.Errorf("denyRead missing expanded path %q: %v", want, settings.Sandbox.Filesystem.DenyRead)
		}
	}
	if !slices.Contains(settings.Sandbox.Network.AllowedDomains, "registry.npmjs.org") {
		t.Errorf("network allowlist missing registry: %v", settings.Sandbox.Network.AllowedDomains)
	}
	for _, forbidden := range []string{"api.github.com", "github.com", "gitlab.com", "api.vercel.com", "supabase.co", "api.supabase.com", "stripe.com", "api.stripe.com", "fly.io", "api.fly.io"} {
		if slices.Contains(settings.Sandbox.Network.AllowedDomains, forbidden) {
			t.Errorf("CLI host %q must remain outside the sandbox network allowlist: %v", forbidden, settings.Sandbox.Network.AllowedDomains)
		}
	}
	argsData, err := os.ReadFile(argsFile)
	if err != nil {
		t.Fatal(err)
	}
	args := strings.Split(strings.TrimSpace(string(argsData)), "\n")
	settingsArg := slices.Index(args, "--settings")
	if settingsArg < 0 || settingsArg+1 >= len(args) || args[settingsArg+1] != settingsPath {
		t.Fatalf("CLI args do not point to settings file: %q", args)
	}
	toolsArg := slices.Index(args, "--tools")
	if toolsArg < 0 || toolsArg+1 >= len(args) || args[toolsArg+1] != "Read,Edit,Write,Glob,Grep,Bash" {
		t.Fatalf("turns without tools must keep the default native tools: %q", args)
	}
	if err := os.WriteFile(releaseFile, nil, 0600); err != nil {
		t.Fatal(err)
	}
	if result := <-finished; !result.OK {
		t.Fatalf("fake CLI turn failed: %+v", result)
	}
	if _, err := os.Stat(settingsPath); !os.IsNotExist(err) {
		t.Fatalf("sandbox settings should be removed after turn, got stat error %v", err)
	}
}

func TestA1SandboxSettingsRouteMcpElicitationsThroughYardHooks(t *testing.T) {
	hookSecret := "yard-hook-secret-for-test"
	settingsPath, err := createSandboxSettingsFileForTurnWithPrivateDirAndSecret(brainTurnWire{
		Agent: brainAgentWire{ID: "agent-12345678"},
		McpServers: []mcpServerWire{
			{ID: "mcp-calendar", Name: "calendar", Transport: "http"},
			{ID: "mcp-drive", Name: "drive", Transport: "stdio"},
			{ID: "mcp-yard", Name: "yard", Transport: "http"},
		},
	}, "org-1", nil, "", hookSecret)
	if err != nil {
		t.Fatal(err)
	}
	defer os.Remove(settingsPath)
	data, err := os.ReadFile(settingsPath)
	if err != nil {
		t.Fatal(err)
	}
	var settings struct {
		Hooks map[string][]struct {
			Matcher string `json:"matcher"`
			Hooks   []struct {
				Type      string         `json:"type"`
				Server    string         `json:"server"`
				Tool      string         `json:"tool"`
				Timeout   int            `json:"timeout"`
				OnFailure string         `json:"onFailure"`
				Input     map[string]any `json:"input"`
			} `json:"hooks"`
		} `json:"hooks"`
	}
	if err := json.Unmarshal(data, &settings); err != nil {
		t.Fatal(err)
	}
	for event, wantMatchers := range map[string][]string{
		"Elicitation": {"^calendar$", "^drive$"},
		"PostToolUse": {"^mcp__calendar__.*$", "^mcp__drive__.*$"},
	} {
		groups := settings.Hooks[event]
		if len(groups) != len(wantMatchers) {
			t.Fatalf("A1: %s hook groups = %d, want %d: %+v", event, len(groups), len(wantMatchers), groups)
		}
		got := make([]string, 0, len(groups))
		for _, group := range groups {
			got = append(got, group.Matcher)
			if len(group.Hooks) != 1 {
				t.Fatalf("A1: %s matcher %q has %d handlers, want one", event, group.Matcher, len(group.Hooks))
			}
			hook := group.Hooks[0]
			if hook.Type != "mcp_tool" || hook.Server != "yard" || hook.Tool != "permission" {
				t.Errorf("A1: %s hook must use yard.permission: %+v", event, hook)
			}
			if event == "Elicitation" {
				if hook.Timeout != 245 || hook.OnFailure != "block" {
					t.Errorf("A1: Elicitation hook must wait with fail-closed timeout: %+v", hook)
				}
				if hook.Input["tool_name"] != "mcp__yard__elicitation" {
					t.Errorf("A1: Elicitation hook routes to wrong Yard tool: %+v", hook.Input)
				}
				input, _ := hook.Input["input"].(map[string]any)
				if input["yard_hook_secret"] != hookSecret {
					t.Errorf("A7: segredo do turno ausente no input fixo de Elicitation: %+v", input)
				}
				for field, value := range map[string]any{
					"mcp_server_name":  "${mcp_server_name}",
					"message":          "${message}",
					"mode":             "${mode}",
					"url":              "${url}",
					"requested_schema": "${requested_schema}",
				} {
					if input[field] != value {
						t.Errorf("A1: Elicitation hook input %q = %#v, want %#v", field, input[field], value)
					}
				}
			} else {
				input, _ := hook.Input["input"].(map[string]any)
				if hook.Input["tool_name"] != "mcp__yard__elicitation_result" || hook.OnFailure != "continue" || input["yard_hook_secret"] != hookSecret {
					t.Errorf("A7: PostToolUse deve reportar com o segredo fixo sem bloquear: %+v", hook)
				}
			}
		}
		for _, want := range wantMatchers {
			found := false
			for _, actual := range got {
				if actual == want {
					found = true
					break
				}
			}
			if !found {
				t.Errorf("A1: %s hook matcher %q missing from %v", event, want, got)
			}
		}
	}
}

func TestA7McpHookSecretIsTurnScopedAndRequiredForReservedNames(t *testing.T) {
	first, err := newMcpHookSecret()
	if err != nil {
		t.Fatal(err)
	}
	second, err := newMcpHookSecret()
	if err != nil {
		t.Fatal(err)
	}
	if first == "" || second == "" || first == second {
		t.Fatal("A7: cada turno precisa de um segredo aleatório distinto")
	}
	input := map[string]any{
		"yard_hook_secret": first,
		"message":          "Confirme a ação.",
	}
	forwarded, err := authorizeMcpHookCall("permission", "mcp__yard__elicitation", input, first)
	if err != nil {
		t.Fatalf("A7: hook autenticado foi recusado: %v", err)
	}
	forwardedInput, ok := forwarded.(map[string]any)
	if !ok {
		t.Fatalf("A7: input encaminhado não é objeto: %#v", forwarded)
	}
	if _, exists := forwardedInput["yard_hook_secret"]; exists {
		t.Fatal("A7: segredo do hook foi encaminhado ao servidor")
	}
	for _, reserved := range []string{"mcp__yard__elicitation", "mcp__yard__elicitation_result"} {
		if _, err := authorizeMcpHookCall("permission", reserved, map[string]any{}, first); err == nil {
			t.Errorf("A7: %s sem segredo deveria ser recusada", reserved)
		}
	}
	if _, err := authorizeMcpHookCall("permission", "mcp__yard__elicitation", map[string]any{"yard_hook_secret": second}, first); err == nil {
		t.Fatal("A7: segredo de outro turno foi aceito")
	}
}

func TestA7SandboxSettingsDenyReadingTheirOwnHookSecret(t *testing.T) {
	settingsPath, err := createSandboxSettingsFileForTurnWithPrivateDirAndSecret(brainTurnWire{
		Agent:      brainAgentWire{ID: "agent-1"},
		McpServers: []mcpServerWire{{ID: "calendar", Name: "calendar", Transport: "http"}},
	}, "org-1", nil, "", "turn-secret-value")
	if err != nil {
		t.Fatal(err)
	}
	defer os.Remove(settingsPath)
	info, err := os.Stat(settingsPath)
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0600 {
		t.Fatalf("A7: arquivo de settings tem modo %o, esperado 0600", info.Mode().Perm())
	}
	data, err := os.ReadFile(settingsPath)
	if err != nil {
		t.Fatal(err)
	}
	var settings struct {
		Sandbox struct {
			Filesystem struct {
				DenyRead []string `json:"denyRead"`
			} `json:"filesystem"`
		} `json:"sandbox"`
	}
	if err := json.Unmarshal(data, &settings); err != nil {
		t.Fatal(err)
	}
	if !slices.Contains(settings.Sandbox.Filesystem.DenyRead, settingsPath) {
		t.Fatalf("A7: settings não bloqueiam a leitura do arquivo do segredo: %v", settings.Sandbox.Filesystem.DenyRead)
	}
	if resolved, err := filepath.EvalSymlinks(settingsPath); err == nil && resolved != settingsPath && !slices.Contains(settings.Sandbox.Filesystem.DenyRead, resolved) {
		t.Fatalf("A7: settings não bloqueiam o caminho resolvido do arquivo do segredo: %v", settings.Sandbox.Filesystem.DenyRead)
	}
}

func TestSandboxDeniesSiblingAgentSkillFoldersButLeavesCurrentAgentFolderReadable(t *testing.T) {
	runnerHome := t.TempDir()
	t.Setenv("RUNNER_HOME", runnerHome)
	agentsRoot := filepath.Join(runnerHome, "orgs", "org-1", "agents")
	for _, agentID := range []string{"current-agent", "sibling-one", "sibling-two"} {
		if err := os.MkdirAll(filepath.Join(agentsRoot, agentID), 0700); err != nil {
			t.Fatal(err)
		}
	}
	settingsPath, err := createSandboxSettingsFileForTurn(
		brainTurnWire{Agent: brainAgentWire{ID: "current-agent"}}, "org-1", nil,
	)
	if err != nil {
		t.Fatal(err)
	}
	defer os.Remove(settingsPath)
	data, err := os.ReadFile(settingsPath)
	if err != nil {
		t.Fatal(err)
	}
	var settings struct {
		Sandbox struct {
			Filesystem struct {
				DenyRead []string `json:"denyRead"`
			} `json:"filesystem"`
		} `json:"sandbox"`
	}
	if err := json.Unmarshal(data, &settings); err != nil {
		t.Fatal(err)
	}
	for _, sibling := range []string{"sibling-one", "sibling-two"} {
		want := filepath.Join(agentsRoot, sibling)
		if !slices.Contains(settings.Sandbox.Filesystem.DenyRead, want) {
			t.Errorf("denyRead missing sibling folder %q: %v", want, settings.Sandbox.Filesystem.DenyRead)
		}
	}
	if slices.Contains(settings.Sandbox.Filesystem.DenyRead, filepath.Join(agentsRoot, "current-agent")) {
		t.Fatalf("current agent folder must remain readable: %v", settings.Sandbox.Filesystem.DenyRead)
	}
}

func TestRunnerRejectsPerTurnSkillBytesOverOneMiB(t *testing.T) {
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
	skills := make([]skillWire, 5)
	for index := range skills {
		skills[index] = skillWire{
			ID: fmt.Sprintf("skill-%d", index), Name: fmt.Sprintf("Skill %d", index),
			Files: []skillFileWire{
				{Path: "SKILL.md", Content: strings.Repeat("i", 60*1024)},
				{Path: "reference.txt", Content: strings.Repeat("x", 200*1024)},
			},
		}
	}
	result := runTurn(context.Background(), brainTurnWire{
		OrgID: "org-1", Agent: brainAgentWire{ID: "agent-12345678", Handle: "helper"},
		CWD: "orgs/org-1/agents/agent-12345678", Skills: skills,
	}, func(brainEvent) error { return nil })
	if result.Error == nil || result.Error.Code != "protocol" {
		t.Fatalf("turn with more than 1 MiB of skills should be rejected, got %+v", result)
	}
}

func TestExecutorReleasesSkillCleanupLocksBeforeRunningClaude(t *testing.T) {
	fixture, err := os.ReadFile(filepath.Join("testdata", "claude-2.1.323-success.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	base := t.TempDir()
	runnerHome := filepath.Join(base, "runner-home")
	startedFile := filepath.Join(base, "started")
	releaseFile := filepath.Join(base, "release")
	fake := filepath.Join(base, "claude")
	script := "#!/bin/sh\necho started >> \"$STARTED_FILE\"\nwhile [ ! -e \"$RELEASE_FILE\" ]; do sleep 0.01; done\ncat >/dev/null\nprintf '%s' '" + strings.ReplaceAll(string(fixture), "'", "'\\''") + "'\n"
	if err := os.WriteFile(fake, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLAUDE_BIN", fake)
	t.Setenv("RUNNER_HOME", runnerHome)
	t.Setenv("STARTED_FILE", startedFile)
	t.Setenv("RELEASE_FILE", releaseFile)
	firstDone := make(chan turnResult, 1)
	go func() {
		firstDone <- runTurn(context.Background(), brainTurnWire{
			OrgID: "org-1", RunID: "first", Agent: brainAgentWire{ID: "agent-12345678", Handle: "helper"},
			CWD: "orgs/org-1/agents/agent-12345678",
		}, func(brainEvent) error { return nil })
	}()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		if _, err := os.Stat(startedFile); err == nil {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if _, err := os.Stat(startedFile); err != nil {
		t.Fatal("first turn did not reach the fake CLI:", err)
	}
	secondDone := make(chan turnResult, 1)
	go func() {
		secondDone <- runTurn(context.Background(), brainTurnWire{
			OrgID: "org-1", RunID: "second", Agent: brainAgentWire{ID: "agent-12345678", Handle: "helper"},
			CWD: "orgs/org-1/teams/team-12345678",
		}, func(brainEvent) error { return nil })
	}()
	teamDir := filepath.Join(runnerHome, "orgs", "org-1", "teams", "team-12345678")
	time.Sleep(100 * time.Millisecond)
	if _, err := os.Stat(teamDir); err != nil {
		t.Errorf("second turn did not prepare its workspace while the first CLI was running: %v", err)
	}
	if data, err := os.ReadFile(startedFile); err != nil || strings.Count(string(data), "started") != 2 {
		t.Errorf("second turn remained blocked by a full-run skill lock: %q (%v)", data, err)
	}
	if err := os.WriteFile(releaseFile, nil, 0600); err != nil {
		t.Fatal(err)
	}
	if result := <-firstDone; !result.OK {
		t.Fatalf("first turn failed: %+v", result)
	}
	if result := <-secondDone; !result.OK {
		t.Fatalf("second turn failed: %+v", result)
	}
}

func TestExecutorKeepsSkillsPrivateWhenAgentUsesTeamAsAddDir(t *testing.T) {
	fixture, err := os.ReadFile(filepath.Join("testdata", "claude-2.1.323-success.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	base := t.TempDir()
	runnerHome := filepath.Join(base, "runner-home")
	observedFile := filepath.Join(base, "observed")
	releaseFile := filepath.Join(base, "release")
	teamPrompt := filepath.Join(base, "team-prompt")
	agentPrompt := filepath.Join(base, "agent-prompt")
	teamSettings := filepath.Join(base, "team-settings")
	agentSettings := filepath.Join(base, "agent-settings")
	teamContent := filepath.Join(base, "team-content")
	agentContent := filepath.Join(base, "agent-content")
	fake := filepath.Join(base, "claude")
	script := "#!/bin/sh\n" +
		"case \"$PWD\" in */teams/team-12345678) role=team; prompt_out=\"$TEAM_PROMPT\"; settings_out=\"$TEAM_SETTINGS\"; content_out=\"$TEAM_CONTENT\" ;; *) role=agent; prompt_out=\"$AGENT_PROMPT\"; settings_out=\"$AGENT_SETTINGS\"; content_out=\"$AGENT_CONTENT\" ;; esac\n" +
		"prompt_file=''\nsettings_file=''\nprevious=''\n" +
		"for arg in \"$@\"; do if [ \"$previous\" = '--append-system-prompt-file' ]; then prompt_file=\"$arg\"; fi; if [ \"$previous\" = '--settings' ]; then settings_file=\"$arg\"; fi; previous=\"$arg\"; done\n" +
		"cp \"$prompt_file\" \"$prompt_out\"\ncp \"$settings_file\" \"$settings_out\"\n" +
		"skill_path=$(sed -n 's/^Read this skill: //p' \"$prompt_file\")\nskill_text=missing\nif [ -f \"$skill_path\" ]; then skill_text=$(cat \"$skill_path\"); fi\nprintf '%s' \"$skill_text\" > \"$content_out\"\n" +
		"echo \"$role:$skill_path:$skill_text\" >> \"$OBSERVED_FILE\"\n" +
		"if [ \"$role\" = team ]; then while [ ! -e \"$RELEASE_FILE\" ]; do sleep 0.01; done; fi\n" +
		"cat >/dev/null\n" +
		"printf '%s' '" + strings.ReplaceAll(string(fixture), "'", "'\\''") + "'\n"
	if err := os.WriteFile(fake, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLAUDE_BIN", fake)
	t.Setenv("RUNNER_HOME", runnerHome)
	t.Setenv("OBSERVED_FILE", observedFile)
	t.Setenv("RELEASE_FILE", releaseFile)
	t.Setenv("TEAM_PROMPT", teamPrompt)
	t.Setenv("AGENT_PROMPT", agentPrompt)
	t.Setenv("TEAM_SETTINGS", teamSettings)
	t.Setenv("AGENT_SETTINGS", agentSettings)
	t.Setenv("TEAM_CONTENT", teamContent)
	t.Setenv("AGENT_CONTENT", agentContent)
	teamDir := filepath.Join(runnerHome, "orgs", "org-1", "teams", "team-12345678")
	t.Setenv("TEAM_DIR", teamDir)
	launch := func(runID, agentID, skillID, cwd string, addDirs []string) <-chan turnResult {
		done := make(chan turnResult, 1)
		go func() {
			done <- runTurn(context.Background(), brainTurnWire{
				OrgID: "org-1", RunID: runID,
				SessionKey:   agentID + ":channel-1",
				Agent:        brainAgentWire{ID: agentID, Handle: strings.ReplaceAll(agentID, "-", "_")},
				CWD:          cwd,
				AddDirs:      addDirs,
				SystemPrompt: "Read this skill: .claude/skills/" + skillID + "/SKILL.md",
				Skills: []skillWire{{
					ID: skillID, Name: skillID, WhenToUse: "Use this skill",
					Files: []skillFileWire{{Path: "SKILL.md", Content: "Instructions for " + skillID}},
				}},
			}, func(brainEvent) error { return nil })
		}()
		return done
	}
	firstDone := launch("first-run", "agent-11111111", "first-skill", "orgs/org-1/teams/team-12345678", nil)
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		if _, err := os.Stat(observedFile); err == nil {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if _, err := os.Stat(observedFile); err != nil {
		select {
		case result := <-firstDone:
			t.Fatalf("first turn ended before the fake CLI: %+v, error=%v", result, result.Error)
		default:
			t.Fatal("first turn did not reach the fake CLI:", err)
		}
	}
	secondDone := launch("second-run", "agent-22222222", "second-skill", "orgs/org-1/agents/agent-22222222", []string{"orgs/org-1/teams/team-12345678"})
	deadline = time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		observed, readErr := os.ReadFile(observedFile)
		if readErr == nil && strings.Contains(string(observed), "agent:") {
			break
		}
		select {
		case result := <-secondDone:
			if !result.OK {
				t.Fatalf("second turn failed before reaching the CLI: %+v", result.Error)
			}
		default:
		}
		time.Sleep(10 * time.Millisecond)
	}
	observed, err := os.ReadFile(observedFile)
	if err != nil {
		t.Fatal(err)
	}
	teamPromptBytes, err := os.ReadFile(teamPrompt)
	if err != nil {
		t.Fatal(err)
	}
	agentPromptBytes, err := os.ReadFile(agentPrompt)
	if err != nil {
		t.Fatal(err)
	}
	teamSettingsBytes, err := os.ReadFile(teamSettings)
	if err != nil {
		t.Fatal(err)
	}
	agentSettingsBytes, err := os.ReadFile(agentSettings)
	if err != nil {
		t.Fatal(err)
	}
	teamContentBytes, err := os.ReadFile(teamContent)
	if err != nil {
		t.Fatal(err)
	}
	agentContentBytes, err := os.ReadFile(agentContent)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(teamPromptBytes), "first-skill") || strings.Contains(string(teamPromptBytes), "second-skill") || string(teamContentBytes) != "Instructions for first-skill" {
		t.Fatalf("team turn did not read only its own skill path: prompt=%q content=%q", teamPromptBytes, teamContentBytes)
	}
	if !strings.Contains(string(agentPromptBytes), "second-skill") || strings.Contains(string(agentPromptBytes), "first-skill") || string(agentContentBytes) != "Instructions for second-skill" {
		t.Fatalf("agent turn did not read only its own skill path: prompt=%q content=%q", agentPromptBytes, agentContentBytes)
	}
	if strings.Contains(string(teamSettingsBytes), "second-skill") || strings.Contains(string(agentSettingsBytes), "first-skill") {
		t.Fatalf("each turn's sandbox settings must expose only its session skill path: team=%q agent=%q", teamSettingsBytes, agentSettingsBytes)
	}
	if !strings.Contains(string(observed), "team:") || !strings.Contains(string(observed), "agent:") {
		t.Fatalf("both turns must reach Claude while skill cleanup locks are released: %q", observed)
	}
	if _, err := os.Stat(filepath.Join(teamDir, ".claude", "skills", "first-skill")); !os.IsNotExist(err) {
		t.Fatalf("agent A materialized its skill into the shared team root: %v", err)
	}
	if err := os.WriteFile(releaseFile, nil, 0600); err != nil {
		t.Fatal(err)
	}
	if result := <-firstDone; !result.OK {
		t.Fatalf("first turn failed: %+v", result)
	}
	if result := <-secondDone; !result.OK {
		t.Fatalf("second turn failed: %+v", result)
	}
	observed, err = os.ReadFile(observedFile)
	if err != nil {
		t.Fatal(err)
	}
	if len(strings.Split(strings.TrimSpace(string(observed)), "\n")) != 2 {
		t.Errorf("unexpected observations: %q", observed)
	}
}

func TestSandboxSettingsFailClosedWhenOrganizationDirectoryCannotBeRead(t *testing.T) {
	t.Run("org list", func(t *testing.T) {
		runnerHome := t.TempDir()
		t.Setenv("RUNNER_HOME", runnerHome)
		if err := os.WriteFile(filepath.Join(runnerHome, "orgs"), []byte("not a directory"), 0600); err != nil {
			t.Fatal(err)
		}
		if _, err := createSandboxSettingsFileForTurn(brainTurnWire{Agent: brainAgentWire{ID: "current-agent"}}, "org-1", nil); err == nil {
			t.Fatal("sandbox settings succeeded after ReadDir(orgs) failed")
		}
	})
	t.Run("agent list", func(t *testing.T) {
		runnerHome := t.TempDir()
		t.Setenv("RUNNER_HOME", runnerHome)
		orgsRoot := filepath.Join(runnerHome, "orgs")
		if err := os.MkdirAll(orgsRoot, 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.Mkdir(filepath.Join(orgsRoot, "org-1"), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(orgsRoot, "org-1", "agents"), []byte("not a directory"), 0600); err != nil {
			t.Fatal(err)
		}
		if _, err := createSandboxSettingsFileForTurn(brainTurnWire{Agent: brainAgentWire{ID: "current-agent"}}, "org-1", nil); err == nil {
			t.Fatal("sandbox settings succeeded after ReadDir(agents) failed")
		}
	})
}

func TestExecutorPreservesReadOnlyProjectSkillTreeInWorkdir(t *testing.T) {
	fixture, err := os.ReadFile(filepath.Join("testdata", "claude-2.1.323-success.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	base := t.TempDir()
	runnerHome := filepath.Join(base, "runner-home")
	fake := filepath.Join(base, "claude")
	if err := os.WriteFile(fake, []byte("#!/bin/sh\ncat >/dev/null\nprintf '%s' '"+strings.ReplaceAll(string(fixture), "'", "'\\''")+"'\n"), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLAUDE_BIN", fake)
	t.Setenv("RUNNER_HOME", runnerHome)
	stale := filepath.Join(runnerHome, "orgs", "org-1", "agents", "agent-12345678", ".claude", "skills", "crashed-skill")
	if err := os.MkdirAll(stale, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(stale, "SKILL.md"), []byte("stale"), 0400); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(stale, 0500); err != nil {
		t.Fatal(err)
	}
	workDir := filepath.Dir(filepath.Dir(filepath.Dir(stale)))
	if err := os.Chmod(filepath.Join(workDir, ".claude", "skills"), 0500); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(filepath.Join(workDir, ".claude"), 0500); err != nil {
		t.Fatal(err)
	}
	defer func() {
		_ = os.Chmod(filepath.Join(workDir, ".claude"), 0700)
		_ = os.Chmod(filepath.Join(workDir, ".claude", "skills"), 0700)
		_ = os.Chmod(stale, 0700)
		_ = os.RemoveAll(filepath.Join(workDir, ".claude"))
	}()
	result := runTurn(context.Background(), brainTurnWire{
		OrgID: "org-1", Agent: brainAgentWire{ID: "agent-12345678", Handle: "helper"},
		CWD: "orgs/org-1/agents/agent-12345678",
	}, func(brainEvent) error { return nil })
	if !result.OK {
		t.Fatalf("turn failed while cleaning read-only stale skill tree: %+v", result)
	}
	contents, err := os.ReadFile(filepath.Join(stale, "SKILL.md"))
	if err != nil || string(contents) != "stale" {
		t.Fatalf("project skill tree was removed or changed by the turn: %q, %v", contents, err)
	}
}

func TestTaskAddDirIsPassedToClaudeAndSandboxAllowsTaskWrites(t *testing.T) {
	base := t.TempDir()
	runnerHome := filepath.Join(base, "runner-home")
	argsFile := filepath.Join(base, "args")
	settingsFile := filepath.Join(base, "settings-path")
	promptFile := filepath.Join(base, "prompt")
	fixture, err := os.ReadFile(filepath.Join("testdata", "claude-2.1.323-success.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	fake := filepath.Join(base, "claude")
	script := "#!/bin/sh\nprintf '%s\\n' \"$@\" > \"$ARGS_CAPTURE\"\nprevious=''\nfor arg in \"$@\"; do if [ \"$previous\" = '--settings' ]; then cp \"$arg\" \"$SETTINGS_CAPTURE\"; fi; previous=\"$arg\"; done\ncat > \"$PROMPT_CAPTURE\"\nprintf '%s' '" + strings.ReplaceAll(string(fixture), "'", "'\\''") + "'\n"
	if err := os.WriteFile(fake, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLAUDE_BIN", fake)
	t.Setenv("RUNNER_HOME", runnerHome)
	t.Setenv("ARGS_CAPTURE", argsFile)
	t.Setenv("SETTINGS_CAPTURE", settingsFile)
	t.Setenv("PROMPT_CAPTURE", promptFile)

	result := runTurn(context.Background(), brainTurnWire{
		RunID: "run-task-share", Agent: brainAgentWire{ID: "agent-12345678", Handle: "helper"},
		Prompt: "Do the task.", AddDirs: []string{"tasks/0193abcd1234"},
	}, func(brainEvent) error { return nil })
	if !result.OK {
		t.Fatalf("task turn failed: %+v", result)
	}
	sharedDir, err := filepath.EvalSymlinks(filepath.Join(runnerHome, "tasks", "0193abcd1234"))
	if err != nil {
		t.Fatal(err)
	}
	dirInfo, err := os.Stat(sharedDir)
	if err != nil || !dirInfo.IsDir() || dirInfo.Mode().Perm() != 0700 {
		t.Fatalf("task directory should be private and created, info=%v err=%v", dirInfo, err)
	}
	argsData, err := os.ReadFile(argsFile)
	if err != nil {
		t.Fatal(err)
	}
	args := strings.Split(strings.TrimSpace(string(argsData)), "\n")
	addDirArg := slices.Index(args, "--add-dir")
	if addDirArg < 0 || addDirArg+1 >= len(args) || args[addDirArg+1] != sharedDir {
		t.Fatalf("Claude args must include the absolute shared task directory: %q", args)
	}
	settingsData, err := os.ReadFile(settingsFile)
	if err != nil {
		t.Fatal(err)
	}
	var settings struct {
		Sandbox struct {
			Filesystem struct {
				AllowWrite []string `json:"allowWrite"`
			} `json:"filesystem"`
		} `json:"sandbox"`
	}
	if err := json.Unmarshal(settingsData, &settings); err != nil {
		t.Fatal(err)
	}
	if !slices.Contains(settings.Sandbox.Filesystem.AllowWrite, sharedDir) {
		t.Fatalf("task shared directory should be sandbox-writable: %+v", settings.Sandbox.Filesystem.AllowWrite)
	}
	prompt, err := os.ReadFile(promptFile)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(prompt), "Pasta compartilhada da tarefa: "+sharedDir) || !strings.Contains(string(prompt), "Entregáveis e arquivos que outros membros precisam ver ficam aqui.") {
		t.Fatalf("task prompt must identify the shared directory: %s", prompt)
	}
}

func TestVerifyAddDirIsReadOnlyInSandbox(t *testing.T) {
	base := t.TempDir()
	runnerHome := filepath.Join(base, "runner-home")
	settingsFile := filepath.Join(base, "settings-path")
	fake := filepath.Join(base, "claude")
	fixture, err := os.ReadFile(filepath.Join("testdata", "claude-2.1.323-success.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	script := "#!/bin/sh\nprevious=''\nfor arg in \"$@\"; do if [ \"$previous\" = '--settings' ]; then cp \"$arg\" \"$SETTINGS_CAPTURE\"; fi; previous=\"$arg\"; done\ncat >/dev/null\nprintf '%s' '" + strings.ReplaceAll(string(fixture), "'", "'\\''") + "'\n"
	if err := os.WriteFile(fake, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLAUDE_BIN", fake)
	t.Setenv("RUNNER_HOME", runnerHome)
	t.Setenv("SETTINGS_CAPTURE", settingsFile)
	result := runTurn(context.Background(), brainTurnWire{
		RunID: "run-verify-share", Agent: brainAgentWire{ID: "agent-12345678", Handle: "helper"},
		Tools: []string{"Read", "Glob", "Grep"}, AddDirs: []string{"tasks/0193abcd1234"},
	}, func(brainEvent) error { return nil })
	if !result.OK {
		t.Fatalf("verify turn failed: %+v", result)
	}
	settingsData, err := os.ReadFile(settingsFile)
	if err != nil {
		t.Fatal(err)
	}
	var settings struct {
		Sandbox struct {
			Filesystem struct {
				AllowWrite []string `json:"allowWrite"`
			} `json:"filesystem"`
		} `json:"sandbox"`
	}
	if err := json.Unmarshal(settingsData, &settings); err != nil {
		t.Fatal(err)
	}
	if len(settings.Sandbox.Filesystem.AllowWrite) != 0 {
		t.Fatalf("verify must not gain sandbox write access: %+v", settings.Sandbox.Filesystem.AllowWrite)
	}
}

func TestExecutorPassesClaudeEnvironmentFileForLinkedCLI(t *testing.T) {
	base := t.TempDir()
	runnerHome, err := os.MkdirTemp("/tmp", "rh-")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(runnerHome)
	fixture, err := os.ReadFile(filepath.Join("testdata", "claude-2.1.323-success.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	cli := filepath.Join(base, "gh")
	if err := os.WriteFile(cli, []byte("#!/bin/sh\nexit 0\n"), 0700); err != nil {
		t.Fatal(err)
	}
	capture := filepath.Join(base, "capture")
	fake := filepath.Join(base, "claude")
	script := "#!/bin/sh\nPATH=/usr/bin:/bin\n. \"$CLAUDE_ENV_FILE\"\ncommand -v gh > \"$CAPTURE\"\nprintf '%s\\n' \"$YARD_CLI_SOCKET\" >> \"$CAPTURE\"\ncat >/dev/null\nprintf '%s' '" + strings.ReplaceAll(string(fixture), "'", "'\\''") + "'\n"
	if err := os.WriteFile(fake, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLAUDE_BIN", fake)
	t.Setenv("RUNNER_HOME", runnerHome)
	t.Setenv("CAPTURE", capture)
	result := runTurn(context.Background(), brainTurnWire{
		Agent: brainAgentWire{ID: "agent-12345678", Handle: "helper"},
		Tools: []string{"Bash"}, CWD: base,
		CliTools: []cliToolWire{{ID: "gh-tool", Command: cli}},
	}, func(brainEvent) error { return nil })
	if !result.OK {
		t.Fatalf("linked CLI turn failed: %+v", result.Error)
	}
	data, err := os.ReadFile(capture)
	if err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(strings.TrimSpace(string(data)), "\n")
	if len(lines) != 2 || filepath.Base(filepath.Dir(filepath.Dir(lines[0]))) != "run" || !strings.HasPrefix(filepath.Base(filepath.Dir(lines[0])), "t-") || lines[1] != filepath.Join(filepath.Dir(lines[0]), "s") {
		t.Fatalf("Claude environment file did not restore wrapper path/socket: %q", data)
	}
}

func TestTaskAddDirsRejectPathsOutsideTasksBeforeStartingClaude(t *testing.T) {
	base := t.TempDir()
	started := filepath.Join(base, "started")
	fake := filepath.Join(base, "claude")
	if err := os.WriteFile(fake, []byte("#!/bin/sh\ntouch \"$STARTED\"\n"), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLAUDE_BIN", fake)
	t.Setenv("RUNNER_HOME", filepath.Join(base, "runner-home"))
	t.Setenv("STARTED", started)
	for _, addDir := range []string{"../outside", "agents/helper", "tasks/../agents", "/tmp/outside", "tasks"} {
		result := runTurn(context.Background(), brainTurnWire{
			Agent:   brainAgentWire{ID: "agent-12345678", Handle: "helper"},
			AddDirs: []string{addDir},
		}, func(brainEvent) error { return nil })
		if result.Error == nil || result.Error.Code != "protocol" {
			t.Errorf("invalid addDirs path %q was not rejected: %+v", addDir, result)
		}
	}
	if _, err := os.Stat(started); !os.IsNotExist(err) {
		t.Fatalf("invalid task directories must not start Claude: %v", err)
	}
}

func TestA4PromptIsStdinAndResumeIsAnArgument(t *testing.T) {
	fixture, err := os.ReadFile(filepath.Join("testdata", "claude-2.1.323-success.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	argsFile, stdinFile := filepath.Join(t.TempDir(), "args"), filepath.Join(t.TempDir(), "stdin")
	configPathFile, configCopy := filepath.Join(t.TempDir(), "config-path"), filepath.Join(t.TempDir(), "config.json")
	fake := filepath.Join(t.TempDir(), "claude")
	script := "#!/bin/sh\nprintf '%s\\n' \"$@\" > \"$ARGS_CAPTURE\"\nenv > \"$ENV_CAPTURE\"\nprevious=''\nfor arg in \"$@\"; do if [ \"$previous\" = '--mcp-config' ]; then cp \"$arg\" \"$CONFIG_COPY\"; printf '%s' \"$arg\" > \"$CONFIG_PATH_CAPTURE\"; fi; previous=\"$arg\"; done\ncat > \"$STDIN_CAPTURE\"\nprintf '%s' '" + strings.ReplaceAll(string(fixture), "'", "'\\''") + "'\n"
	if err := os.WriteFile(fake, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLAUDE_BIN", fake)
	t.Setenv("RUNNER_HOME", t.TempDir())
	t.Setenv("ARGS_CAPTURE", argsFile)
	t.Setenv("STDIN_CAPTURE", stdinFile)
	envFile := filepath.Join(t.TempDir(), "env")
	t.Setenv("ENV_CAPTURE", envFile)
	t.Setenv("CONFIG_PATH_CAPTURE", configPathFile)
	t.Setenv("CONFIG_COPY", configCopy)
	resume := "resume-123"
	result := runTurn(context.Background(), brainTurnWire{
		RunID: "run-1", Agent: brainAgentWire{ID: "agent-12345678", Handle: "helper", Name: "Helper", Model: stringPtr("sonnet")},
		SessionKey: "agent-12345678:channel-1", ResumeSessionID: &resume, SystemPrompt: "Stable system prompt", Prompt: "prompt only on stdin", ToolToken: "private-turn-token", Tools: []string{"Read", "Glob", "Grep"},
	}, func(brainEvent) error { return nil })
	if !result.OK {
		t.Fatalf("A4: expected successful fake CLI call: %+v", result)
	}
	argsData, err := os.ReadFile(argsFile)
	if err != nil {
		t.Fatal(err)
	}
	args := strings.Split(strings.TrimSuffix(string(argsData), "\n"), "\n")
	for _, required := range []string{"-p", "--input-format", "stream-json", "--output-format", "--verbose", "--include-partial-messages", "--restricted", "--no-chrome", "--disable-slash-commands", "--tools", "Read,Glob,Grep", "--permission-mode", "manual", "--permission-prompts", "host", "--mcp-config", "--strict-mcp-config", "--allowedTools", "mcp__yard", "--permission-prompt-tool", "mcp__yard__permission", "--append-system-prompt-file", "--model", "sonnet", "--resume", resume} {
		if !slices.Contains(args, required) {
			t.Errorf("A4: missing CLI arg %q in %q", required, args)
		}
	}
	if slices.Contains(args, "--system-prompt-snapshot") {
		t.Errorf("A4: unsupported system prompt snapshot flag must not be passed: %q", args)
	}
	if !hasArgSequence(args, "--setting-sources", "") {
		t.Errorf("A4: settings sources must be empty: %q", args)
	}
	if slices.Contains(args, "--safe-mode") {
		t.Fatal("A8: safe mode disables the Yard MCP server")
	}
	if slices.Contains(args, "prompt only on stdin") {
		t.Fatal("A4: prompt must not be in argv")
	}
	if slices.Contains(args, "private-turn-token") {
		t.Fatal("A10: toolToken leaked into CLI argv")
	}
	configPathBytes, err := os.ReadFile(configPathFile)
	if err != nil {
		t.Fatalf("A1: fake CLI did not receive mcp config path: %v", err)
	}
	if _, err := os.Stat(string(configPathBytes)); !os.IsNotExist(err) {
		t.Fatalf("A6: turn left MCP config on disk: %s (%v)", configPathBytes, err)
	}
	configData, err := os.ReadFile(configCopy)
	if err != nil {
		t.Fatal(err)
	}
	var config struct {
		MCPServers map[string]struct {
			Type    string            `json:"type"`
			URL     string            `json:"url"`
			Headers map[string]string `json:"headers"`
		} `json:"mcpServers"`
	}
	if json.Unmarshal(configData, &config) != nil || config.MCPServers["yard"].Type != "http" || !strings.HasPrefix(config.MCPServers["yard"].URL, "http://127.0.0.1:") || !strings.HasPrefix(config.MCPServers["yard"].Headers["Authorization"], "Bearer ") {
		t.Fatalf("A1: invalid MCP config captured by fake CLI: %s", configData)
	}
	env, err := os.ReadFile(envFile)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(env), "private-turn-token") {
		t.Fatal("A10: toolToken leaked into CLI environment")
	}
	for _, setting := range []string{"CLAUDE_CODE_DISABLE_AUTO_MEMORY=1", "CLAUDE_CODE_DISABLE_CLAUDE_MDS=1"} {
		if !strings.Contains(string(env), setting) {
			t.Errorf("A8: host memory loading must be disabled for every runner turn: missing %q", setting)
		}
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

func hasArgSequence(args []string, sequence ...string) bool {
	for start := 0; start+len(sequence) <= len(args); start++ {
		if slices.Equal(args[start:start+len(sequence)], sequence) {
			return true
		}
	}
	return false
}

func TestA5CapturedClaudeToolTurnsEmitEventsInOrder(t *testing.T) {
	for _, tc := range []struct {
		name, file, tool, origin string
		listResult               bool
	}{{"Write", "claude-2.1.323-write.jsonl", "Write", "cli", false}, {"Bash permission", "claude-2.1.323-bash-permission.jsonl", "Bash", "cli", false}, {"ask_user", "claude-2.1.323-ask-user.jsonl", "mcp__yard__ask_user", "native", true}} {
		t.Run(tc.name, func(t *testing.T) {
			fixture, err := os.ReadFile(filepath.Join("testdata", tc.file))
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
			var events []brainEvent
			result := runTurn(context.Background(), brainTurnWire{Agent: brainAgentWire{ID: "agent-12345678", Handle: "helper"}, Prompt: "captured tool"}, func(event brainEvent) error { events = append(events, event); return nil })
			if !result.OK {
				t.Fatalf("A5: captured CLI turn failed: %+v", result)
			}
			var tools []brainEvent
			for _, event := range events {
				if event.Type == "tool_call" || event.Type == "tool_result" {
					tools = append(tools, event)
				}
			}
			if len(tools) != 2 || tools[0].Type != "tool_call" || tools[0].ToolUseID != "toolu_fixture" || tools[0].Name != tc.tool || tools[0].Origin != tc.origin || tools[1].Type != "tool_result" || tools[1].ToolUseID != "toolu_fixture" || !tools[1].OK {
				t.Fatalf("A5: expected %s call then result, got %+v", tc.name, tools)
			}
			if tc.listResult && tools[1].Output != "Fixture answer" {
				t.Fatalf("A5: list result content not flattened: %+v", tools[1])
			}
		})
	}
}

func TestA5PartialToolInputsAndPermissionAreNotReported(t *testing.T) {
	fixture := `{"type":"stream_event","event":{"type":"content_block_start","content_block":{"type":"tool_use","id":"partial","name":"Write","input":{}}}}` + "\n" + `{"type":"assistant","message":{"content":[{"type":"tool_use","id":"permission","name":"mcp__yard__permission","input":{}}]}}` + "\n" + `{"type":"result","result":"done","session_id":"s","usage":{}}` + "\n"
	fake := filepath.Join(t.TempDir(), "claude")
	script := "#!/bin/sh\ncat >/dev/null\nprintf '%s' '" + strings.ReplaceAll(fixture, "'", "'\\''") + "'\n"
	if err := os.WriteFile(fake, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLAUDE_BIN", fake)
	t.Setenv("RUNNER_HOME", t.TempDir())
	var events []brainEvent
	result := runTurn(context.Background(), brainTurnWire{Agent: brainAgentWire{ID: "agent-12345678", Handle: "helper"}}, func(event brainEvent) error { events = append(events, event); return nil })
	if !result.OK {
		t.Fatalf("A5: partial fixture failed: %+v", result)
	}
	for _, event := range events {
		if event.Type == "tool_call" || event.Type == "tool_result" {
			t.Fatalf("A5: partial input or permission emitted tool event: %+v", event)
		}
	}
}

func TestA4NullResumeAndModelOmitOptionalArguments(t *testing.T) {
	fixture, err := os.ReadFile(filepath.Join("testdata", "claude-2.1.323-success.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	base := t.TempDir()
	argsFile := filepath.Join(base, "args")
	fake := filepath.Join(base, "claude")
	script := "#!/bin/sh\nprintf '%s\\n' \"$@\" > \"$ARGS_CAPTURE\"\ncat >/dev/null\nprintf '%s' '" + strings.ReplaceAll(string(fixture), "'", "'\\''") + "'\n"
	if err := os.WriteFile(fake, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLAUDE_BIN", fake)
	t.Setenv("RUNNER_HOME", filepath.Join(base, "home"))
	t.Setenv("ARGS_CAPTURE", argsFile)
	result := runTurn(context.Background(), brainTurnWire{Agent: brainAgentWire{ID: "agent-12345678", Handle: "helper"}, Prompt: "hello"}, func(brainEvent) error { return nil })
	if !result.OK {
		t.Fatalf("A4: fake CLI failed: %+v", result)
	}
	data, err := os.ReadFile(argsFile)
	if err != nil {
		t.Fatal(err)
	}
	args := strings.Split(strings.TrimSpace(string(data)), "\n")
	if slices.Contains(args, "--resume") || slices.Contains(args, "--model") {
		t.Fatalf("A4: null optional fields should not add args: %q", args)
	}
}

func TestEffortComesFromTurnAgentAndNilOmitsFlag(t *testing.T) {
	fixture, err := os.ReadFile(filepath.Join("testdata", "claude-2.1.323-success.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	base := t.TempDir()
	argsFile := filepath.Join(base, "args")
	fake := filepath.Join(base, "claude")
	script := "#!/bin/sh\nprintf '%s\\n' \"$@\" > \"$ARGS_CAPTURE\"\ncat >/dev/null\nprintf '%s' '" + strings.ReplaceAll(string(fixture), "'", "'\\''") + "'\n"
	if err := os.WriteFile(fake, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLAUDE_BIN", fake)
	t.Setenv("RUNNER_HOME", filepath.Join(base, "home"))
	t.Setenv("ARGS_CAPTURE", argsFile)
	t.Setenv("CLAUDE_EFFORT", "max")

	low := stringPtr("low")
	result := runTurn(context.Background(), brainTurnWire{
		Agent: brainAgentWire{ID: "agent-12345678", Handle: "helper", Effort: low}, Prompt: "hello",
	}, func(brainEvent) error { return nil })
	if !result.OK {
		t.Fatalf("A3: fake CLI failed with effort: %+v", result)
	}
	argsData, err := os.ReadFile(argsFile)
	if err != nil {
		t.Fatal(err)
	}
	args := strings.Split(strings.TrimSpace(string(argsData)), "\n")
	if !slices.Contains(args, "--effort") || !slices.Contains(args, "low") || slices.Contains(args, "max") {
		t.Fatalf("A3: expected per-agent --effort low, got %q", args)
	}

	result = runTurn(context.Background(), brainTurnWire{
		Agent: brainAgentWire{ID: "agent-12345678", Handle: "helper"}, Prompt: "hello",
	}, func(brainEvent) error { return nil })
	if !result.OK {
		t.Fatalf("A3: fake CLI failed without effort: %+v", result)
	}
	argsData, err = os.ReadFile(argsFile)
	if err != nil {
		t.Fatal(err)
	}
	args = strings.Split(strings.TrimSpace(string(argsData)), "\n")
	if slices.Contains(args, "--effort") {
		t.Fatalf("A3: null effort must omit --effort despite CLAUDE_EFFORT, got %q", args)
	}
}

// A7 (R7): o `denyRead` do sandbox só vale para o Bash; `Read` e `Grep` precisam da regra de permissão.
func TestA7MCPHookSettingsFileIsDeniedToReadTool(t *testing.T) {
	t.Setenv("RUNNER_HOME", t.TempDir())
	turn := brainTurnWire{
		Agent:      brainAgentWire{ID: "agent-12345678", Handle: "helper"},
		McpServers: []mcpServerWire{{Name: "calendar"}},
	}
	path, err := createSandboxSettingsFileForTurnWithPrivateDirAndSecret(turn, "org-1", nil, "", "segredo-de-teste")
	if err != nil {
		t.Fatal(err)
	}
	defer os.Remove(path)
	contents, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var settings struct {
		Permissions struct {
			Deny []string `json:"deny"`
		} `json:"permissions"`
		Sandbox struct {
			Filesystem struct {
				DenyRead []string `json:"denyRead"`
			} `json:"filesystem"`
		} `json:"sandbox"`
	}
	if err := json.Unmarshal(contents, &settings); err != nil {
		t.Fatal(err)
	}
	resolved, err := filepath.EvalSymlinks(path)
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range []string{path, resolved} {
		if !slices.Contains(settings.Permissions.Deny, "Read(/"+p+")") {
			t.Fatalf("A7: Read não foi negado para %s: %v", p, settings.Permissions.Deny)
		}
		if !slices.Contains(settings.Sandbox.Filesystem.DenyRead, p) {
			t.Fatalf("A7: Bash não foi negado para %s", p)
		}
	}
}

// Passo 15 · 06: as pastas de segredos e cópias da instalação ficam fora do alcance dos agentes.
func TestSandboxDeniesConfiguredPaths(t *testing.T) {
	real := t.TempDir()
	link := filepath.Join(t.TempDir(), "config")
	if err := os.Symlink(real, link); err != nil {
		t.Fatal(err)
	}
	resolved, err := filepath.EvalSymlinks(link)
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("RUNNER_HOME", t.TempDir())
	t.Setenv("RUNNER_DENY_READ", link+":/ainda/nao/existe")
	path, err := createSandboxSettingsFile("org")
	if err != nil {
		t.Fatal(err)
	}
	defer os.Remove(path)
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var settings struct {
		Permissions struct {
			Deny []string `json:"deny"`
		} `json:"permissions"`
		Sandbox struct {
			Filesystem struct {
				DenyRead []string `json:"denyRead"`
			} `json:"filesystem"`
		} `json:"sandbox"`
	}
	if err := json.Unmarshal(raw, &settings); err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{link, resolved, "/ainda/nao/existe"} {
		if !slices.Contains(settings.Sandbox.Filesystem.DenyRead, want) {
			t.Errorf("denyRead sem %q: %v", want, settings.Sandbox.Filesystem.DenyRead)
		}
		// Read e Grep não obedecem ao denyRead do sandbox.
		for _, rule := range []string{"Read(/" + want + ")", "Read(/" + want + "/**)"} {
			if !slices.Contains(settings.Permissions.Deny, rule) {
				t.Errorf("permissions.deny sem %q: %v", rule, settings.Permissions.Deny)
			}
		}
	}
	for _, invalid := range []string{"relativo/config", "/com/*/glob"} {
		t.Setenv("RUNNER_DENY_READ", invalid)
		if path, err := createSandboxSettingsFile("org"); err == nil {
			os.Remove(path)
			t.Errorf("RUNNER_DENY_READ=%q deveria falhar fechado", invalid)
		}
	}
}
