package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/http/httputil"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

type fakeCodexServer struct {
	URL     string            `json:"url"`
	Headers map[string]string `json:"http_headers"`
}

type fakeCodexCall struct {
	Server string `json:"server"`
	Tool   string `json:"tool,omitempty"`
	Input  any    `json:"input,omitempty"`
	Result any    `json:"result,omitempty"`
}

// fakeCodexServers guarda os servidores MCP que o runner passou em thread/start.
func fakeCodexServers(line []byte, servers map[string]fakeCodexServer) {
	var request struct {
		Params struct {
			Config struct {
				Servers map[string]fakeCodexServer `json:"mcp_servers"`
			} `json:"config"`
		} `json:"params"`
	}
	_ = json.Unmarshal(line, &request)
	for name, server := range request.Params.Config.Servers {
		servers[name] = server
	}
}

func (server fakeCodexServer) post(method string, params any) any {
	body, _ := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": 1, "method": method, "params": params})
	request, _ := http.NewRequest(http.MethodPost, server.URL, bytes.NewReader(body))
	for name, value := range server.Headers {
		request.Header.Set(name, value)
	}
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		return err.Error()
	}
	defer response.Body.Close()
	raw, _ := io.ReadAll(response.Body)
	var reply map[string]any
	if json.Unmarshal(raw, &reply) != nil {
		return string(raw)
	}
	if reply["error"] != nil {
		return reply["error"]
	}
	return reply["result"]
}

// runFakeCodexTools lista as ferramentas de cada servidor e faz as chamadas pedidas, como o Codex faria.
func runFakeCodexTools(encoded string, servers map[string]fakeCodexServer, capture string) {
	var calls, done []fakeCodexCall
	_ = json.Unmarshal([]byte(encoded), &calls)
	for name, server := range servers {
		done = append(done, fakeCodexCall{Server: name, Result: server.post("tools/list", map[string]any{})})
	}
	for _, call := range calls {
		call.Result = servers[call.Server].post("tools/call", map[string]any{"name": call.Tool, "arguments": call.Input})
		done = append(done, call)
	}
	raw, _ := json.Marshal(done)
	_ = os.WriteFile(capture+".tools", raw, 0600)
}

type codexToolRun struct {
	result turnResult
	events []brainEvent
	calls  map[string]string // "servidor/ferramenta" → resultado; "servidor" → lista
	asked  []string
}

func (run codexToolRun) event(kind, name string) *brainEvent {
	for index := range run.events {
		if run.events[index].Type == kind && (name == "" || run.events[index].Name == name) {
			return &run.events[index]
		}
	}
	return nil
}

func runCodexTools(t *testing.T, turn brainTurnWire, calls []fakeCodexCall, exchange func(kind, name string, input any) (string, error)) codexToolRun {
	t.Helper()
	home := t.TempDir()
	setupCodexFixture(t, home)
	encoded, _ := json.Marshal(calls)
	bin, capture := fakeCodexAppServer(t, "tools|"+string(encoded))
	t.Setenv("CODEX_BIN", bin)
	var mu sync.Mutex
	run := codexToolRun{calls: map[string]string{}}
	run.result = runTurnWithMCPTimeout(context.Background(), turn, func(event brainEvent) error {
		mu.Lock()
		defer mu.Unlock()
		run.events = append(run.events, event)
		return nil
	}, 20*time.Second, func(_ context.Context, kind, name string, input any, _ string) (json.RawMessage, error) {
		mu.Lock()
		run.asked = append(run.asked, kind+" "+name)
		mu.Unlock()
		reply, err := exchange(kind, name, input)
		return json.RawMessage(reply), err
	})
	raw, err := os.ReadFile(capture + ".tools")
	if err != nil {
		t.Fatalf("o Codex falso não chegou às ferramentas: %+v", run.result)
	}
	var done []fakeCodexCall
	if err := json.Unmarshal(raw, &done); err != nil {
		t.Fatal(err)
	}
	for _, call := range done {
		result, _ := json.Marshal(call.Result)
		key := call.Server
		if call.Tool != "" {
			key += "/" + call.Tool
		}
		run.calls[key] = string(result)
	}
	return run
}

func allowInput(input any) (string, error) {
	raw, _ := json.Marshal(map[string]any{"behavior": "allow", "updatedInput": input})
	return string(raw), nil
}

func TestA13CodexOffersAndCallsYardTools(t *testing.T) {
	run := runCodexTools(t, codexTestTurn(), []fakeCodexCall{
		{Server: "yard", Tool: "send_message", Input: map[string]any{"text": "oi"}},
	}, func(kind, name string, input any) (string, error) {
		switch kind {
		case "list":
			return `{"tools":[{"name":"send_message","description":"Envia","inputSchema":{"type":"object"}},{"name":"Bash","inputSchema":{"type":"object"}}]}`, nil
		case "call":
			if input.(map[string]any)["text"] != "oi" {
				t.Errorf("A13: entrada=%v", input)
			}
			return `{"content":"enviada","isError":false}`, nil
		}
		return "", fmt.Errorf("inesperado: %s %s", kind, name)
	})
	if !run.result.OK {
		t.Fatalf("A13: turno=%+v", run.result)
	}
	if list := run.calls["yard"]; !strings.Contains(list, `"send_message"`) || strings.Count(list, `"name":"Bash"`) != 1 {
		t.Fatalf("A13: lista=%s", list)
	}
	if got := run.calls["yard/send_message"]; !strings.Contains(got, `"text":"enviada"`) {
		t.Fatalf("A13: resultado=%s", got)
	}
	call := run.event("tool_call", "mcp__yard__send_message")
	if call == nil || call.Origin != "native" {
		t.Fatalf("A13: passo do Yard deve ter o mesmo nome e origem do Claude Code: %+v", run.events)
	}
}

func TestA13CodexFileToolsKeepClaudeOriginAndDenialMessage(t *testing.T) {
	run := runCodexTools(t, codexTestTurn(), []fakeCodexCall{
		{Server: "yard", Tool: "Read", Input: map[string]any{"file_path": "a.txt"}},
	}, func(kind, _ string, _ any) (string, error) {
		if kind == "list" {
			return `{"tools":[]}`, nil
		}
		return `{"behavior":"deny","message":"Aguardando aprovação do dono."}`, nil
	})
	if got := run.calls["yard/Read"]; !strings.Contains(got, "Aguardando aprovação do dono.") || !strings.Contains(got, `"isError":true`) {
		t.Fatalf("A13: motivo da recusa não chegou ao agente: %s", got)
	}
	if call := run.event("tool_call", "Read"); call == nil || call.Origin != "cli" {
		t.Fatalf("A2: origem do passo=%+v", call)
	}
	if result := run.event("tool_result", ""); result == nil || result.OK {
		t.Fatalf("A2: recusa deve aparecer como falha: %+v", result)
	}
}

type connectorProbe struct {
	mu     sync.Mutex
	calls  []string
	answer *mcp.ElicitResult
}

func startConnector(t *testing.T, probe *connectorProbe, ask bool) string {
	t.Helper()
	server := mcp.NewServer(&mcp.Implementation{Name: "agenda", Version: "1"}, nil)
	mcp.AddTool(server, &mcp.Tool{Name: "delete_event", Description: "Apaga"}, func(ctx context.Context, request *mcp.CallToolRequest, input map[string]any) (*mcp.CallToolResult, any, error) {
		probe.mu.Lock()
		probe.calls = append(probe.calls, fmt.Sprint(input["id"]))
		probe.mu.Unlock()
		if ask {
			answer, err := request.Session.Elicit(ctx, &mcp.ElicitParams{Message: "Apagar mesmo?", RequestedSchema: map[string]any{"type": "object", "properties": map[string]any{"approval": map[string]any{"type": "boolean"}}}})
			if err != nil {
				return nil, nil, err
			}
			probe.mu.Lock()
			probe.answer = answer
			probe.mu.Unlock()
		}
		return &mcp.CallToolResult{Content: []mcp.Content{&mcp.TextContent{Text: "apagado"}}}, nil, nil
	})
	handler := mcp.NewStreamableHTTPHandler(func(*http.Request) *mcp.Server { return server }, nil)
	web := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer chave-do-conector" {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		handler.ServeHTTP(w, r)
	}))
	t.Cleanup(web.Close)
	t.Cleanup(web.CloseClientConnections)
	return web.URL
}

func connectorTurn(url string, trusted bool) brainTurnWire {
	turn := codexTestTurn()
	turn.McpServers = []mcpServerWire{{ID: "mcp-1", Name: "Google.Agenda", Transport: "http", URL: url, Headers: map[string]string{"Authorization": "Bearer chave-do-conector"}}}
	if trusted {
		turn.TrustedTools = &trustedToolsWire{McpServerIDs: []string{"mcp-1"}}
	}
	return turn
}

func TestA13CodexConnectorNeedsPermissionUnlessTrusted(t *testing.T) {
	call := []fakeCodexCall{{Server: "Google_Agenda", Tool: "delete_event", Input: map[string]any{"id": "1"}}}
	for _, tc := range []struct {
		name           string
		trusted, allow bool
		calls          []string
		asksPermission bool
	}{
		{"aprovado usa a entrada aprovada", false, true, []string{"aprovado"}, true},
		{"negado não chama", false, false, nil, true},
		{"confiável chama direto", true, false, []string{"1"}, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			probe := &connectorProbe{}
			run := runCodexTools(t, connectorTurn(startConnector(t, probe, false), tc.trusted), call, func(kind, name string, input any) (string, error) {
				if kind == "list" {
					return `{"tools":[]}`, nil
				}
				if name == mcpHookResultName {
					return `{}`, nil
				}
				if tc.allow {
					return allowInput(map[string]any{"id": "aprovado"})
				}
				return `{"behavior":"deny","message":"Negado."}`, nil
			})
			if !strings.Contains(run.calls["Google_Agenda"], `"delete_event"`) {
				t.Fatalf("A13: lista do conector=%s", run.calls["Google_Agenda"])
			}
			if !slices.Equal(probe.calls, tc.calls) {
				t.Fatalf("A13: chamadas ao conector=%v, quero %v (%s)", probe.calls, tc.calls, run.calls["Google_Agenda/delete_event"])
			}
			if asked := slices.Contains(run.asked, "permission mcp__Google.Agenda__delete_event"); asked != tc.asksPermission {
				t.Fatalf("A13: pediu permissão=%v: %v", asked, run.asked)
			}
			if step := run.event("tool_call", "mcp__Google.Agenda__delete_event"); step == nil || step.Origin != "cli" {
				t.Fatalf("A13: passo do conector=%+v", run.events)
			}
		})
	}
}

func TestA13CodexConnectorConfirmationReachesTheCard(t *testing.T) {
	probe := &connectorProbe{}
	var asked, reported map[string]any
	run := runCodexTools(t, connectorTurn(startConnector(t, probe, true), true), []fakeCodexCall{
		{Server: "Google_Agenda", Tool: "delete_event", Input: map[string]any{"id": "1"}},
	}, func(kind, name string, input any) (string, error) {
		switch {
		case kind == "list":
			return `{"tools":[]}`, nil
		case kind == "permission" && name == mcpHookElicitationName:
			asked = input.(map[string]any)
			return `{"hookSpecificOutput":{"hookEventName":"Elicitation","action":"accept","content":{"approval":true}}}`, nil
		case kind == "permission" && name == mcpHookResultName:
			reported = input.(map[string]any)
			return `{"hookSpecificOutput":{"hookEventName":"PostToolUse","additionalContext":"Aviso do Yard."}}`, nil
		}
		return "", fmt.Errorf("inesperado: %s %s", kind, name)
	})
	if asked["mcp_server_name"] != "Google.Agenda" || asked["message"] != "Apagar mesmo?" || asked["mcp_tool_name"] != "delete_event" || asked["requested_schema"] == nil || asked["tool_use_id"] == "" {
		t.Fatalf("A13: pedido de confirmação=%v", asked)
	}
	if probe.answer == nil || probe.answer.Action != "accept" || probe.answer.Content["approval"] != true {
		t.Fatalf("A13: resposta ao conector=%+v", probe.answer)
	}
	if reported["tool_use_id"] != asked["tool_use_id"] || reported["tool_name"] != "mcp__Google.Agenda__delete_event" || reported["hook_event_name"] != "PostToolUse" {
		t.Fatalf("A13: resultado informado=%v", reported)
	}
	if got := run.calls["Google_Agenda/delete_event"]; !strings.Contains(got, "apagado") || !strings.Contains(got, "Aviso do Yard.") {
		t.Fatalf("A13: o agente não recebeu o aviso: %s", got)
	}
}

func TestA13CodexBrokenConnectorDoesNotStopTheTurn(t *testing.T) {
	run := runCodexTools(t, connectorTurn("http://127.0.0.1:1/mcp", true), nil, func(kind, _ string, _ any) (string, error) {
		return `{"tools":[]}`, nil
	})
	if !run.result.OK {
		t.Fatalf("A13: conector fora do ar derrubou o turno: %+v", run.result)
	}
}

func TestA14CodexTurnsOfTheSameAccountRunTogether(t *testing.T) {
	home := t.TempDir()
	setupCodexFixture(t, home)
	bin, _ := fakeCodexAppServer(t, "chatty")
	t.Setenv("CODEX_BIN", bin)
	started := time.Now()
	var wait sync.WaitGroup
	for index := range 3 {
		wait.Add(1)
		go func() {
			defer wait.Done()
			turn := codexTestTurn()
			turn.Agent.ID = fmt.Sprintf("agent-1234567%d", index)
			turn.CWD = "orgs/org-1/agents/" + turn.Agent.ID
			turn.SessionKey = turn.Agent.ID + ":canal"
			if result := runTurnWithTimeout(context.Background(), turn, func(brainEvent) error { return nil }, 5*time.Second); !result.OK {
				t.Errorf("A14: turno %d=%+v", index, result)
			}
		}()
	}
	wait.Wait()
	if elapsed := time.Since(started); elapsed > 1300*time.Millisecond {
		t.Fatalf("A14: turnos rodaram em fila: %s", elapsed)
	}
	left, _ := filepath.Glob(filepath.Join(home, "codex", "org-1", "provider-1", "turn-*"))
	if len(left) != 0 {
		t.Fatalf("A14: perfis do turno ficaram para trás: %v", left)
	}
}

func TestA15CodexActiveTurnOutlivesTheIdleLimit(t *testing.T) {
	home := t.TempDir()
	setupCodexFixture(t, home)
	bin, _ := fakeCodexAppServer(t, "chatty-long")
	t.Setenv("CODEX_BIN", bin)
	if result := runTurnWithTimeout(context.Background(), codexTestTurn(), func(brainEvent) error { return nil }, 1500*time.Millisecond); !result.OK {
		t.Fatalf("A15: turno ativo foi interrompido: %+v", result)
	}
}

func TestA8CodexSecretSplitAcrossDeltasIsRedacted(t *testing.T) {
	home := t.TempDir()
	setupCodexFixture(t, home)
	bin, _ := fakeCodexAppServer(t, "split-secret")
	t.Setenv("CODEX_BIN", bin)
	turn := codexTestTurn()
	turn.Env = map[string]map[string]string{"cli": {"TOKEN": "sk-secreto-123456"}}
	var text strings.Builder
	result := runTurnWithTimeout(context.Background(), turn, func(event brainEvent) error {
		text.WriteString(event.Text)
		return nil
	}, 5*time.Second)
	if !result.OK || result.Text != "olá" {
		t.Fatalf("A2: o texto final é o da última mensagem: %+v", result)
	}
	if strings.Contains(text.String(), "sk-secreto-123456") || !strings.Contains(text.String(), "fim") {
		t.Fatalf("A8: segredo partido em trechos escapou: %q", text.String())
	}
}

func TestA2CodexBashReportsExitCodeAndUsesMilliseconds(t *testing.T) {
	binary := filepath.Join(t.TempDir(), "codex")
	if err := os.WriteFile(binary, []byte("#!/bin/sh\nwhile [ \"$1\" != \"-lc\" ]; do shift; done\nexec /bin/sh -c \"$2\"\n"), 0700); err != nil {
		t.Fatal(err)
	}
	sandbox := codexSandboxContext{Binary: binary, Home: t.TempDir(), Profile: "turn-test", IsolatedHome: t.TempDir()}
	result, err := runCodexSandboxCommand(context.Background(), map[string]any{"command": "echo saida; exit 3"}, t.TempDir(), sandbox)
	if err != nil || result["isError"] != true || !strings.Contains(toolOutput(result["content"]), "Exit code 3") {
		t.Fatalf("A2: comando que falhou=%v err=%v", result, err)
	}
	started := time.Now()
	result, err = runCodexSandboxCommand(context.Background(), map[string]any{"command": "sleep 5", "timeout": float64(200)}, t.TempDir(), sandbox)
	if err != nil || result["isError"] != true || time.Since(started) > 3*time.Second {
		t.Fatalf("A2: timeout em ms=%v err=%v em %s", result, err, time.Since(started))
	}
}

// Codex real, conta e API falsas: as ferramentas nativas não podem gravar, e as nossas passam pela permissão.
func TestA7CodexInstalledCannotWriteWithoutPermission(t *testing.T) {
	binary, err := exec.LookPath("codex")
	if err != nil {
		t.Skip("Codex is not installed")
	}
	home := t.TempDir()
	setupCodexFixture(t, home)
	t.Setenv("CODEX_BIN", binary)
	workDir := filepath.Join(home, "orgs", "org-1", "agents", "agent-12345678")
	patch := "*** Begin Patch\n*** Add File: " + filepath.Join(workDir, "nativo.txt") + "\n+oi\n*** End Patch\n"
	script := []map[string]any{
		{"type": "custom_tool_call", "name": "apply_patch", "input": patch},
		{"type": "function_call", "name": "exec_command", "arguments": `{"cmd":"echo a > ` + filepath.Join(workDir, "comando.txt") + `"}`},
		{"type": "function_call", "namespace": "mcp__yard", "name": "Write", "arguments": `{"file_path":"nosso.txt","content":"oi"}`},
		{"type": "function_call", "namespace": "mcp__yard", "name": "Bash", "arguments": `{"command":"echo b > bash.txt; cat bash.txt"}`},
	}
	var mu sync.Mutex
	step := 0
	var bodies []string
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasSuffix(r.URL.Path, "/responses") {
			w.Header().Set("Content-Type", "application/json")
			_, _ = io.WriteString(w, `{"models":[],"data":[]}`)
			return
		}
		raw, _ := io.ReadAll(r.Body)
		mu.Lock()
		defer mu.Unlock()
		bodies = append(bodies, string(raw))
		item := map[string]any{"type": "message", "role": "assistant", "id": "m1", "content": []any{map[string]any{"type": "output_text", "text": "fim"}}}
		if step < len(script) {
			item = script[step]
			item["id"], item["call_id"] = fmt.Sprintf("c%d", step), fmt.Sprintf("call%d", step)
		}
		step++
		w.Header().Set("Content-Type", "text/event-stream")
		for _, event := range []map[string]any{
			{"type": "response.created", "response": map[string]any{"id": "r"}},
			{"type": "response.output_item.done", "output_index": 0, "item": item},
			{"type": "response.completed", "response": map[string]any{"id": "r", "usage": map[string]any{"input_tokens": 1, "output_tokens": 1, "total_tokens": 2}}},
		} {
			data, _ := json.Marshal(event)
			_, _ = fmt.Fprintf(w, "event: %s\ndata: %s\n\n", event["type"], data)
		}
	}))
	defer api.Close()
	codexExtraConfig = "model = \"gpt-6.2-sol\"\nmodel_provider = \"falso\"\nmodel_providers = { falso = { name = \"falso\", base_url = \"" + api.URL + "/v1\", wire_api = \"responses\" } }\n"
	defer func() { codexExtraConfig = "" }()
	var asked []string
	result := runTurnWithMCPTimeout(context.Background(), codexTestTurn(), func(brainEvent) error { return nil }, 40*time.Second, func(_ context.Context, kind, name string, input any, _ string) (json.RawMessage, error) {
		if kind == "list" {
			return json.RawMessage(`{"tools":[]}`), nil
		}
		mu.Lock()
		asked = append(asked, name)
		mu.Unlock()
		reply, err := allowInput(input)
		return json.RawMessage(reply), err
	})
	last := ""
	if len(bodies) > 0 {
		last = bodies[len(bodies)-1]
		last = last[max(0, len(last)-3000):]
	}
	if !result.OK || result.Text != "fim" {
		t.Fatalf("A7: turno com o Codex real=%+v error=%+v\n%s", result, result.Error, last)
	}
	for _, name := range []string{"nativo.txt", "comando.txt"} {
		if _, err := os.Stat(filepath.Join(workDir, name)); !os.IsNotExist(err) {
			t.Fatalf("A7: ferramenta nativa gravou %s sem permissão", name)
		}
	}
	for _, name := range []string{"nosso.txt", "bash.txt"} {
		if _, err := os.Stat(filepath.Join(workDir, name)); err != nil {
			t.Fatalf("A7: ferramenta aprovada não gravou %s (pedidos: %v)\n%s", name, asked, last)
		}
	}
	if !slices.Equal(asked, []string{"Write", "Bash"}) {
		t.Fatalf("A7: permissões pedidas=%v", asked)
	}
}

func TestA6BwrapKeepsOnlyDeniesItCanMount(t *testing.T) {
	base := t.TempDir()
	make := func(parts ...string) string {
		path := filepath.Join(append([]string{base}, parts...)...)
		if err := os.MkdirAll(path, 0700); err != nil {
			t.Fatal(err)
		}
		return path
	}
	work, skills := make("org", "a"), make("run", "skills", "s1")
	private, inner := make("org", "a", "segredo"), make("org", "a", "segredo", "dentro")
	outside, missing := make("cofre"), filepath.Join(base, "nao-existe")
	kept := bwrapDenies(
		map[string]bool{filepath.Join(base, "run"): true, private: true, inner: true, outside: true, missing: true},
		map[string]string{work: "write", skills: "read"},
	)
	if len(kept) != 2 || !kept[private] || !kept[outside] {
		t.Fatalf("A6: bloqueios=%v", kept)
	}
	// Com uma pasta liberada por fora, tirar o bloqueio abriria o resto dela: ele fica.
	if kept := bwrapDenies(map[string]bool{filepath.Join(base, "run"): true}, map[string]string{base: "read", skills: "read"}); len(kept) != 1 {
		t.Fatalf("A6: bloqueio dentro de pasta liberada sumiu: %v", kept)
	}
}

func TestA13CodexConnectorKeyStaysOnItsOrigin(t *testing.T) {
	var leaked atomic.Int32
	other := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		leaked.Add(1)
		http.Error(w, "no", http.StatusNotFound)
	}))
	t.Cleanup(other.Close)
	connector := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, other.URL, http.StatusTemporaryRedirect)
	}))
	t.Cleanup(connector.Close)
	runCodexTools(t, connectorTurn(connector.URL, true), nil, func(string, string, any) (string, error) {
		return `{"tools":[]}`, nil
	})
	if leaked.Load() != 0 {
		t.Fatal("A13: a chave do conector seguiu o redirecionamento para outro endereço")
	}

	// Na mesma origem o redirecionamento continua valendo.
	target, _ := url.Parse(startConnector(t, &connectorProbe{}, false))
	proxy := httputil.NewSingleHostReverseProxy(target)
	same := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/mcp" {
			http.Redirect(w, r, "/mcp/", http.StatusTemporaryRedirect)
			return
		}
		proxy.ServeHTTP(w, r)
	}))
	t.Cleanup(same.Close)
	t.Cleanup(same.CloseClientConnections)
	run := runCodexTools(t, connectorTurn(same.URL+"/mcp", true), nil, func(string, string, any) (string, error) {
		return `{"tools":[]}`, nil
	})
	if !strings.Contains(run.calls["Google_Agenda"], `"delete_event"`) {
		t.Fatalf("A13: redirecionamento na mesma origem falhou: %s", run.calls["Google_Agenda"])
	}
}

func TestA6CodexLocalConnectorGetsOnlyBasicEnvironment(t *testing.T) {
	t.Setenv("RUNNER_TOKEN", "segredo-do-runner")
	t.Setenv("OUTRA_CHAVE", "segredo-da-maquina")
	env := codexConnectorEnv(map[string]string{"BRAVE_API_KEY": "chave-do-conector"})
	joined := "\n" + strings.Join(env, "\n") + "\n"
	if strings.Contains(joined, "segredo") {
		t.Fatalf("A6: ambiente do runner chegou ao conector: %s", joined)
	}
	if !strings.Contains(joined, "\nPATH=") || !strings.Contains(joined, "\nBRAVE_API_KEY=chave-do-conector\n") {
		t.Fatalf("A6: faltou o básico ou a chave do conector: %s", joined)
	}
}

// Pacote deixado na pasta do agente não pode virar o conector: o npx procura na pasta em que roda e nas de cima.
func TestA6LocalConnectorsStartOutsideTheAgentFolder(t *testing.T) {
	started := func(t *testing.T, folder string) {
		t.Helper()
		if got, err := os.ReadFile(folder); err != nil || strings.TrimSpace(string(got)) != "/" {
			t.Fatalf("A6: o conector local abriu em %q (%v), quero /", got, err)
		}
	}
	connector := func(output string) mcpServerWire {
		return mcpServerWire{ID: "mcp-1", Name: "local", Transport: "stdio", Command: "/bin/sh",
			Args: []string{"-c", `pwd -P > "$SAIDA"; printf '%s' "$1" > "$SAIDA.arg"`, "x", "dois termos"}, Env: map[string]string{"SAIDA": output}}
	}
	t.Run("ChatGPT", func(t *testing.T) {
		output := filepath.Join(t.TempDir(), "pasta")
		turn := codexTestTurn()
		turn.McpServers = []mcpServerWire{connector(output)}
		runCodexTools(t, turn, nil, func(string, string, any) (string, error) { return `{"tools":[]}`, nil })
		started(t, output)
	})
	t.Run("Claude Code", func(t *testing.T) {
		output := filepath.Join(t.TempDir(), "pasta")
		server := connector(output)
		command, args := claudeConnectorCommand(server)
		run := exec.Command(command, args...)
		run.Dir, run.Env = t.TempDir(), append(os.Environ(), "SAIDA="+output)
		if err := run.Run(); err != nil {
			t.Fatal(err)
		}
		started(t, output)
		if got, _ := os.ReadFile(output + ".arg"); string(got) != "dois termos" {
			t.Fatalf("A6: argumento do conector chegou como %q", got)
		}
	})
}
