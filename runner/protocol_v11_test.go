package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/coder/websocket"
)

// Passo 10 · fatia 03 · A20 (lado runner): v11, hello.capabilities, screen.started e evidence.upload.

func TestA20_ProtocolV11Constant(t *testing.T) {
	if protocolVersion != 14 {
		t.Fatalf("protocolVersion = %d, esperado 14", protocolVersion)
	}
}

func TestA20_HelloCarriesCapabilities(t *testing.T) {
	caps := helloCapabilitiesWire{
		Browser: browserCapabilities{Installed: true, Version: "1.57.0"},
		Desktop: desktopCapabilities{Platform: "darwin", Supported: true, HostApp: "Terminal", Accessibility: "granted", ScreenRecording: "denied"},
	}
	old := capabilitiesProvider
	capabilitiesProvider = func() helloCapabilitiesWire { return caps }
	defer func() { capabilitiesProvider = old }()
	var got map[string]json.RawMessage
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := websocket.Accept(w, r, nil)
		if err != nil {
			return
		}
		defer conn.Close(websocket.StatusNormalClosure, "")
		_, data, err := conn.Read(r.Context())
		if err != nil {
			return
		}
		_ = json.Unmarshal(data, &got)
		_ = conn.Write(r.Context(), websocket.MessageText, []byte(`{"type":"welcome","protocolVersion":14,"machineId":"m1"}`))
	}))
	defer server.Close()
	conn, err := dialAndHandshake(context.Background(), server.URL, "tok", executorInfo{Available: true})
	if err != nil {
		t.Fatal(err)
	}
	conn.Close(websocket.StatusNormalClosure, "")
	var parsed struct {
		Browser struct {
			Installed bool   `json:"installed"`
			Version   string `json:"version"`
		} `json:"browser"`
		Desktop struct {
			Platform        string `json:"platform"`
			Supported       bool   `json:"supported"`
			HostApp         string `json:"hostApp"`
			Accessibility   string `json:"accessibility"`
			ScreenRecording string `json:"screenRecording"`
		} `json:"desktop"`
	}
	if err := json.Unmarshal(got["capabilities"], &parsed); err != nil || !parsed.Browser.Installed || parsed.Browser.Version != "1.57.0" || parsed.Desktop.Platform != "darwin" || parsed.Desktop.ScreenRecording != "denied" || parsed.Desktop.HostApp != "Terminal" {
		t.Fatalf("hello.capabilities inesperado: %s", got["capabilities"])
	}
}

func TestA1RejectsV13Welcome(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := websocket.Accept(w, r, nil)
		if err != nil {
			return
		}
		defer conn.Close(websocket.StatusNormalClosure, "done")
		_, _, _ = conn.Read(r.Context())
		_ = conn.Write(r.Context(), websocket.MessageText, []byte(`{"type":"welcome","protocolVersion":13,"machineId":"m1"}`))
	}))
	defer server.Close()
	if _, err := dialAndHandshake(context.Background(), server.URL, "tok", executorInfo{Available: true}); err == nil {
		t.Fatal("A1: welcome v13 deve ser recusado pelo runner v14")
	}
}

func TestA20_RejectsV10Welcome(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := websocket.Accept(w, r, nil)
		if err != nil {
			return
		}
		defer conn.Close(websocket.StatusNormalClosure, "")
		_, _, _ = conn.Read(r.Context())
		_ = conn.Write(r.Context(), websocket.MessageText, []byte(`{"type":"welcome","protocolVersion":10,"machineId":"m1"}`))
	}))
	defer server.Close()
	if _, err := dialAndHandshake(context.Background(), server.URL, "tok", executorInfo{Available: true}); err == nil {
		t.Fatal("welcome v10 deveria ser recusado")
	}
}

func (h *browserHarness) emittedMaps() []map[string]any {
	h.mu.Lock()
	defer h.mu.Unlock()
	var out []map[string]any
	for _, e := range h.emitted {
		raw, _ := json.Marshal(e)
		var m map[string]any
		if json.Unmarshal(raw, &m) == nil {
			out = append(out, m)
		}
	}
	return out
}

func (h *browserHarness) emittedOfType(typ string) []map[string]any {
	var out []map[string]any
	for _, m := range h.emittedMaps() {
		if m["type"] == typ {
			out = append(out, m)
		}
	}
	return out
}

func TestA33c_ScreenStartedOnFirstOpenOnly(t *testing.T) {
	h := newBrowserHarness(t)
	c := baseCall("run1")
	if len(h.emittedOfType("screen.started")) != 0 {
		t.Fatal("nada antes da primeira ferramenta")
	}
	openPage(t, h, c, "https://exemplo.com/")
	openPage(t, h, c, "https://exemplo.com/outra")
	got := h.emittedOfType("screen.started")
	if len(got) != 1 {
		t.Fatalf("screen.started deveria sair uma vez, saiu %d", len(got))
	}
	f := got[0]
	if f["runId"] != "run1" || f["agentId"] != "agent1" || f["sessionKind"] != "browser" || f["startedAt"] == "" || f["startedAt"] == nil {
		t.Fatalf("frame inesperado: %v", f)
	}
	if len(f) != 5 {
		t.Fatalf("campos extras em screen.started: %v", f)
	}
}

func TestA33_EvidenceUploadOnScreenshot(t *testing.T) {
	h := newBrowserHarness(t)
	c := baseCall("run1")
	openPage(t, h, c, "https://exemplo.com/")
	r := h.call(c, "browser_screenshot", map[string]any{})
	if r.IsError {
		t.Fatal(text(r))
	}
	var img string
	for _, b := range r.Content {
		if b.Type == "image" {
			img = b.Data
		}
	}
	ups := h.emittedOfType("evidence.upload")
	if len(ups) != 1 {
		t.Fatalf("evidence.upload esperado uma vez, saiu %d", len(ups))
	}
	u := ups[0]
	if u["runId"] != "run1" || u["kind"] != "browser" || u["mime"] != "image/jpeg" || u["seq"] != float64(1) || u["data"] != img || len(u) != 6 {
		t.Fatalf("evidence.upload inesperado: %v", u)
	}
}
