package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"os"
	"testing"
)

func mustMkdirAll(t *testing.T, p string) {
	t.Helper()
	if err := os.MkdirAll(p, 0o700); err != nil {
		t.Fatal(err)
	}
}
func mustWrite(t *testing.T, p, c string) {
	t.Helper()
	if err := os.WriteFile(p, []byte(c), 0o600); err != nil {
		t.Fatal(err)
	}
}
func fileExists(p string) bool { _, err := os.Stat(p); return err == nil }

func callBridge(t *testing.T, b *localMCP, payload string) map[string]any {
	t.Helper()
	req, _ := http.NewRequest("POST", "http://"+b.listener.Addr().String()+"/mcp", bytes.NewBufferString(payload))
	req.Header.Set("Authorization", "Bearer "+b.secret)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var out map[string]any
	_ = json.NewDecoder(resp.Body).Decode(&out)
	return out
}

func TestMCPContentBlocks(t *testing.T) {
	b, err := startLocalMCP(func(kind, name string, input any) (json.RawMessage, error) {
		switch name {
		case "blocks":
			return json.RawMessage(`{"content":[{"type":"text","text":"oi"},{"type":"image","data":"QUJD","mimeType":"image/jpeg"}],"isError":false}`), nil
		default:
			return json.RawMessage(`{"content":"texto puro"}`), nil
		}
	})
	if err != nil {
		t.Fatal(err)
	}
	defer b.close()
	out := callBridge(t, b, `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"blocks","arguments":{}}}`)
	content := out["result"].(map[string]any)["content"].([]any)
	if len(content) != 2 || content[1].(map[string]any)["type"] != "image" || content[1].(map[string]any)["mimeType"] != "image/jpeg" {
		t.Fatalf("lista de blocos deve passar intacta: %v", content)
	}
	out = callBridge(t, b, `{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"plain","arguments":{}}}`)
	content = out["result"].(map[string]any)["content"].([]any)
	if len(content) != 1 || content[0].(map[string]any)["text"] != "texto puro" {
		t.Fatalf("string continua virando bloco de texto: %v", content)
	}
}

func TestMCPContentBlocksRejectsUnknownBlockType(t *testing.T) {
	b, _ := startLocalMCP(func(kind, name string, input any) (json.RawMessage, error) {
		return json.RawMessage(`{"content":[{"type":"resource","uri":"file:///etc/passwd"}]}`), nil
	})
	defer b.close()
	out := callBridge(t, b, `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"x","arguments":{}}}`)
	content := out["result"].(map[string]any)["content"].([]any)
	for _, c := range content {
		if c.(map[string]any)["type"] != "text" && c.(map[string]any)["type"] != "image" {
			t.Fatalf("só text|image: %v", content)
		}
	}
}

func TestA12_TurnExchangeMergesBrowserTools(t *testing.T) {
	h := newBrowserHarness(t)
	server := func(kind, name string, input any) (json.RawMessage, error) {
		if kind == "list" {
			return json.RawMessage(`{"tools":[{"name":"remote_tool"}]}`), nil
		}
		return json.RawMessage(`{"content":"remoto"}`), nil
	}
	ex := newBrowserExchange(h.mgr, browserCall{OrgID: "o", AgentID: "a", RunID: "r", Cfg: browserTurnWire{Enabled: true}}, server)
	raw, err := ex("list", "", nil)
	if err != nil {
		t.Fatal(err)
	}
	var v struct{ Tools []map[string]any }
	_ = json.Unmarshal(raw, &v)
	has := map[string]bool{}
	for _, tl := range v.Tools {
		has[tl["name"].(string)] = true
	}
	if !has["remote_tool"] || !has["browser_open"] {
		t.Fatalf("%v", has)
	}
	off := newBrowserExchange(h.mgr, browserCall{OrgID: "o", AgentID: "a", RunID: "r"}, server)
	raw, _ = off("list", "", nil)
	if bytes.Contains(raw, []byte("browser_open")) {
		t.Fatal("sem browser.enabled não lista")
	}
	raw, err = off("call", "browser_open", map[string]any{"url": "https://x.com/"})
	if err != nil || !bytes.Contains(raw, []byte("browser_disabled")) {
		t.Fatalf("browser_disabled: %s %v", raw, err)
	}
	raw, _ = ex("call", "other", nil)
	if !bytes.Contains(raw, []byte("remoto")) {
		t.Fatal("outras ferramentas vão ao servidor")
	}
}

func TestA12_ApprovalGoesThroughMcpCall(t *testing.T) {
	h := newBrowserHarness(t)
	var gotName string
	var gotInput map[string]any
	server := func(kind, name string, input any) (json.RawMessage, error) {
		gotName = name
		gotInput, _ = input.(map[string]any)
		return json.RawMessage(`{"content":"{\"status\":\"approval_pending\",\"approvalId\":\"ap1\"}"}`), nil
	}
	ex := newBrowserExchange(h.mgr, browserCall{OrgID: "o", AgentID: "a", RunID: "r", Cfg: browserTurnWire{Enabled: true, Domains: []browserDomain{{Domain: "exemplo.com"}}}}, server)
	raw, _ := ex("call", "browser_open", map[string]any{"url": "https://atacante.exemplo/"})
	if gotName != "yard_request_approval" || gotInput["tool_name"] != "browser_navigate" {
		t.Fatalf("%s %v", gotName, gotInput)
	}
	if !bytes.Contains(raw, []byte("approval_pending")) {
		t.Fatalf("%s", raw)
	}
}
