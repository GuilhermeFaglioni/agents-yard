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
	writeRequestWithPrompt(t, conn, id, sessionKey, "diga oi")
}

func writeRequestWithPrompt(t *testing.T, conn *websocket.Conn, id, sessionKey, prompt string) {
	t.Helper()
	request := requestFrame{Type: "request", ID: id, Op: "brain.turn", Turn: brainTurnWire{RunID: id, Agent: brainAgentWire{ID: "agent-12345678", Handle: "helper", Name: "Helper"}, SessionKey: sessionKey, SystemPrompt: "Stable system", Prompt: prompt}}
	data, err := json.Marshal(request)
	if err != nil {
		t.Fatal(err)
	}
	if err := conn.Write(context.Background(), websocket.MessageText, data); err != nil {
		t.Fatal(err)
	}
}

func TestWebsocketTaskAddDirReachesClaudeAndUsesDefaultRunnerHome(t *testing.T) {
	base := t.TempDir()
	userHome := filepath.Join(base, "user-home")
	runnerHome := filepath.Join(userHome, ".agents-yard-runner")
	argsFile := filepath.Join(base, "args")
	promptFile := filepath.Join(base, "prompt")
	fixture, err := os.ReadFile(filepath.Join("testdata", "claude-2.1.323-success.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	fake := filepath.Join(base, "claude")
	script := "#!/bin/sh\nprintf '%s\\n' \"$@\" > \"$ARGS_CAPTURE\"\ncat > \"$PROMPT_CAPTURE\"\nprintf '%s' '" + strings.ReplaceAll(string(fixture), "'", "'\\''") + "'\n"
	if err := os.WriteFile(fake, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLAUDE_BIN", fake)
	t.Setenv("HOME", userHome)
	t.Setenv("RUNNER_HOME", "")
	t.Setenv("ARGS_CAPTURE", argsFile)
	t.Setenv("PROMPT_CAPTURE", promptFile)

	conn := openTestRunner(t)
	requestID := "run-shared-task"
	serverFrame := `{"type":"request","id":"run-shared-task","op":"brain.turn","turn":{"runId":"run-shared-task","agent":{"id":"agent-12345678","handle":"yardie","name":"Yardie","model":null,"effort":null},"sessionKey":"agent:task","resumeSessionId":null,"systemPrompt":"Stable system","prompt":"Do the task.","toolToken":"turn-secret","addDirs":["tasks/0193abcd1234"]}}`
	if err := conn.Write(context.Background(), websocket.MessageText, []byte(serverFrame)); err != nil {
		t.Fatal(err)
	}
	if result := readResult(t, conn, requestID); !result.Ok {
		t.Fatalf("shared task turn failed: %+v", result)
	}

	sharedDir := filepath.Join(runnerHome, "tasks", "0193abcd1234")
	dirInfo, err := os.Stat(sharedDir)
	if err != nil || !dirInfo.IsDir() || dirInfo.Mode().Perm() != 0700 {
		t.Fatalf("runner should create a private shared task directory, info=%v err=%v", dirInfo, err)
	}
	sharedDir, err = filepath.EvalSymlinks(sharedDir)
	if err != nil {
		t.Fatal(err)
	}
	argsData, err := os.ReadFile(argsFile)
	if err != nil {
		t.Fatal(err)
	}
	args := strings.Split(strings.TrimSpace(string(argsData)), "\n")
	addDirArg := -1
	for index, arg := range args {
		if arg == "--add-dir" {
			addDirArg = index
			break
		}
	}
	if addDirArg < 0 || addDirArg+1 >= len(args) || args[addDirArg+1] != sharedDir {
		t.Fatalf("Claude args must include the absolute shared task directory: %q", args)
	}
	prompt, err := os.ReadFile(promptFile)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(prompt), "Pasta compartilhada da tarefa: "+sharedDir) {
		t.Fatalf("Claude prompt must identify the shared task directory: %s", prompt)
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
	if usage := events[len(events)-1]; usage.Model != "claude-sonnet-5-5" || usage.CostUSD != 0 || usage.Partial {
		t.Fatalf("A3: wrong plan usage event: %+v", usage)
	}
	deltaCount := 0
	for _, event := range events {
		if event.Type == "text_delta" {
			deltaCount++
			text.WriteString(event.Text)
		}
	}
	if deltaCount >= 10 {
		t.Fatalf("A3: immediate deltas were not batched: %d", deltaCount)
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

func TestA11UnknownOperationIsIgnoredAndConnectionContinues(t *testing.T) {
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
	conn := openTestRunner(t)
	if err := conn.Write(context.Background(), websocket.MessageText, []byte(`{"type":"request","id":"unknown","op":"desconhecida"}`)); err != nil {
		t.Fatal(err)
	}
	writeRequest(t, conn, "valid", "agent:channel")
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	for {
		_, data, err := conn.Read(ctx)
		if err != nil {
			t.Fatalf("A11: valid request did not complete: %v", err)
		}
		var base struct {
			Type string `json:"type"`
			ID   string `json:"id"`
			Ok   *bool  `json:"ok"`
		}
		if err := json.Unmarshal(data, &base); err != nil {
			t.Fatal(err)
		}
		if base.ID == "unknown" {
			t.Fatalf("A11: unknown operation got a response: %s", data)
		}
		if base.Type == "result" && base.ID == "valid" {
			if base.Ok == nil || !*base.Ok {
				t.Fatalf("A11: valid request failed: %s", data)
			}
			return
		}
	}
}

func TestA12TurnSchedulerSerializesOneSessionAndRunsDifferentSessionsInParallel(t *testing.T) {
	fixture, err := os.ReadFile(filepath.Join("testdata", "claude-2.1.323-success.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	base := t.TempDir()
	fake := filepath.Join(base, "claude")
	active := filepath.Join(base, "active")
	overlaps := filepath.Join(base, "overlaps")
	barrier := filepath.Join(base, "barrier")
	// GUI-38: só os turnos deste teste participam, reconhecidos pela marca no prompt (o CLI lê o prompt
	// pela entrada padrão). Processos de outros testes que ainda estejam vivos e herdem CLAUDE_BIN não
	// tocam na trava nem no encontro. Nos turnos "PARALLEL" cada processo marca que começou e só termina
	// quando vê a marca do outro (encontro): se o agendador serializasse sessões diferentes, o primeiro
	// esperaria para sempre e o collectResults cairia no tempo-limite; nada depende de os processos se
	// cruzarem num sleep curto. O laço tem teto (~60 s) só para não deixar processo órfão se o teste falhar.
	script := "#!/bin/sh\ninput=$(cat)\n" +
		"{ echo \"== pid=$$ sh=$(readlink -f /bin/sh) ls=$(command -v ls) input=$(printf '%s' \"$input\" | head -c 200)\"; } >> \"$A12_TRACE\"\n" +
		"case \"$input\" in\n" +
		"*A12-SAME*)\n" +
		"  if ! mkdir \"$ACTIVE_DIR\" 2>/dev/null; then echo overlap >> \"$OVERLAP_LOG\"; fi\n" +
		"  sleep 0.25\n  rmdir \"$ACTIVE_DIR\" 2>/dev/null ;;\n" +
		"*A12-PARALLEL*)\n" +
		"  if ! mkdir \"$ACTIVE_DIR\" 2>/dev/null; then echo overlap >> \"$OVERLAP_LOG\"; fi\n" +
		"  mkdir -p \"$BARRIER_DIR\"; : > \"$BARRIER_DIR/$$\"; i=0\n" +
		"  while [ \"$(ls \"$BARRIER_DIR\" | wc -l)\" -lt 2 ] && [ $i -lt 6000 ]; do sleep 0.01; i=$((i+1)); done\n" +
		"  echo \"pid=$$ after-barrier i=$i count=[$(ls \"$BARRIER_DIR\" | wc -l)] ls=[$(ls \"$BARRIER_DIR\" | tr '\\n' ' ')] active=$(ls -d \"$ACTIVE_DIR\" 2>&1)\" >> \"$A12_TRACE\"\n" +
		"  rmdir \"$ACTIVE_DIR\" 2>/dev/null ;;\n" +
		"esac\n" +
		"printf '%s' '" + strings.ReplaceAll(string(fixture), "'", "'\\''") + "'\n"
	if err := os.WriteFile(fake, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLAUDE_BIN", fake)
	t.Setenv("RUNNER_HOME", filepath.Join(base, "home"))
	t.Setenv("ACTIVE_DIR", active)
	t.Setenv("OVERLAP_LOG", overlaps)
	t.Setenv("BARRIER_DIR", barrier)
	trace := filepath.Join(base, "trace")
	t.Setenv("A12_TRACE", trace)
	t.Cleanup(func() {
		data, _ := os.ReadFile(trace)
		t.Logf("A12 trace:\n%s", data)
	})
	conn := openTestRunner(t)
	writeRequestWithPrompt(t, conn, "same-1", "same-key", "A12-SAME 1")
	writeRequestWithPrompt(t, conn, "same-2", "same-key", "A12-SAME 2")
	collectResults(t, conn, "same-1", "same-2")
	if _, err := os.Stat(overlaps); !os.IsNotExist(err) {
		t.Fatalf("A12: same session overlapped, stat=%v", err)
	}
	writeRequestWithPrompt(t, conn, "parallel-1", "key-1", "A12-PARALLEL 1")
	writeRequestWithPrompt(t, conn, "parallel-2", "key-2", "A12-PARALLEL 2")
	collectResults(t, conn, "parallel-1", "parallel-2")
	if _, err := os.Stat(overlaps); err != nil {
		t.Fatalf("A12: different sessions should overlap: %v", err)
	}
	if entries, err := os.ReadDir(barrier); err != nil || len(entries) != 2 {
		t.Fatalf("A12: both parallel turns should meet at the barrier: entries=%d err=%v", len(entries), err)
	}
}

func collectResults(t *testing.T, conn *websocket.Conn, ids ...string) {
	t.Helper()
	remaining := make(map[string]bool, len(ids))
	for _, id := range ids {
		remaining[id] = true
	}
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	for len(remaining) > 0 {
		_, data, err := conn.Read(ctx)
		if err != nil {
			t.Fatalf("waiting for turn results: %v", err)
		}
		var base struct {
			Type string `json:"type"`
			ID   string `json:"id"`
			Ok   *bool  `json:"ok"`
		}
		if err := json.Unmarshal(data, &base); err != nil {
			t.Fatal(err)
		}
		if base.Type == "result" && remaining[base.ID] {
			if base.Ok == nil || !*base.Ok {
				t.Fatalf("A12: turn %s failed: %s", base.ID, data)
			}
			delete(remaining, base.ID)
		}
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
