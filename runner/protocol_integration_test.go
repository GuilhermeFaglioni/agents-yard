package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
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
	base := t.TempDir()
	fake := filepath.Join(base, "claude")
	active := filepath.Join(base, "active")
	overlaps := filepath.Join(base, "overlaps")
	barrier := filepath.Join(base, "barrier")
	trace := filepath.Join(base, "trace")
	// GUI-69: o CLI falso é este mesmo binário de teste (TestA12FakeClaudeProcess), e não um script que
	// chama mkdir/ls/wc do sistema. No Ubuntu 26.04 do CI essas ferramentas são as do uutils (Rust) e o
	// mkdir 0.10 devolveu sucesso para os dois processos na mesma pasta: a trava nunca acusava sobreposição,
	// o A12 falhava sempre no CI e a metade "mesma sessão em série" passava sem provar nada. Em Go, a trava
	// é a chamada mkdir(2) do kernel (EEXIST), igual em qualquer máquina. O script abaixo só usa o exec do
	// próprio sh, sem ferramenta externa.
	// GUI-38 continua valendo: só turnos com a marca A12-SAME/A12-PARALLEL no prompt tocam na trava e no
	// encontro; o paralelismo é provado pelo encontro, não por um sleep.
	shim := "#!/bin/sh\nexec \"$A12_TEST_BINARY\" -test.run='^TestA12FakeClaudeProcess$' -test.count=1\n"
	if err := os.WriteFile(fake, []byte(shim), 0700); err != nil {
		t.Fatal(err)
	}
	binary, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLAUDE_BIN", fake)
	t.Setenv("RUNNER_HOME", filepath.Join(base, "home"))
	t.Setenv("A12_FAKE_CLAUDE", "1")
	t.Setenv("A12_TEST_BINARY", binary)
	t.Setenv("A12_FIXTURE", filepath.Join(mustGetwd(t), "testdata", "claude-2.1.323-success.jsonl"))
	t.Setenv("A12_ACTIVE_DIR", active)
	t.Setenv("A12_OVERLAP_LOG", overlaps)
	t.Setenv("A12_BARRIER_DIR", barrier)
	t.Setenv("A12_TRACE", trace)
	t.Cleanup(func() {
		if t.Failed() {
			data, _ := os.ReadFile(trace)
			t.Logf("A12: o que o CLI falso viu:\n%s", data)
		}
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
	// A sobreposição dos dois turnos já está garantida pelo encontro; exigir a marca de "overlap" aqui prova
	// que a trava enxerga sobreposição de verdade, e por isso a metade "mesma sessão" vale.
	if _, err := os.Stat(overlaps); err != nil {
		t.Fatalf("A12: different sessions should overlap: %v", err)
	}
	if entries, err := os.ReadDir(barrier); err != nil || len(entries) != 2 {
		t.Fatalf("A12: both parallel turns should meet at the barrier: entries=%d err=%v", len(entries), err)
	}
}

// TestA12FakeClaudeProcess é o CLI falso do A12 (GUI-69). Só age quando chamado pelo script do A12; numa
// execução normal do pacote volta na hora.
func TestA12FakeClaudeProcess(t *testing.T) {
	if os.Getenv("A12_FAKE_CLAUDE") != "1" || os.Getenv("A12_TEST_BINARY") == "" {
		return
	}
	os.Exit(runA12FakeClaude())
}

func runA12FakeClaude() int {
	input, err := io.ReadAll(os.Stdin)
	if err != nil {
		return 3
	}
	fixture, err := os.ReadFile(os.Getenv("A12_FIXTURE"))
	if err != nil {
		return 4
	}
	prompt := string(input)
	mode := ""
	switch {
	case strings.Contains(prompt, "A12-SAME"):
		mode = "same"
	case strings.Contains(prompt, "A12-PARALLEL"):
		mode = "parallel"
	}
	pid := os.Getpid()
	traceA12(fmt.Sprintf("pid=%d mode=%q", pid, mode))
	if mode != "" {
		active := os.Getenv("A12_ACTIVE_DIR")
		acquired := true
		if err := os.Mkdir(active, 0700); err != nil {
			acquired = false
			if !errors.Is(err, fs.ErrExist) {
				traceA12(fmt.Sprintf("pid=%d mkdir active: %v", pid, err))
				return 5
			}
			appendA12(os.Getenv("A12_OVERLAP_LOG"), "overlap\n")
		}
		traceA12(fmt.Sprintf("pid=%d acquired=%v", pid, acquired))
		if mode == "same" {
			time.Sleep(250 * time.Millisecond)
		} else {
			barrier := os.Getenv("A12_BARRIER_DIR")
			if err := os.MkdirAll(barrier, 0700); err != nil {
				return 6
			}
			appendA12(filepath.Join(barrier, strconv.Itoa(pid)), "")
			// Teto de 60 s só para não deixar processo órfão se o teste falhar; o tempo-limite real é o
			// do collectResults.
			for deadline := time.Now().Add(60 * time.Second); time.Now().Before(deadline); time.Sleep(10 * time.Millisecond) {
				if entries, err := os.ReadDir(barrier); err == nil && len(entries) >= 2 {
					break
				}
			}
			traceA12(fmt.Sprintf("pid=%d met the other turn", pid))
		}
		if acquired {
			_ = os.Remove(active)
		}
	}
	_, _ = os.Stdout.Write(fixture)
	_, _ = os.Stdout.Write([]byte("\n"))
	return 0
}

func appendA12(path, text string) {
	file, err := os.OpenFile(path, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0600)
	if err != nil {
		return
	}
	_, _ = file.WriteString(text)
	_ = file.Close()
}

func traceA12(line string) {
	appendA12(os.Getenv("A12_TRACE"), line+"\n")
}

func mustGetwd(t *testing.T) string {
	t.Helper()
	dir, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	return dir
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
