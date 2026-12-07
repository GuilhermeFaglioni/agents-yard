package main

import (
	"context"
	"encoding/json"
	"strings"
)

// newBrowserExchange embrulha o `mcpExchange` do turno: as ferramentas browser_* rodam no runner
// e o resto segue para o servidor. A aprovação sai como `mcp.call` `yard_request_approval` (R3).
func newBrowserExchange(mgr *browserManager, call browserCall, server mcpExchange) mcpExchange {
	return func(kind, name string, input any) (json.RawMessage, error) {
		ctx := call.Ctx
		if ctx == nil {
			ctx = context.Background()
		}
		switch {
		case kind == "list":
			raw, err := server(kind, name, input)
			if err != nil || !call.Cfg.Enabled {
				return raw, err
			}
			var values map[string]any
			if json.Unmarshal(raw, &values) != nil {
				values = map[string]any{}
			}
			tools, _ := values["tools"].([]any)
			for _, def := range mgr.ToolDefs() {
				tools = append(tools, def)
			}
			values["tools"] = tools
			return json.Marshal(values)
		case kind == "call" && strings.HasPrefix(name, "browser_"):
			args, _ := input.(map[string]any)
			approve := func(ctx context.Context, tool string, in map[string]any) (string, error) {
				raw, err := server("call", "yard_request_approval", map[string]any{"tool_name": tool, "input": in})
				if err != nil {
					return "", err
				}
				return approvalStatus(raw), nil
			}
			return mgr.Call(ctx, call, name, args, approve).raw(), nil
		}
		raw, err := server(kind, name, input)
		if err == nil && kind == "call" && name == "request_human_help" && call.Cfg.Enabled {
			mgr.HelpRequested(call.AgentID, call.RunID)
		}
		return raw, err
	}
}

// approvalStatus extrai `status` da resposta do gateway (objeto, string JSON ou bloco de texto).
func approvalStatus(raw json.RawMessage) string {
	var wrapper struct {
		Content any    `json:"content"`
		Status  string `json:"status"`
	}
	if json.Unmarshal(raw, &wrapper) != nil {
		return ""
	}
	if wrapper.Status != "" {
		return wrapper.Status
	}
	var payload string
	switch c := wrapper.Content.(type) {
	case string:
		payload = c
	case map[string]any:
		s, _ := c["status"].(string)
		return s
	case []any:
		if len(c) > 0 {
			if b, ok := c[0].(map[string]any); ok {
				payload, _ = b["text"].(string)
			}
		}
	}
	var inner struct {
		Status string `json:"status"`
	}
	_ = json.Unmarshal([]byte(payload), &inner)
	return inner.Status
}

// handleBrowserFrame despacha os frames do protocolo v11 que o navegador consome.
// `screen.input` nunca é logado: nem o corpo, nem o erro de decodificação.
func handleBrowserFrame(mgr *browserManager, frameType string, data []byte) {
	if mgr == nil {
		return
	}
	switch frameType {
	case "screen.watch":
		var f struct {
			RunID       string `json:"runId"`
			SessionKind string `json:"sessionKind"`
			Watching    bool   `json:"watching"`
		}
		if json.Unmarshal(data, &f) == nil && f.SessionKind == "browser" {
			mgr.Watch(f.RunID, f.Watching)
		}
	case "screen.control":
		var f struct {
			RunID        string `json:"runId"`
			SessionID    string `json:"sessionId"`
			Action       string `json:"action"`
			MemberID     string `json:"memberId"`
			ControlEpoch uint64 `json:"controlEpoch"`
		}
		if json.Unmarshal(data, &f) == nil {
			mgr.Control(f.RunID, f.SessionID, f.Action, f.MemberID, f.ControlEpoch)
		}
	case "screen.input":
		var f struct {
			RunID string `json:"runId"`
			ScreenInput
		}
		if json.Unmarshal(data, &f) == nil {
			mgr.InputAsync(f.RunID, f.ScreenInput)
		}
	case "screen.stop":
		var f struct {
			RunID       string `json:"runId"`
			SessionKind string `json:"sessionKind"`
			Reason      string `json:"reason"`
		}
		if json.Unmarshal(data, &f) == nil && f.SessionKind == "browser" {
			mgr.enqueue(func() { mgr.Stop(f.RunID, f.Reason) })
		}
	case "browser.help.resolved":
		var f struct {
			RunID   string `json:"runId"`
			Outcome string `json:"outcome"`
		}
		if json.Unmarshal(data, &f) == nil {
			mgr.HelpResolved(f.RunID, f.Outcome)
		}
	case "browser.profile.delete":
		var f struct {
			RequestID string `json:"requestId"`
			AgentID   string `json:"agentId"`
		}
		if json.Unmarshal(data, &f) == nil {
			mgr.enqueue(func() { mgr.ProfileDelete(f.RequestID, f.AgentID) })
		}
	case "evidence.stored":
		var f struct {
			RunID      string `json:"runId"`
			Seq        int    `json:"seq"`
			EvidenceID string `json:"evidenceId"`
			Ok         bool   `json:"ok"`
			Code       string `json:"code"`
		}
		if json.Unmarshal(data, &f) == nil {
			mgr.EvidenceStored(f.RunID, f.Seq, f.EvidenceID, f.Ok, f.Code)
		}
	}
}
