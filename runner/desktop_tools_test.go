package main

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"
)

var allDesktopTools = []string{"desktop_screenshot", "desktop_click", "desktop_type", "desktop_key", "desktop_scroll"}

func argsFor(tool string) map[string]any {
	switch tool {
	case "desktop_click":
		return map[string]any{"x": 100.0, "y": 100.0}
	case "desktop_type":
		return map[string]any{"text": "oi"}
	case "desktop_key":
		return map[string]any{"keys": "a"}
	case "desktop_scroll":
		return map[string]any{"x": 100.0, "y": 100.0, "dy": 10.0}
	}
	return map[string]any{}
}

func TestA12_ToolsList(t *testing.T) {
	h := newDesktopHarness(t)
	var served []string
	server := func(kind, name string, input any) (json.RawMessage, error) {
		served = append(served, kind+":"+name)
		if kind == "list" {
			return json.RawMessage(`{"tools":[{"name":"yard_request_approval"},{"name":"desktop_request_session"}]}`), nil
		}
		return json.RawMessage(`{"content":"servidor"}`), nil
	}
	list := func(enabled bool) []string {
		c := h.deskCall("run1")
		c.Cfg.Enabled = enabled
		raw, err := newDesktopExchange(h.mgr, c, server)("list", "", nil)
		if err != nil {
			t.Fatal(err)
		}
		var v struct {
			Tools []struct{ Name string } `json:"tools"`
		}
		_ = json.Unmarshal(raw, &v)
		var names []string
		for _, tl := range v.Tools {
			names = append(names, tl.Name)
		}
		return names
	}
	off := list(false)
	for _, n := range off {
		if strings.HasPrefix(n, "desktop_") && n != "desktop_request_session" {
			t.Fatalf("desktop desligado não lista %s", n)
		}
	}
	on := strings.Join(list(true), ",")
	for _, n := range allDesktopTools {
		mustContain(t, on, n)
	}
	// desktop_request_session é do gateway: passa ao servidor, nunca é do runner
	c := h.deskCall("run1")
	raw, _ := newDesktopExchange(h.mgr, c, server)("call", "desktop_request_session", map[string]any{"motivo": "x"})
	if !strings.Contains(string(raw), "servidor") || served[len(served)-1] != "call:desktop_request_session" {
		t.Fatalf("passa ao servidor: %s %v", raw, served)
	}
}

func TestA12_SessionRequired(t *testing.T) {
	h := newDesktopHarness(t)
	c := h.deskCall("run1")
	c.Cfg.Session = nil
	for _, tool := range allDesktopTools {
		if r := h.call(c, tool, argsFor(tool)); r.Code != "desktop_session_required" || !r.IsError {
			t.Fatalf("%s sem sessão: %s", tool, fmtCode(r))
		}
	}
	c.Cfg.Enabled = false
	if r := h.call(c, "desktop_screenshot", nil); r.Code != "desktop_disabled" {
		t.Fatalf("desligado: %s", fmtCode(r))
	}
	if h.driver.acted() != 0 || h.driver.capturesN() != 0 {
		t.Fatal("nada acontece sem sessão")
	}
	// sessão inválida
	c = h.deskCall("run1")
	c.Cfg.Session.Validity = "2h"
	if r := h.call(c, "desktop_screenshot", nil); r.Code != "desktop_session_required" {
		t.Fatalf("validade inválida: %s", fmtCode(r))
	}
	c = h.deskCall("run1")
	c.Cfg.Session.GrantedAt = "ontem"
	if r := h.call(c, "desktop_screenshot", nil); r.Code != "desktop_session_required" {
		t.Fatalf("grantedAt inválido: %s", fmtCode(r))
	}
}

func TestA13_Effects(t *testing.T) {
	h := newDesktopHarness(t)
	c := h.deskCall("run1")
	// tela 2000x1000 pt → imagem 1568x784; (784,392) é o centro = (1000,500) pt
	if r := h.call(c, "desktop_click", map[string]any{"x": 784.0, "y": 392.0, "button": "middle"}); r.IsError {
		t.Fatalf("click: %s", fmtCode(r))
	}
	if len(h.driver.clicks) != 1 {
		t.Fatal("sem clique")
	}
	got := h.driver.clicks[0]
	if got.Button != "middle" || got.X < 999 || got.X > 1001 || got.Y < 499 || got.Y > 501 {
		t.Fatalf("clique convertido: %+v", got)
	}
	if r := h.call(c, "desktop_type", map[string]any{"text": "olá"}); r.IsError || len(h.driver.typed) != 1 || h.driver.typed[0] != "olá" {
		t.Fatalf("type: %s %v", fmtCode(r), h.driver.typed)
	}
	if r := h.call(c, "desktop_key", map[string]any{"keys": "Command+A"}); r.IsError || len(h.driver.keys) != 1 {
		t.Fatalf("key: %s", fmtCode(r))
	}
	k := h.driver.keys[0]
	if k.Key != "a" || len(k.Mods) != 1 || k.Mods[0] != "cmd" {
		t.Fatalf("combo normalizado: %+v", k)
	}
	if r := h.call(c, "desktop_scroll", map[string]any{"x": 784.0, "y": 392.0, "dy": -300.0}); r.IsError || len(h.driver.scrolls) != 1 {
		t.Fatalf("scroll: %s", fmtCode(r))
	}
	s := h.driver.scrolls[0]
	if s.DY != -300 || s.X < 999 || s.X > 1001 {
		t.Fatalf("scroll: %+v", s)
	}
}

func TestA13_InputValidation(t *testing.T) {
	h := newDesktopHarness(t)
	c := h.deskCall("run1")
	long := strings.Repeat("a", 2001)
	cases := []struct {
		tool string
		args map[string]any
	}{
		{"desktop_click", map[string]any{"x": -1.0, "y": 10.0}},
		{"desktop_click", map[string]any{"x": 1569.0, "y": 10.0}},
		{"desktop_click", map[string]any{"x": 10.0, "y": 785.0}},
		{"desktop_click", map[string]any{"x": 10.0}},
		{"desktop_click", map[string]any{"x": 10.0, "y": 10.0, "button": "foo"}},
		{"desktop_type", map[string]any{"text": ""}},
		{"desktop_type", map[string]any{"text": long}},
		{"desktop_type", map[string]any{}},
		{"desktop_key", map[string]any{"keys": ""}},
		{"desktop_key", map[string]any{"keys": "cmd+"}},
		{"desktop_key", map[string]any{"keys": "cmd+naoexiste"}},
		{"desktop_key", map[string]any{"keys": "a b"}},
		{"desktop_scroll", map[string]any{"x": 1.0, "y": 1.0, "dy": 3001.0}},
		{"desktop_scroll", map[string]any{"x": 1.0, "y": 1.0, "dy": 1.0, "dx": -3001.0}},
		{"desktop_scroll", map[string]any{"x": 1.0, "y": 1.0}},
	}
	for _, tc := range cases {
		if r := h.call(c, tc.tool, tc.args); r.Code != "invalid_input" {
			t.Fatalf("%s %v: %s", tc.tool, tc.args, fmtCode(r))
		}
	}
	if r := h.call(c, "desktop_nada", nil); r.Code != "tool_not_found" {
		t.Fatalf("desconhecida: %s", fmtCode(r))
	}
	if h.driver.acted() != 0 {
		t.Fatal("entrada inválida não age")
	}
}

func TestA13_MinInterval(t *testing.T) {
	h := newDesktopHarness(t)
	c := h.deskCall("run1")
	h.call(c, "desktop_scroll", map[string]any{"x": 1.0, "y": 1.0, "dy": 1.0})
	if len(h.sleeps) != 0 {
		t.Fatalf("a primeira ação não espera: %v", h.sleeps)
	}
	h.call(c, "desktop_scroll", map[string]any{"x": 1.0, "y": 1.0, "dy": 1.0})
	if len(h.sleeps) != 1 || h.sleeps[0] != 100*time.Millisecond {
		t.Fatalf("intervalo mínimo de 100 ms: %v", h.sleeps)
	}
	h.clock.Advance(500 * time.Millisecond)
	h.call(c, "desktop_scroll", map[string]any{"x": 1.0, "y": 1.0, "dy": 1.0})
	if len(h.sleeps) != 1 {
		t.Fatalf("já passou 100 ms: %v", h.sleeps)
	}
}

func TestA14_Capabilities(t *testing.T) {
	h := newDesktopHarness(t)
	caps := h.mgr.Capabilities()
	if caps.Platform != "darwin" || !caps.Supported || caps.Accessibility != "granted" || caps.ScreenRecording != "granted" || caps.HostApp != "Terminal" {
		t.Fatalf("capacidades: %+v", caps)
	}
	h.driver.setPerms(DesktopPermissions{Accessibility: "denied", ScreenRecording: "unknown"})
	caps = h.mgr.Capabilities()
	if caps.Accessibility != "denied" || caps.ScreenRecording != "unknown" {
		t.Fatalf("capacidades: %+v", caps)
	}
}

func TestA14_Refuses(t *testing.T) {
	for _, p := range []DesktopPermissions{
		{Accessibility: "denied", ScreenRecording: "granted"},
		{Accessibility: "granted", ScreenRecording: "denied"},
		{Accessibility: "unknown", ScreenRecording: "granted"},
	} {
		h := newDesktopHarness(t)
		h.driver.setPerms(p)
		c := h.deskCall("run1")
		for _, tool := range allDesktopTools {
			if r := h.call(c, tool, argsFor(tool)); r.Code != "desktop_permissions_missing" {
				t.Fatalf("%+v %s: %s", p, tool, fmtCode(r))
			}
		}
		if h.driver.acted() != 0 || h.driver.capturesN() != 0 {
			t.Fatal("sem permissão não age nem captura")
		}
	}
}

func TestA14_Revoked(t *testing.T) {
	h := newDesktopHarness(t)
	c := h.deskCall("run1")
	if r := h.call(c, "desktop_screenshot", nil); r.IsError {
		t.Fatal(fmtCode(r))
	}
	h.driver.setPerms(DesktopPermissions{Accessibility: "denied", ScreenRecording: "granted"})
	if r := h.call(c, "desktop_click", map[string]any{"x": 1.0, "y": 1.0}); r.Code != "desktop_permissions_missing" {
		t.Fatalf("revogada: %s", fmtCode(r))
	}
	e := h.ended()
	if len(e) != 1 || e[0].Reason != "permissions_revoked" || e[0].SessionKind != "desktop" || e[0].RunID != "run1" {
		t.Fatalf("ended: %+v", e)
	}
	if h.driver.releasedN() == 0 {
		t.Fatal("solta teclas ao encerrar")
	}
	if r := h.call(c, "desktop_screenshot", nil); r.Code == "" {
		t.Fatal("sessão encerrada trava as ferramentas")
	}
}

func TestA14_PeriodicCheck(t *testing.T) {
	h := newDesktopHarness(t)
	c := h.deskCall("run1")
	h.call(c, "desktop_screenshot", nil)
	h.mgr.Sweep()
	if len(h.permFrames()) != 0 {
		t.Fatal("sem mudança não há screen.permissions")
	}
	h.driver.setPerms(DesktopPermissions{Accessibility: "granted", ScreenRecording: "denied"})
	h.clock.Advance(10 * time.Second)
	h.mgr.Sweep()
	if len(h.ended()) != 0 {
		t.Fatal("a checagem periódica é a cada 30 s")
	}
	h.clock.Advance(25 * time.Second)
	h.mgr.Sweep()
	pf := h.permFrames()
	if len(pf) != 1 || pf[0].Type != "screen.permissions" || pf[0].ScreenRecording != "denied" || pf[0].Accessibility != "granted" {
		t.Fatalf("screen.permissions: %+v", pf)
	}
	e := h.ended()
	if len(e) != 1 || e[0].Reason != "permissions_revoked" {
		t.Fatalf("ended: %+v", e)
	}
}

func TestA15_SecureFocus(t *testing.T) {
	h := newDesktopHarness(t)
	h.driver.setFocus(FocusInfo{Known: true, Secure: true, Role: "AXTextField"})
	c := h.deskCall("run1")
	if r := h.call(c, "desktop_type", map[string]any{"text": "segredo"}); r.Code != "desktop_password_field" {
		t.Fatalf("type: %s", fmtCode(r))
	}
	if strings.Contains(text(h.call(c, "desktop_type", map[string]any{"text": "segredo"})), "segredo") {
		t.Fatal("o texto recusado nunca volta")
	}
	for _, k := range []string{"a", "shift+a", "space", "1"} {
		if r := h.call(c, "desktop_key", map[string]any{"keys": k}); r.Code != "desktop_password_field" {
			t.Fatalf("key %s: %s", k, fmtCode(r))
		}
	}
	if h.driver.acted() != 0 {
		t.Fatal("nada foi digitado")
	}
	// teclas não imprimíveis sem modificador não consultam o foco
	h.driver.setFocus(FocusInfo{Known: false})
	before := h.driver.focusN
	for _, k := range []string{"escape", "tab", "up", "f1"} {
		if r := h.call(c, "desktop_key", map[string]any{"keys": k}); r.IsError {
			t.Fatalf("key %s: %s", k, fmtCode(r))
		}
	}
	if h.driver.focusN != before {
		t.Fatal("tecla não imprimível não consulta o foco")
	}
}

func TestA15_UnknownFocus(t *testing.T) {
	h := newDesktopHarness(t)
	h.driver.setFocus(FocusInfo{Known: false})
	c := h.deskCall("run1")
	if r := h.call(c, "desktop_type", map[string]any{"text": "oi"}); r.Code != "desktop_focus_unknown" {
		t.Fatalf("type: %s", fmtCode(r))
	}
	if r := h.call(c, "desktop_key", map[string]any{"keys": "x"}); r.Code != "desktop_focus_unknown" {
		t.Fatalf("key: %s", fmtCode(r))
	}
	mustContain(t, text(h.call(c, "desktop_type", map[string]any{"text": "oi"})), "ajuda")
	if h.driver.acted() != 0 {
		t.Fatal("fail-closed")
	}
}

func TestA16_DangerousKeys(t *testing.T) {
	for _, k := range []string{"cmd+q", "command+shift+q", "ctrl+cmd+q", "cmd+option+esc", "cmd+space", "cmd+c", "cmd+x", "cmd+v"} {
		h := newDesktopHarness(t)
		c := h.deskCall("run1")
		r := h.call(c, "desktop_key", map[string]any{"keys": k})
		if r.Code != "approval_pending" {
			t.Fatalf("%s: %s", k, fmtCode(r))
		}
		if len(h.asked) != 1 || h.askedTool[0] != "desktop_dangerous" || h.asked[0]["action"] != "key" || h.asked[0]["summary"] == "" {
			t.Fatalf("%s: aprovação %v %v", k, h.askedTool, h.asked)
		}
		if h.driver.acted() != 0 {
			t.Fatalf("%s: não age sem aprovação", k)
		}
		h.approvals["desktop_dangerous"] = "approved"
		if r := h.call(c, "desktop_key", map[string]any{"keys": k}); r.IsError || len(h.driver.keys) != 1 {
			t.Fatalf("%s aprovado: %s", k, fmtCode(r))
		}
		if r := h.call(c, "desktop_key", map[string]any{"keys": k}); r.IsError || h.askedN() != 3 {
			t.Fatalf("%s: cada ocorrência pede de novo (%d)", k, h.askedN())
		}
	}
}

func TestA16_CmdWThreeTimes(t *testing.T) {
	h := newDesktopHarness(t)
	c := h.deskCall("run1")
	for i := 0; i < 2; i++ {
		if r := h.call(c, "desktop_key", map[string]any{"keys": "cmd+w"}); r.IsError {
			t.Fatalf("cmd+w #%d: %s", i+1, fmtCode(r))
		}
	}
	if h.askedN() != 0 {
		t.Fatal("cmd+w isolado não pede")
	}
	if r := h.call(c, "desktop_key", map[string]any{"keys": "cmd+w"}); r.Code != "approval_pending" || h.asked[0]["action"] != "key" {
		t.Fatalf("3º em 5 s: %s", fmtCode(r))
	}
	// janela de 5 s: depois dela volta a contar do zero
	h2 := newDesktopHarness(t)
	c2 := h2.deskCall("run1")
	h2.call(c2, "desktop_key", map[string]any{"keys": "cmd+w"})
	h2.call(c2, "desktop_key", map[string]any{"keys": "cmd+w"})
	h2.clock.Advance(6 * time.Second)
	if r := h2.call(c2, "desktop_key", map[string]any{"keys": "cmd+w"}); r.IsError {
		t.Fatalf("fora da janela: %s", fmtCode(r))
	}
}

func TestA16_DangerousText(t *testing.T) {
	for _, txt := range []string{"sudo ls", "RM -RF /tmp/x", "killall Finder", "shutdown now", "reboot", "diskutil list", "osascript -e x", "echo x | pbcopy", "pbpaste", "open -a Safari"} {
		h := newDesktopHarness(t)
		c := h.deskCall("run1")
		r := h.call(c, "desktop_type", map[string]any{"text": txt})
		if r.Code != "approval_pending" || h.askedTool[0] != "desktop_dangerous" || h.asked[0]["action"] != "type" {
			t.Fatalf("%q: %s %v", txt, fmtCode(r), h.asked)
		}
		if strings.Contains(jsonOf(h.asked[0]), txt) {
			t.Fatalf("%q: o texto digitado não vai na aprovação: %v", txt, h.asked[0])
		}
		if _, has := h.asked[0]["text"]; has || h.driver.acted() != 0 {
			t.Fatal("sem texto na aprovação e sem ação")
		}
	}
	// texto comum não pede
	h := newDesktopHarness(t)
	if r := h.call(h.deskCall("run1"), "desktop_type", map[string]any{"text": "olá, mundo"}); r.IsError || h.askedN() != 0 {
		t.Fatalf("texto comum: %s", fmtCode(r))
	}
}

func TestA16_TerminalText(t *testing.T) {
	for _, app := range []AppInfo{{"com.apple.Terminal", "Terminal"}, {"com.googlecode.iterm2", "iTerm2"}, {"dev.warp.Warp-Stable", "Warp"}} {
		h := newDesktopHarness(t)
		h.driver.front = app
		c := h.deskCall("run1")
		r := h.call(c, "desktop_type", map[string]any{"text": "ls"})
		if r.Code != "approval_pending" || h.asked[0]["action"] != "type" {
			t.Fatalf("%s: %s", app.Name, fmtCode(r))
		}
		h.approvals["desktop_dangerous"] = "approved"
		if r := h.call(c, "desktop_type", map[string]any{"text": "ls"}); r.IsError || len(h.driver.typed) != 1 {
			t.Fatalf("%s aprovado: %s", app.Name, fmtCode(r))
		}
	}
}

func TestA16_AppAllowlist(t *testing.T) {
	h := newDesktopHarness(t)
	h.driver.front = AppInfo{"com.apple.Preview", "Preview"}
	c := h.deskCall("run1")
	for _, tool := range []string{"desktop_type", "desktop_key", "desktop_click", "desktop_scroll"} {
		if r := h.call(c, tool, argsFor(tool)); r.Code != "desktop_app_not_allowed" {
			t.Fatalf("%s com app fora da lista em primeiro plano: %s", tool, fmtCode(r))
		}
	}
	if h.askedN() != 0 || h.driver.acted() != 0 {
		t.Fatal("recusa direta, sem aprovação nem ação")
	}
	// app aprovado na sessão (turn.desktop.session.approvedApps)
	c.Cfg.Session.ApprovedApps = []string{"com.apple.Preview"}
	if r := h.call(c, "desktop_type", map[string]any{"text": "oi"}); r.IsError {
		t.Fatalf("aprovado na sessão: %s", fmtCode(r))
	}
}

func TestA16_ClickUnderWindow(t *testing.T) {
	h := newDesktopHarness(t) // TextEdit em primeiro plano
	h.driver.owner = func(x, y float64) (AppInfo, bool, error) {
		if x > 1500 {
			return AppInfo{"com.apple.mail", "Mail"}, true, nil
		}
		return AppInfo{"com.apple.TextEdit", "TextEdit"}, true, nil
	}
	c := h.deskCall("run1")
	if r := h.call(c, "desktop_click", map[string]any{"x": 100.0, "y": 100.0}); r.IsError {
		t.Fatalf("janela permitida: %s", fmtCode(r))
	}
	if r := h.call(c, "desktop_click", map[string]any{"x": 1500.0, "y": 100.0}); r.Code != "desktop_app_not_allowed" {
		t.Fatalf("janela de Mail sob o ponto: %s", fmtCode(r))
	}
	if r := h.call(c, "desktop_scroll", map[string]any{"x": 1500.0, "y": 100.0, "dy": 5.0}); r.Code != "desktop_app_not_allowed" {
		t.Fatalf("scroll sobre Mail: %s", fmtCode(r))
	}
	if len(h.driver.clicks) != 1 {
		t.Fatal("o clique recusado não age")
	}
	// sem janela sob o ponto = desktop do Finder
	h.driver.owner = func(x, y float64) (AppInfo, bool, error) { return AppInfo{}, false, nil }
	if r := h.call(c, "desktop_click", map[string]any{"x": 10.0, "y": 10.0}); r.Code != "desktop_app_not_allowed" {
		t.Fatalf("desktop do Finder fora da lista: %s", fmtCode(r))
	}
	c.Cfg.Apps = append(c.Cfg.Apps, desktopApp{BundleID: "com.apple.finder", Name: "Finder"})
	if r := h.call(c, "desktop_click", map[string]any{"x": 10.0, "y": 10.0}); r.IsError {
		t.Fatalf("Finder na lista: %s", fmtCode(r))
	}
}

func TestA16_AppUnknown(t *testing.T) {
	h := newDesktopHarness(t)
	h.driver.frontErr = errTest
	if r := h.call(h.deskCall("run1"), "desktop_type", map[string]any{"text": "oi"}); r.Code != "desktop_app_unknown" {
		t.Fatalf("fail-closed: %s", fmtCode(r))
	}
	h.driver.frontErr = nil
	h.driver.owner = func(x, y float64) (AppInfo, bool, error) { return AppInfo{}, false, errTest }
	if r := h.call(h.deskCall("run1"), "desktop_click", map[string]any{"x": 10.0, "y": 10.0}); r.Code != "desktop_app_unknown" {
		t.Fatalf("hit-test falhou: %s", fmtCode(r))
	}
}

type testErr struct{}

func (testErr) Error() string { return "falha do SO" }

var errTest = testErr{}

func TestA16_DockRule(t *testing.T) {
	for _, bundle := range []string{"com.apple.dock", "com.apple.systemuiserver", "com.apple.controlcenter"} {
		h := newDesktopHarness(t)
		h.driver.owner = func(x, y float64) (AppInfo, bool, error) { return AppInfo{bundle, "Sistema"}, true, nil }
		c := h.deskCall("run1")
		r := h.call(c, "desktop_click", map[string]any{"x": 10.0, "y": 10.0})
		if r.Code != "approval_pending" || h.askedTool[0] != "desktop_dangerous" || h.asked[0]["action"] != "app" {
			t.Fatalf("%s: %s %v", bundle, fmtCode(r), h.asked)
		}
		if len(h.driver.clicks) != 0 {
			t.Fatal("não clica sem aprovação")
		}
		h.approvals["desktop_dangerous"] = "approved"
		if r := h.call(c, "desktop_click", map[string]any{"x": 10.0, "y": 10.0}); r.IsError || len(h.driver.clicks) != 1 {
			t.Fatalf("%s aprovado: %s", bundle, fmtCode(r))
		}
		h.call(c, "desktop_click", map[string]any{"x": 10.0, "y": 10.0})
		if h.askedN() != 3 {
			t.Fatalf("%s: a aprovação não amplia a lista; pede a cada clique (%d)", bundle, h.askedN())
		}
	}
}

func TestA16_AlwaysDangerousApps(t *testing.T) {
	for _, app := range []AppInfo{{"com.apple.systempreferences", "Ajustes do Sistema"}, {"com.apple.ScriptEditor2", "Editor de Scripts"}, {"com.apple.Automator", "Automator"}, {"com.apple.Spotlight", "Spotlight"}} {
		h := newDesktopHarness(t)
		h.driver.front = app
		c := h.deskCall("run1")
		c.Cfg.Apps = append(c.Cfg.Apps, desktopApp{BundleID: app.BundleID, Name: app.Name}) // mesmo na lista
		if r := h.call(c, "desktop_click", map[string]any{"x": 10.0, "y": 10.0}); r.Code != "approval_pending" || h.asked[0]["action"] != "app" {
			t.Fatalf("%s: %s", app.Name, fmtCode(r))
		}
		h.approvals["desktop_dangerous"] = "approved"
		if r := h.call(c, "desktop_click", map[string]any{"x": 10.0, "y": 10.0}); r.IsError {
			t.Fatalf("%s aprovado: %s", app.Name, fmtCode(r))
		}
		if r := h.call(c, "desktop_click", map[string]any{"x": 10.0, "y": 10.0}); r.IsError || h.askedN() != 3 {
			t.Fatalf("%s: pede a cada ação (%d)", app.Name, h.askedN())
		}
	}
}

func TestA16_SubmitKeys(t *testing.T) {
	press := func(h *desktopHarness, keys string) toolResult {
		return h.call(h.deskCall("run1"), "desktop_key", map[string]any{"keys": keys})
	}
	// campo de texto padrão em app comum: segue
	h := newDesktopHarness(t)
	if r := press(h, "return"); r.IsError || h.askedN() != 0 {
		t.Fatalf("return em AXTextArea: %s", fmtCode(r))
	}
	h.driver.setFocus(FocusInfo{Known: true, Role: "AXTextField"})
	if r := press(h, "enter"); r.IsError || h.askedN() != 0 {
		t.Fatalf("enter em AXTextField: %s", fmtCode(r))
	}
	// foco que não é campo de texto padrão
	for _, f := range []FocusInfo{{Known: true, Role: "AXButton"}, {Known: false}} {
		h2 := newDesktopHarness(t)
		h2.driver.setFocus(f)
		if r := press(h2, "return"); r.Code != "approval_pending" || h2.asked[0]["action"] != "key" {
			t.Fatalf("foco %+v: %s", f, fmtCode(r))
		}
	}
	h3 := newDesktopHarness(t)
	h3.driver.setFocus(FocusInfo{Known: true, Role: "AXButton"})
	if r := press(h3, "cmd+return"); r.Code != "approval_pending" {
		t.Fatalf("cmd+return: %s", fmtCode(r))
	}
	// app de mensagens, mesmo em campo de texto
	for _, id := range []string{"com.apple.MobileSMS", "com.apple.mail", "com.tinyspeck.slackmacgap", "net.whatsapp.WhatsApp", "ru.keepcoder.Telegram", "com.hnc.Discord"} {
		h4 := newDesktopHarness(t)
		h4.driver.front = AppInfo{id, "Msg"}
		c := h4.deskCall("run1")
		c.Cfg.Apps = []desktopApp{{BundleID: id, Name: "Msg"}}
		if r := h4.call(c, "desktop_key", map[string]any{"keys": "return"}); r.Code != "approval_pending" {
			t.Fatalf("%s: %s", id, fmtCode(r))
		}
		if r := h4.call(c, "desktop_type", map[string]any{"text": "oi\n"}); r.Code != "approval_pending" {
			t.Fatalf("%s \\n: %s", id, fmtCode(r))
		}
	}
	// \n em desktop_type
	h5 := newDesktopHarness(t)
	if r := h5.call(h5.deskCall("run1"), "desktop_type", map[string]any{"text": "linha1\nlinha2"}); r.IsError || h5.askedN() != 0 {
		t.Fatalf("\\n em campo de texto: %s", fmtCode(r))
	}
	h6 := newDesktopHarness(t)
	h6.driver.setFocus(FocusInfo{Known: true, Role: "AXButton"})
	if r := h6.call(h6.deskCall("run1"), "desktop_type", map[string]any{"text": "a\nb"}); r.Code != "approval_pending" {
		t.Fatalf("\\n fora de campo: %s", fmtCode(r))
	}
}

func TestA16_ApprovalFlow(t *testing.T) {
	h := newDesktopHarness(t)
	c := h.deskCall("run1")
	args := map[string]any{"keys": "cmd+q"}
	for _, status := range []string{"denied", "expired"} {
		h.approvals["desktop_dangerous"] = status
		if r := h.call(c, "desktop_key", args); r.Code != "desktop_action_denied" || !r.IsError {
			t.Fatalf("%s: %s", status, fmtCode(r))
		}
	}
	h.approvals["desktop_dangerous"] = "mistério"
	if r := h.call(c, "desktop_key", args); r.Code != "desktop_action_denied" {
		t.Fatalf("status desconhecido nega: %s", fmtCode(r))
	}
	if h.driver.acted() != 0 {
		t.Fatal("negado não age")
	}
	// sem gateway de aprovação
	r := h.mgr.Call(context.Background(), c, "desktop_key", args, nil)
	if r.Code != "approval_unavailable" {
		t.Fatalf("sem aprovação disponível: %s", fmtCode(r))
	}
	mustContain(t, text(h.call(delPending(h), "desktop_key", args)), "Aguardando aprovação")
}

func delPending(h *desktopHarness) desktopCall {
	delete(h.approvals, "desktop_dangerous")
	return h.deskCall("run1")
}

func TestA18_Expiry(t *testing.T) {
	h := newDesktopHarness(t)
	c := h.deskCall("run1")
	if r := h.call(c, "desktop_screenshot", nil); r.IsError {
		t.Fatal(fmtCode(r))
	}
	h.clock.Advance(14 * time.Minute)
	h.mgr.Sweep()
	if len(h.ended()) != 0 {
		t.Fatal("ainda vale")
	}
	h.clock.Advance(61 * time.Second)
	h.mgr.Sweep() // sem nenhuma chamada nem servidor
	e := h.ended()
	if len(e) != 1 || e[0].Reason != "expired" || e[0].SessionKind != "desktop" || e[0].RunID != "run1" || e[0].EndedAt == "" {
		t.Fatalf("expired: %+v", e)
	}
	if r := h.call(c, "desktop_click", map[string]any{"x": 1.0, "y": 1.0}); r.Code != "desktop_session_required" {
		t.Fatalf("depois de expirar: %s", fmtCode(r))
	}
	h.mgr.Sweep()
	if len(h.ended()) != 1 {
		t.Fatal("um screen.ended por sessão")
	}
	// 1 h
	h2 := newDesktopHarness(t)
	c2 := h2.deskCall("run1")
	c2.Cfg.Session.Validity = "1h"
	h2.call(c2, "desktop_screenshot", nil)
	h2.clock.Advance(59 * time.Minute)
	h2.mgr.Sweep()
	if len(h2.ended()) != 0 {
		t.Fatal("1 h ainda vale aos 59 min")
	}
	h2.clock.Advance(2 * time.Minute)
	h2.mgr.Sweep()
	if len(h2.ended()) != 1 {
		t.Fatal("1 h expirou")
	}
}

func TestA18_ExpiryOnCall(t *testing.T) {
	h := newDesktopHarness(t)
	c := h.deskCall("run1")
	h.call(c, "desktop_screenshot", nil)
	h.clock.Advance(16 * time.Minute)
	if r := h.call(c, "desktop_click", map[string]any{"x": 1.0, "y": 1.0}); r.Code != "desktop_session_required" {
		t.Fatalf("chamada após vencer: %s", fmtCode(r))
	}
	if e := h.ended(); len(e) != 1 || e[0].Reason != "expired" {
		t.Fatalf("ended: %+v", e)
	}
	// turno novo com sessão já vencida na chegada
	h2 := newDesktopHarness(t)
	c2 := h2.deskCall("run1")
	h2.clock.Advance(20 * time.Minute)
	if r := h2.call(c2, "desktop_screenshot", nil); r.Code != "desktop_session_required" {
		t.Fatalf("sessão chegou vencida: %s", fmtCode(r))
	}
}

func TestA18_Expiring(t *testing.T) {
	h := newDesktopHarness(t)
	c := h.deskCall("run1")
	h.call(c, "desktop_screenshot", nil)
	st := h.mgr.SessionStatus("run1")
	if !st.Active || st.Expiring {
		t.Fatalf("status: %+v", st)
	}
	h.clock.Advance(14*time.Minute + 5*time.Second) // restam 55 s
	st = h.mgr.SessionStatus("run1")
	if !st.Active || !st.Expiring || st.ExpiresAt.IsZero() {
		t.Fatalf("expirando: %+v", st)
	}
	r := h.call(c, "desktop_scroll", map[string]any{"x": 1.0, "y": 1.0, "dy": 1.0})
	mustContain(t, text(r), "expirando")
	h.clock.Advance(10 * time.Minute)
	if st := h.mgr.SessionStatus("run1"); st.Active {
		t.Fatalf("vencida não está ativa: %+v", st)
	}
}

func TestA18_RunNeverExpires(t *testing.T) {
	h := newDesktopHarness(t)
	c := h.deskCall("run1")
	c.Cfg.Session.Validity = "run"
	h.call(c, "desktop_screenshot", nil)
	h.clock.Advance(72 * time.Hour)
	h.mgr.Sweep()
	if len(h.ended()) != 0 {
		t.Fatal("run não expira")
	}
	if r := h.call(c, "desktop_scroll", map[string]any{"x": 1.0, "y": 1.0, "dy": 1.0}); r.IsError {
		t.Fatal(fmtCode(r))
	}
	if st := h.mgr.SessionStatus("run1"); !st.Active || st.Expiring {
		t.Fatalf("status: %+v", st)
	}
}

func TestA19_UnsupportedPlatform(t *testing.T) {
	for _, enabled := range []bool{true, false} {
		h := newDesktopHarness(t)
		h.driver.platform, h.driver.supported = "linux", false
		c := h.deskCall("run1")
		c.Cfg.Enabled = enabled
		for _, tool := range allDesktopTools {
			if r := h.call(c, tool, argsFor(tool)); r.Code != "desktop_unsupported_platform" || !r.IsError {
				t.Fatalf("%s: %s", tool, fmtCode(r))
			}
		}
		caps := h.mgr.Capabilities()
		if caps.Supported || caps.Platform != "linux" {
			t.Fatalf("capacidades: %+v", caps)
		}
	}
}

func TestA20_OneSessionPerMachine(t *testing.T) {
	h := newDesktopHarness(t)
	c1, c2 := h.deskCall("run1"), h.deskCall("run2")
	c2.AgentID = "agent2"
	if r := h.call(c1, "desktop_screenshot", nil); r.IsError {
		t.Fatal(fmtCode(r))
	}
	if r := h.call(c2, "desktop_screenshot", nil); r.Code != "desktop_machine_busy" {
		t.Fatalf("outro run: %s", fmtCode(r))
	}
	if r := h.call(c1, "desktop_screenshot", nil); r.IsError {
		t.Fatalf("o dono segue: %s", fmtCode(r))
	}
	h.mgr.Stop("run1", "run_ended")
	h.clock.Advance(time.Second)
	if r := h.call(c2, "desktop_screenshot", nil); r.IsError {
		t.Fatalf("máquina livre: %s", fmtCode(r))
	}
}

func TestA14_DriverFatal(t *testing.T) {
	h := newDesktopHarness(t)
	c := h.deskCall("run1")
	h.driver.mu.Lock()
	h.driver.clickErr = testErr{}
	h.driver.mu.Unlock()
	if r := h.call(c, "desktop_click", map[string]any{"x": 1.0, "y": 1.0}); r.Code != "desktop_error" || len(h.ended()) != 0 {
		t.Fatalf("falha comum não encerra a sessão: %s %+v", fmtCode(r), h.ended())
	}
	h.driver.mu.Lock()
	h.driver.clickErr = errDesktopFatal
	h.driver.mu.Unlock()
	if r := h.call(c, "desktop_click", map[string]any{"x": 1.0, "y": 1.0}); r.Code != "desktop_error" {
		t.Fatalf("fatal: %s", fmtCode(r))
	}
	if e := h.ended(); len(e) != 1 || e[0].Reason != "error" {
		t.Fatalf("ended: %+v", e)
	}
}
