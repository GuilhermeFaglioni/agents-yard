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
