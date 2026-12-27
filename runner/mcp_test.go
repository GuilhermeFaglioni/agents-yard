package main

import (
	"context"
	"encoding/json"
	"errors"
	"github.com/coder/websocket"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestA2A3A4LocalBridgeAuthenticatesAndForwardsPermissionAndTools(t *testing.T) {
	var calls []string
	var permissionInput any
	bridge, err := startLocalMCP(func(kind, name string, input any) (json.RawMessage, error) {
		calls = append(calls, kind+":"+name)
		switch kind {
		case "list":
			return json.RawMessage(`{"tools":[{"name":"ask_user","description":"Ask","inputSchema":{"type":"object"}},{"name":"update_memory","description":"Remember this for future turns","inputSchema":{"type":"object"}}]}`), nil
		case "permission":
			permissionInput = input
			return json.RawMessage(`{"behavior":"allow","updatedInput":{"command":"pwd"}}`), nil
		default:
			return json.RawMessage(`{"content":[{"type":"text","text":"answer"}],"isError":false}`), nil
		}
	})
	if err != nil {
		t.Fatal(err)
	}
	defer bridge.close()
	post := func(auth, body string) (int, map[string]any) {
		req, _ := http.NewRequest("POST", "http://"+bridge.listener.Addr().String()+"/mcp", strings.NewReader(body))
		if auth != "" {
			req.Header.Set("Authorization", auth)
		}
		resp, e := http.DefaultClient.Do(req)
		if e != nil {
			t.Fatal(e)
		}
		defer resp.Body.Close()
		var value map[string]any
		_ = json.NewDecoder(resp.Body).Decode(&value)
		return resp.StatusCode, value
	}
	if code, _ := post("", "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"tools/list\"}"); code != 401 {
		t.Fatalf("A4: missing bearer status=%d", code)
	}
	if code, _ := post("Bearer wrong", "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"tools/list\"}"); code != 401 {
		t.Fatalf("A4: invalid bearer status=%d", code)
	}
	if len(calls) != 0 {
		t.Fatalf("A4: unauthorized request forwarded: %v", calls)
	}
	auth := "Bearer " + bridge.secret
	if code, body := post(auth, "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"tools/list\"}"); code != 200 || !strings.Contains(string(mustJSON(body)), "ask_user") || !strings.Contains(string(mustJSON(body)), "update_memory") {
		t.Fatalf("A3: tools/list response=%d %v", code, body)
	}
	if code, body := post(auth, "{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"tools/call\",\"params\":{\"name\":\"permission\",\"arguments\":{\"tool_name\":\"Bash\",\"input\":{\"command\":\"pwd\"}}}}"); code != 200 || !strings.Contains(string(mustJSON(body)), `"text":"{\"behavior\":\"allow\"`) {
		t.Fatalf("A2: permission response=%d %v", code, body)
	}
	if code, body := post(auth, "{\"jsonrpc\":\"2.0\",\"id\":3,\"method\":\"tools/call\",\"params\":{\"name\":\"ask_user\",\"arguments\":{\"question\":\"continue?\"}}}"); code != 200 || !strings.Contains(string(mustJSON(body)), "answer") {
		t.Fatalf("A3: tool call response=%d %v", code, body)
	}
	// Contrato §6: permission chega com name = ferramenta do CLI e input = a entrada dela (desembrulhada).
	if in, _ := permissionInput.(map[string]any); in == nil || in["tool_name"] != nil || in["command"] == nil {
		t.Errorf("A2: permission input must be the tool input, got %#v", permissionInput)
	}
	if strings.Join(calls, ",") != "list:,permission:Bash,call:ask_user" {
		t.Fatalf("A2/A3: forwarding sequence=%v", calls)
	}
}

func TestA6BridgeCloseRemovesConfigAndClosesPort(t *testing.T) {
	bridge, err := startLocalMCP(func(string, string, any) (json.RawMessage, error) { return json.RawMessage(`{}`), nil })
	if err != nil {
		t.Fatal(err)
	}
	path := bridge.configPath
	bridge.close()
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatalf("A6: config file remains: %v", err)
	}
	// GUI-38: discar o endereço antigo oscilava, porque outro teste pode reabrir a mesma porta efêmera.
	// O listener da própria ponte fechado basta: Accept volta na hora com net.ErrClosed. O prazo "agora"
	// só evita travar se close() deixasse o listener aberto (aí Accept volta com timeout e o teste falha).
	if tcp, ok := bridge.listener.(*net.TCPListener); ok {
		_ = tcp.SetDeadline(time.Now())
	}
	if conn, err := bridge.listener.Accept(); !errors.Is(err, net.ErrClosed) {
		if conn != nil {
			conn.Close()
		}
		t.Fatalf("A6: bridge listener still open: %v", err)
	}
}

func TestA1MCPConfigUsesPrivateHTTPBearerAndIsRemoved(t *testing.T) {
	bridge, err := startLocalMCP(func(string, string, any) (json.RawMessage, error) { return json.RawMessage(`{}`), nil })
	if err != nil {
		t.Fatal(err)
	}
	path := bridge.configPath
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0600 {
		t.Fatalf("A1: config permissions=%o", info.Mode().Perm())
	}
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(data), `"type":"http"`) || !strings.Contains(string(data), "127.0.0.1") || !strings.Contains(string(data), "Bearer "+bridge.secret) {
		t.Fatalf("A1: unexpected MCP config: %s", data)
	}
	bridge.close()
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatalf("A1: MCP config not removed: %v", err)
	}
	configDir, _ := filepath.EvalSymlinks(filepath.Dir(path))
	tempDir, _ := filepath.EvalSymlinks(os.TempDir())
	if configDir != tempDir {
		t.Fatalf("A1: config not temporary: %s", path)
	}
}

func TestMCPServerNamesCannotInjectAllowedToolsOrCollideWithYard(t *testing.T) {
	for _, name := range []string{"api,Bash", "api__admin", "yard", "api_admin"} {
		if _, err := startLocalMCP(func(string, string, any) (json.RawMessage, error) { return json.RawMessage(`{}`), nil }, []mcpServerWire{{ID: "id", Name: name, Transport: "http"}}); err == nil {
			t.Errorf("unsafe MCP server name accepted: %q", name)
		}
	}
	bridge, err := startLocalMCP(func(string, string, any) (json.RawMessage, error) { return json.RawMessage(`{}`), nil }, []mcpServerWire{{ID: "id", Name: "api-admin", Transport: "http"}})
	if err != nil {
		t.Fatalf("safe MCP server name rejected: %v", err)
	}
	bridge.close()
}

func TestA7MCPCallTimesOutAndClosedSocketFails(t *testing.T) {
	accepted := make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := websocket.Accept(w, r, nil)
		if err != nil {
			return
		}
		defer conn.Close(websocket.StatusNormalClosure, "done")
		_, _, _ = conn.Read(r.Context())
		close(accepted)
	}))
	defer server.Close()
	ctx := context.Background()
	conn, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(server.URL, "http"), nil)
	if err != nil {
		t.Fatal(err)
	}
	manager := newTurnManager(ctx, &protocolWriter{conn: conn})
	done := make(chan error, 1)
	go func() {
		_, err := manager.callMCPWithTimeout(ctx, "turn", "token", "list", "", nil, "/tmp/work", 20*time.Millisecond)
		done <- err
	}()
	select {
	case <-accepted:
	case <-time.After(time.Second):
		t.Fatal("A7: server did not receive MCP call")
	}
	if err := <-done; err == nil || !strings.Contains(err.Error(), "timed out") {
		t.Fatalf("A7: expected timeout error, got %v", err)
	}
	manager.close()
	conn.Close(websocket.StatusNormalClosure, "done")
	if _, err := manager.callMCPWithTimeout(context.Background(), "turn", "token", "list", "", nil, "/tmp/work", time.Second); err == nil || !strings.Contains(err.Error(), "socket closed") {
		t.Fatalf("A7: closed socket should fail immediately, got %v", err)
	}
}

func TestA3MCPCallSendsTurnContextAndReceivesResult(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := websocket.Accept(w, r, nil)
		if err != nil {
			t.Error(err)
			return
		}
		defer conn.Close(websocket.StatusNormalClosure, "done")
		_, data, err := conn.Read(r.Context())
		if err != nil {
			t.Error(err)
			return
		}
		var call mcpCallFrame
		if err := json.Unmarshal(data, &call); err != nil {
			t.Error(err)
			return
		}
		if call.Type != "mcp.call" || call.TurnID != "turn-id" || call.ToolToken != "turn-token" || call.Kind != "call" || call.Name != "ask_user" || call.Workdir != "/tmp/agent" || call.Home == "" {
			t.Errorf("A3: incomplete MCP request: %+v", call)
		}
		response, _ := json.Marshal(mcpResultFrame{Type: "mcp.result", ID: call.ID, OK: true, Result: json.RawMessage(`{"content":[{"type":"text","text":"answer"}],"isError":false}`)})
		if err := conn.Write(r.Context(), websocket.MessageText, response); err != nil {
			t.Error(err)
		}
	}))
	defer server.Close()
	conn, _, err := websocket.Dial(context.Background(), "ws"+strings.TrimPrefix(server.URL, "http"), nil)
	if err != nil {
		t.Fatal(err)
	}
	manager := newTurnManager(context.Background(), &protocolWriter{conn: conn})
	type callResult struct {
		data json.RawMessage
		err  error
	}
	done := make(chan callResult, 1)
	go func() {
		data, err := manager.callMCPWithTimeout(context.Background(), "turn-id", "turn-token", "call", "ask_user", map[string]string{"question": "hello"}, "/tmp/agent", time.Second)
		done <- callResult{data, err}
	}()
	_, wire, err := conn.Read(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	var response mcpResultFrame
	if err := json.Unmarshal(wire, &response); err != nil {
		t.Fatal(err)
	}
	manager.resolveMCP(response)
	returned := <-done
	result := returned.data
	err = returned.err
	if err != nil || !strings.Contains(string(result), "answer") {
		t.Fatalf("A3: expected forwarded response, got %s, %v", result, err)
	}
	manager.close()
	_ = conn.Close(websocket.StatusNormalClosure, "done")
}

func TestA9RealClaudePermissionMCPFixtureIsRedacted(t *testing.T) {
	data, err := os.ReadFile(filepath.Join("testdata", "claude-2.1.323-bash-permission-mcp.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(strings.TrimSpace(string(data)), "\n")
	if len(lines) != 2 {
		t.Fatalf("A9: expected captured request and response, got %d lines", len(lines))
	}
	var request struct {
		Method string `json:"method"`
		Params struct {
			Name      string `json:"name"`
			Arguments struct {
				Tool string `json:"tool_name"`
				ID   string `json:"tool_use_id"`
			} `json:"arguments"`
		} `json:"params"`
	}
	if err := json.Unmarshal([]byte(lines[0]), &request); err != nil {
		t.Fatal(err)
	}
	if request.Method != "tools/call" || request.Params.Name != "permission" || request.Params.Arguments.Tool != "Bash" || request.Params.Arguments.ID != "toolu_fixture" {
		t.Fatalf("A9: captured permission request differs: %+v", request)
	}
	if strings.Contains(string(data), "/var/") || strings.Contains(string(data), "0c09dbe99") {
		t.Fatal("A9: fixture contains unredacted local paths or session id")
	}
}

func TestA1RegisteredMCPServersAreMergedWithYardBridge(t *testing.T) {
	server, err := startLocalMCP(func(string, string, any) (json.RawMessage, error) { return json.RawMessage(`{}`), nil }, []mcpServerWire{
		{ID: "http-1", Name: "private-api", Transport: "http", URL: "https://mcp.example.test", Headers: map[string]string{"Authorization": "secret"}},
		{ID: "stdio-1", Name: "local-api", Transport: "stdio", Command: "local-server", Args: []string{"--stdio"}, Env: map[string]string{"TOKEN": "private"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	defer server.close()
	data, err := os.ReadFile(server.configPath)
	if err != nil {
		t.Fatal(err)
	}
	var config struct {
		MCPServers map[string]map[string]any `json:"mcpServers"`
	}
	if err := json.Unmarshal(data, &config); err != nil {
		t.Fatal(err)
	}
	if len(config.MCPServers) != 3 || config.MCPServers["yard"] == nil || config.MCPServers["private-api"] == nil || config.MCPServers["local-api"] == nil {
		t.Fatalf("registered MCPs were not merged: %s", data)
	}
	info, err := os.Stat(server.configPath)
	if err != nil || info.Mode().Perm() != 0600 {
		t.Fatalf("MCP config permissions are not 0600: %v %v", info, err)
	}
}

// A6/A7 (R7, R11): o servidor reconhece o hook autenticado pelo id do quadro, que o agente não controla.
func TestA7AuthenticatedHookCallIDIsNotModelControlled(t *testing.T) {
	if id := mcpCallID("turn-1", "permission", "mcp__yard__elicitation", 7); id != "hook:turn-1-7" {
		t.Fatalf("A7: id do hook: %q", id)
	}
	if id := mcpCallID("turn-1", "permission", "mcp__yard__elicitation_result", 8); id != "hook:turn-1-8" {
		t.Fatalf("A7: id do resultado: %q", id)
	}
	for _, call := range [][2]string{{"permission", "Bash"}, {"call", "mcp__yard__elicitation"}, {"list", ""}} {
		if id := mcpCallID("turn-1", call[0], call[1], 9); id != "turn-1-9" {
			t.Fatalf("A7: chamada comum recebeu id de hook: %q", id)
		}
	}
}
