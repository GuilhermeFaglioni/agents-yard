package main

import (
	"path/filepath"
	"testing"
)

// Revisão da fatia 03: item 22 (perfil) e A33 (evidência na pasta da tarefa raiz).

func TestReview22_ProfileDeleteRefusedWhileSessionActive(t *testing.T) {
	h := newBrowserHarness(t)
	openPage(t, h, baseCall("run1"), "https://exemplo.com/")
	dir := h.mgr.ProfileDir("org1", "agent1")
	mustMkdirAll(t, dir)
	mustWrite(t, dir+"/Cookies", "x")
	h.mgr.ProfileDelete("req1", "agent1")
	d := h.of("deleted")
	if len(d) != 1 || d[0].(profileDeletedOut).Ok || d[0].(profileDeletedOut).Code != "session_active" {
		t.Fatalf("esperava recusa session_active: %+v", d)
	}
	if !fileExists(dir) || h.driver.last().isClosed() {
		t.Fatal("perfil e sessão devem permanecer")
	}
}

func TestA33_BrowserEvidenceUnderRootTaskDir(t *testing.T) {
	h := newBrowserHarness(t)
	h.mgr.SetTaskRoot("run1", "01234567-89a")
	c := baseCall("run1")
	openPage(t, h, c, "https://exemplo.com/")
	if r := h.call(c, "browser_screenshot", map[string]any{}); r.IsError {
		t.Fatal(text(r))
	}
	want := filepath.Join(h.mgr.opts.Home, "tasks", "01234567-89a", "evidence", "run1", "1.jpg")
	if !fileExists(want) {
		t.Fatalf("evidência não gravada em %s", want)
	}
}

func TestA33_DesktopEvidenceUnderRootTaskDir(t *testing.T) {
	h := newDesktopHarness(t)
	h.mgr.SetTaskRoot("run1", "01234567-89a")
	want := filepath.Join(h.home, "tasks", "01234567-89a", "evidence", "run1", "desktop", "1.jpg")
	if got := h.mgr.EvidencePath("org1", "agent1", "run1", 1); got != want {
		t.Fatalf("caminho %s, esperado %s", got, want)
	}
}

func TestA33_TaskRootFromAddDirs(t *testing.T) {
	if got := taskRootFromAddDirs([]string{"orgs/o/agents/a", "tasks/01234567-89a"}); got != "01234567-89a" {
		t.Fatalf("got %q", got)
	}
	if got := taskRootFromAddDirs([]string{"orgs/o/agents/a", "tasks/../x"}); got != "" {
		t.Fatalf("traversal deve ser ignorado: %q", got)
	}
}

func TestReview_AppApprovalCarriesBundleID(t *testing.T) {
	h := newDesktopHarness(t)
	h.driver.front = AppInfo{"com.apple.systempreferences", "Ajustes do Sistema"}
	c := h.deskCall("run1")
	if r := h.call(c, "desktop_key", map[string]any{"keys": "a"}); r.Code != "approval_pending" {
		t.Fatalf("%s", fmtCode(r))
	}
	if h.asked[0]["action"] != "app" || h.asked[0]["bundleId"] != "com.apple.systempreferences" {
		t.Fatalf("bundleId esperado: %v", h.asked[0])
	}
}

func TestReview_DockClickOmitsBundleID(t *testing.T) {
	h := newDesktopHarness(t)
	h.driver.owner = func(x, y float64) (AppInfo, bool, error) { return AppInfo{"com.apple.dock", "Dock"}, true, nil }
	h.call(h.deskCall("run1"), "desktop_click", map[string]any{"x": 10.0, "y": 10.0})
	if _, has := h.asked[0]["bundleId"]; has {
		t.Fatalf("Dock não informa bundleId: %v", h.asked[0])
	}
}

func TestN3_IDNHostIsPunycodeBeforeMatching(t *testing.T) {
	cfg := browserTurnWire{Enabled: true, Domains: []browserDomain{{Domain: "xn--bcher-kva.exemplo.com"}}}
	if v := decideNav("https://bücher.exemplo.com/a", cfg, nil); v.Kind != "allow" {
		t.Fatalf("IDN deve casar pelo punycode: %+v", v)
	}
	if got := hostOf("https://Bücher.Exemplo.com/"); got != "xn--bcher-kva.exemplo.com" {
		t.Fatalf("hostOf: %q", got)
	}
	if !domainMatches("bücher.exemplo.com", "exemplo.com") {
		t.Fatal("domainMatches deve normalizar")
	}
}
