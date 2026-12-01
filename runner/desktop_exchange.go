package main

import (
	"context"
	"encoding/json"
	"strings"
)

// newDesktopExchange embrulha o `mcpExchange` do turno: as ferramentas desktop_* rodam no runner e o resto
// (inclusive `desktop_request_session`, que é do gateway) segue para o servidor.
func newDesktopExchange(mgr *desktopManager, call desktopCall, server mcpExchange) mcpExchange {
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
		case kind == "call" && strings.HasPrefix(name, "desktop_") && name != "desktop_request_session":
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
		return server(kind, name, input)
	}
}

// handleDesktopFrame despacha os frames do protocolo v11 que o desktop consome.
// `screen.input` nunca é logado: nem o corpo, nem o erro de decodificação.
func handleDesktopFrame(mgr *desktopManager, frameType string, data []byte) {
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
		if json.Unmarshal(data, &f) == nil && f.SessionKind == "desktop" {
			mgr.Watch(f.RunID, f.Watching)
		}
	case "screen.control":
		var f struct {
			RunID     string `json:"runId"`
			SessionID string `json:"sessionId"`
			Action    string `json:"action"`
			MemberID  string `json:"memberId"`
		}
		if json.Unmarshal(data, &f) == nil {
			mgr.Control(f.RunID, f.SessionID, f.Action, f.MemberID)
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
		if json.Unmarshal(data, &f) == nil && f.SessionKind == "desktop" {
			mgr.StopAsync(f.RunID, f.Reason)
		}
	case "evidence.stored":
		var f struct {
			RunID      string `json:"runId"`
			Seq        int    `json:"seq"`
			EvidenceID string `json:"evidenceId"`
			Ok         bool   `json:"ok"`
			Code       string `json:"code"`
			Kind       string `json:"kind"`
		}
		if json.Unmarshal(data, &f) == nil {
			mgr.EvidenceStored(f.RunID, f.Seq, f.EvidenceID, f.Ok, f.Code, f.Kind)
		}
	}
}

// routeScreenFrame decide entre navegador e desktop. `screen.control` vai a quem é dono do `sessionId`; o
// `screen.input` vai ao gerenciador identificado por sessionKind, mesmo com as duas sessões controladas.
func routeScreenFrame(browser *browserManager, desktop *desktopManager, frameType string, data []byte) {
	switch frameType {
	case "capabilities.refresh":
		var f struct {
			Type string `json:"type"`
		}
		if json.Unmarshal(data, &f) != nil || f.Type != frameType {
			return
		}
		caps := helloCapabilitiesWire{}
		if browser != nil {
			caps.Browser = browser.Capabilities()
		}
		if desktop != nil {
			caps.Desktop = desktop.RefreshCapabilities()
		}
		out := capabilitiesUpdatedOut{Type: "capabilities.updated", Capabilities: caps}
		if desktop != nil {
			desktop.opts.Emit(out)
		} else if browser != nil {
			browser.opts.Emit(out)
		}
	case "screen.control":
		var f struct {
			SessionID string `json:"sessionId"`
		}
		if desktop != nil && json.Unmarshal(data, &f) == nil && desktop.OwnsSession(f.SessionID) {
			handleDesktopFrame(desktop, frameType, data)
			return
		}
		handleBrowserFrame(browser, frameType, data)
	case "screen.input":
		var f struct {
			RunID       string `json:"runId"`
			SessionKind string `json:"sessionKind"`
		}
		if json.Unmarshal(data, &f) != nil {
			return
		}
		switch f.SessionKind {
		case "desktop":
			handleDesktopFrame(desktop, frameType, data)
		case "browser":
			handleBrowserFrame(browser, frameType, data)
		}
	case "screen.watch", "screen.stop":
		handleBrowserFrame(browser, frameType, data)
		handleDesktopFrame(desktop, frameType, data)
	case "evidence.stored":
		var f struct {
			Kind string `json:"kind"`
		}
		if json.Unmarshal(data, &f) == nil && f.Kind == "desktop" {
			handleDesktopFrame(desktop, frameType, data)
			return
		}
		handleBrowserFrame(browser, frameType, data)
	default:
		handleBrowserFrame(browser, frameType, data)
	}
}
