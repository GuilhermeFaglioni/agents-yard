package main

import (
	"context"
	"net"
	"path/filepath"
	"testing"
	"time"
)

func TestB1_DecideRouteBindsDestination(t *testing.T) {
	allow := func(string) NavVerdict { return NavVerdict{Kind: "allow"} }
	armed := "https://exemplo.com/post"
	cases := []struct {
		name    string
		url     string
		blocked bool
	}{
		{"mesmo destino", "https://exemplo.com/post", false},
		{"mesmo destino com query", "https://exemplo.com/post?x=1", false},
		{"outro caminho", "https://exemplo.com/post2", true},
		{"outro domínio", "https://outro.com/post", true},
	}
	for _, tc := range cases {
		v := decideRoute(routeInput{URL: tc.url, Method: "POST", Navigation: true, Guard: allow, SubmitArmed: armed})
		if (v.Action == "abort") != tc.blocked {
			t.Errorf("%s: %+v", tc.name, v)
		}
	}
}

func TestB1_ApprovalArmsStrippedFormActionOnly(t *testing.T) {
	h := newBrowserHarness(t)
	h.driver.setup = submitSetup
	c := baseCall("run1")
	openPage(t, h, c, "https://exemplo.com/f")
	h.approvals["browser_submit"] = "approved"
	h.call(c, "browser_click", map[string]any{"ref": "e1"})
	s := h.driver.last()
	if s.armedAtClick != "https://exemplo.com/post" {
		t.Fatalf("armado com o destino sem query: %q", s.armedAtClick)
	}
	if s.armedDest != "" {
		t.Fatalf("o armamento é limpo ao fim da chamada: %q", s.armedDest)
	}
}

func TestB2_ChromeErrorIsNotFormatted(t *testing.T) {
	h := newBrowserHarness(t)
	h.driver.setup = func(s *fakeSession) {
		s.elements["e1"] = ElementInfo{Tag: "div"}
		s.pageURL = "chrome-error://chromewebdata/"
	}
	c := baseCall("run1")
	openPage(t, h, c, "https://exemplo.com/")
	r := h.call(c, "browser_click", map[string]any{"ref": "e1"})
	if !r.IsError || r.Code != "browser_navigation_failed" {
		t.Fatalf("%+v", r)
	}
}

func TestB6_NAT64EmbeddedIPv4(t *testing.T) {
	for s, want := range map[string]bool{"64:ff9b::7f00:1": true, "64:ff9b::a00:1": true, "64:ff9b::a9fe:a9fe": true, "64:ff9b::808:808": false} {
		if isBlockedIP(net.ParseIP(s)) != want {
			t.Errorf("%s: esperado bloqueado=%v", s, want)
		}
	}
}

func TestB8_ShutdownDuringLaunch(t *testing.T) {
	h := newBrowserHarness(t)
	h.driver.gate = make(chan struct{})
	h.driver.entered = make(chan struct{}, 1)
	res := make(chan toolResult, 1)
	go func() { res <- openPage(t, h, baseCall("run1"), "https://exemplo.com/") }()
	<-h.driver.entered
	h.mgr.Shutdown()
	close(h.driver.gate)
	r := <-res
	if r.Code != "browser_closed" || !h.driver.last().isClosed() {
		t.Fatalf("sessão lançada após o shutdown deve fechar: %+v", r)
	}
}

func TestB9_StopDoesNotBlockReader(t *testing.T) {
	h := newBrowserHarness(t)
	openPage(t, h, baseCall("run1"), "https://exemplo.com/")
	release := make(chan struct{})
	h.driver.last().closeHook = func() { <-release }
	start := time.Now()
	handleBrowserFrame(h.mgr, "screen.stop", []byte(`{"runId":"run1","sessionKind":"browser","reason":"stopped_by_user"}`))
	if time.Since(start) > 200*time.Millisecond {
		t.Fatal("screen.stop não pode bloquear a leitura do websocket")
	}
	close(release)
	h.mgr.Flush()
	if e := h.of("ended"); len(e) != 1 || e[0].(screenEndedOut).Reason != "stopped_by_user" {
		t.Fatalf("%+v", e)
	}
}

func hostileTgz(t *testing.T, name string) []byte {
	return makeTgz(t, map[string]string{"package/cli.js": "//cli", name: "x"})
}

func TestB4_UntarRejectsHostileEntries(t *testing.T) {
	for _, name := range []string{"package/..\\evil", "package/a\\b"} {
		t.Run(name, func(t *testing.T) {
			npm := hostileTgz(t, name)
			node := t.TempDir() + "/node"
			writeFile(t, node)
			r := newInstallRig(t, npm, nil, "", node, "v20.1.0")
			err := installDriver(context.Background(), r.cfg)
			if err == nil {
				t.Fatalf("entrada hostil %q deveria falhar", name)
			}
			if fileExists(r.cfg.Dir) {
				t.Fatal("nada instalado após falha")
			}
		})
	}
}

func TestB4_TraversalOutsidePackageIsIgnored(t *testing.T) {
	for _, name := range []string{"package/../../evil", "/etc/passwd", "package//abs/../../x"} {
		npm := hostileTgz(t, name)
		node := t.TempDir() + "/node"
		writeFile(t, node)
		r := newInstallRig(t, npm, nil, "", node, "v20.1.0")
		if err := installDriver(context.Background(), r.cfg); err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		parent := filepath.Dir(r.cfg.Dir)
		for _, f := range []string{"evil", "x", "passwd"} {
			if fileExists(filepath.Join(parent, f)) || fileExists(filepath.Join(r.cfg.Dir, f)) {
				t.Fatalf("%s: arquivo escapou: %s", name, f)
			}
		}
	}
}
