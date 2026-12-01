package main

import (
	"strings"
	"testing"
	"time"
)

// 3ª revisão da fatia 02.

var browserIDs = []string{"com.google.Chrome", "com.apple.Safari", "org.mozilla.firefox", "com.microsoft.edgemac", "com.brave.Browser", "company.thebrowser.Browser", "com.operasoftware.Opera", "com.vivaldi.Vivaldi"}

// Navegadores ficam fora do controle do desktop, mesmo na lista do dono ou aprovados na sessão.
func TestA16_BrowsersExcluded(t *testing.T) {
	for _, id := range browserIDs {
		h := newDesktopHarness(t)
		h.driver.front = AppInfo{id, "Navegador"}
		c := h.deskCall("run1")
		c.Cfg.Apps = []desktopApp{{BundleID: id, Name: "Navegador"}}
		c.Cfg.Session.ApprovedApps = []string{id}
		for _, tool := range []string{"desktop_click", "desktop_type", "desktop_key", "desktop_scroll"} {
			r := h.call(c, tool, argsFor(tool))
			if r.Code != "desktop_app_not_allowed" || !strings.Contains(text(r), "browser_") {
				t.Fatalf("%s %s: %s", id, tool, fmtCode(r))
			}
		}
		if h.askedN() != 0 || h.driver.acted() != 0 {
			t.Fatalf("%s: recusa direta", id)
		}
		// janela de navegador sob o ponto, com outro app em primeiro plano
		h2 := newDesktopHarness(t)
		h2.driver.owner = func(x, y float64) (AppInfo, bool, error) { return AppInfo{id, "Navegador"}, true, nil }
		c2 := h2.deskCall("run1")
		c2.Cfg.Apps = append(c2.Cfg.Apps, desktopApp{BundleID: id, Name: "Navegador"})
		if r := h2.call(c2, "desktop_click", map[string]any{"x": 10.0, "y": 10.0}); r.Code != "desktop_app_not_allowed" || !strings.Contains(text(r), "browser_") {
			t.Fatalf("%s sob o ponto: %s", id, fmtCode(r))
		}
	}
}

// Finder e abrir app/arquivo.
func TestA16_FinderAndOpenKeys(t *testing.T) {
	for _, k := range []string{"cmd+down", "cmd+o", "cmd+shift+g", "ctrl+cmd+space"} {
		h := newDesktopHarness(t) // TextEdit
		if r := h.call(h.deskCall("run1"), "desktop_key", map[string]any{"keys": k}); r.Code != "approval_pending" || h.asked[0]["action"] != "key" {
			t.Fatalf("%s: %s", k, fmtCode(r))
		}
		hf := newDesktopHarness(t)
		hf.driver.front = AppInfo{"com.apple.finder", "Finder"}
		c := hf.deskCall("run1")
		c.Cfg.Apps = []desktopApp{{BundleID: "com.apple.finder", Name: "Finder"}}
		if r := hf.call(c, "desktop_key", map[string]any{"keys": k}); r.Code != "approval_pending" {
			t.Fatalf("Finder %s: %s", k, fmtCode(r))
		}
	}
	hf := newDesktopHarness(t)
	hf.driver.front = AppInfo{"com.apple.finder", "Finder"}
	hf.driver.setFocus(FocusInfo{Known: true, Role: "AXTextField"})
	c := hf.deskCall("run1")
	c.Cfg.Apps = []desktopApp{{BundleID: "com.apple.finder", Name: "Finder"}}
	for _, k := range []string{"return", "enter"} {
		if r := hf.call(c, "desktop_key", map[string]any{"keys": k}); r.Code != "approval_pending" {
			t.Fatalf("Enter no Finder: %s", fmtCode(r))
		}
	}
	// Finder não está na lista padrão
	h := newDesktopHarness(t)
	h.driver.front = AppInfo{"com.apple.finder", "Finder"}
	if r := h.call(h.deskCall("run1"), "desktop_key", map[string]any{"keys": "a"}); r.Code != "desktop_app_not_allowed" {
		t.Fatalf("Finder fora da lista: %s", fmtCode(r))
	}
}

// Enter em AXTextField só dispensa aprovação em apps de documento.
func TestA16_EnterTextFieldOnlyDocumentApps(t *testing.T) {
	for _, id := range []string{"com.apple.TextEdit", "com.apple.Notes", "com.apple.iWork.Pages"} {
		h := newDesktopHarness(t)
		h.driver.front = AppInfo{id, "Doc"}
		h.driver.setFocus(FocusInfo{Known: true, Role: "AXTextField"})
		c := h.deskCall("run1")
		c.Cfg.Apps = []desktopApp{{BundleID: id, Name: "Doc"}}
		if r := h.call(c, "desktop_key", map[string]any{"keys": "return"}); r.IsError || h.askedN() != 0 {
			t.Fatalf("%s: %s", id, fmtCode(r))
		}
	}
	for _, id := range []string{"com.microsoft.VSCode", "com.apple.mail", "com.example.Native"} {
		h := newDesktopHarness(t)
		h.driver.front = AppInfo{id, "App"}
		h.driver.setFocus(FocusInfo{Known: true, Role: "AXTextField"})
		c := h.deskCall("run1")
		c.Cfg.Apps = []desktopApp{{BundleID: id, Name: "App"}}
		if r := h.call(c, "desktop_key", map[string]any{"keys": "return"}); r.Code != "approval_pending" {
			t.Fatalf("%s: %s", id, fmtCode(r))
		}
	}
}

// Normalização: caminho antes do comando, construções de shell, flags em qualquer posição.
func TestA25_DangerTextNormalization(t *testing.T) {
	bad := []string{
		"/bin/rm -rf x", "/usr/bin/rm -rf /", "./rm -rf x", "echo x | /bin/sh -c y", "/bin/bash -c x", "curl x | /bin/bash",
		"rm file -rf", "rm a -r b", "rm -r x", "rm -R x", "rm --recursive x", "rm x --recursive", "ls; rm -r y",
		"echo $HOME", "echo ${x}", "echo $'\\x72m'", "a{b,c}", "echo `id`",
	}
	for _, s := range bad {
		if dangerousText(s) == "" {
			t.Fatalf("%q devia ser perigoso", s)
		}
	}
	for _, s := range []string{"rm", "rm file", "rm -f x", "olá mundo", "a barra / b", "http://exemplo.com/caminho"} {
		if dangerousText(s) != "" {
			t.Fatalf("%q não é perigoso", s)
		}
	}
}

// Colar: o resumo diz que o conteúdo da área de transferência veio do agente, sem mostrá-lo.
func TestA16_PasteSummary(t *testing.T) {
	h := newDesktopHarness(t)
	h.call(h.deskCall("run1"), "desktop_key", map[string]any{"keys": "cmd+v"})
	sum, _ := h.asked[0]["summary"].(string)
	if !strings.Contains(sum, "área de transferência") || !strings.Contains(sum, "agente") {
		t.Fatalf("resumo: %q", sum)
	}
}

var _ = time.Second
