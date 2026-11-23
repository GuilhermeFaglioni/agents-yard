package main

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"unicode/utf8"
)

func TestTruncateToolOutputKeepsUTF8AtBoundary(t *testing.T) {
	out := strings.Repeat("a", 16*1024-1) + "é" + "fim"
	got := truncateToolOutput(out)
	if len(got) > 16*1024 || !utf8.ValidString(got) {
		t.Fatalf("len=%d valid=%v", len(got), utf8.ValidString(got))
	}
}

func TestRedactBeforeToolOutputTruncationAt16KiBBoundary(t *testing.T) {
	secret := "TOKEN-NEAR-BOUNDARY"
	input := strings.Repeat("x", 16*1024-len(secret)+2) + secret + "tail"
	got := truncateToolOutput(redactSecretString(input, []string{secret}))
	if len(got) > 16*1024 || !utf8.ValidString(got) || strings.Contains(got, secret) {
		t.Fatalf("unsafe truncation result: len=%d valid=%v output=%q", len(got), utf8.ValidString(got), got[len(got)-32:])
	}
}

func TestBridgeRejectsSecretWithoutBearerPrefix(t *testing.T) {
	bridge, err := startLocalMCP(func(string, string, any) (json.RawMessage, error) { return json.RawMessage(`{}`), nil })
	if err != nil {
		t.Fatal(err)
	}
	defer bridge.close()
	req, _ := http.NewRequest("POST", "http://"+bridge.listener.Addr().String()+"/mcp", strings.NewReader(`{"jsonrpc":"2.0","id":1,"method":"tools/list"}`))
	req.Header.Set("Authorization", bridge.secret)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("status %d", resp.StatusCode)
	}
}

func TestBridgeWrapsStringContentFromGatewayAsTextBlock(t *testing.T) {
	bridge, err := startLocalMCP(func(kind, _ string, _ any) (json.RawMessage, error) {
		return json.RawMessage(`{"content":"Pergunta enviada.","isError":false}`), nil
	})
	if err != nil {
		t.Fatal(err)
	}
	defer bridge.close()
	req, _ := http.NewRequest("POST", "http://"+bridge.listener.Addr().String()+"/mcp", strings.NewReader(`{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"ask_user","arguments":{"question":"q"}}}`))
	req.Header.Set("Authorization", "Bearer "+bridge.secret)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var body struct {
		Result struct {
			Content []map[string]any `json:"content"`
		} `json:"result"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		t.Fatal(err)
	}
	if len(body.Result.Content) != 1 || body.Result.Content[0]["text"] != "Pergunta enviada." {
		t.Fatalf("content %#v", body.Result.Content)
	}
}

func TestMCPCallIDsAreUniqueUnderConcurrency(t *testing.T) {
	var m turnManager
	seen := map[uint64]bool{}
	ch := make(chan uint64, 1000)
	for i := 0; i < 1000; i++ {
		go func() { ch <- m.mcpSeq.Add(1) }()
	}
	for i := 0; i < 1000; i++ {
		v := <-ch
		if seen[v] {
			t.Fatalf("duplicate %d", v)
		}
		seen[v] = true
	}
}
