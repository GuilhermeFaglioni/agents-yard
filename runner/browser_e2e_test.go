package main

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

// Testes com Chromium real. Rodam só com BROWSER_E2E=1 e após `runner browser-install`.

func e2eManager(t *testing.T) *browserManager {
	if os.Getenv("BROWSER_E2E") != "1" {
		t.Skip("defina BROWSER_E2E=1 (e rode `runner browser-install`) para o teste com Chromium real")
	}
	driver := newPlaywrightDriver()
	t.Cleanup(driver.Shutdown)
	mgr := newBrowserManager(browserManagerOptions{Driver: driver, Home: t.TempDir(), AllowLoopback: true, IdleTimeout: 10 * time.Minute, Emit: func(any) {}})
	t.Cleanup(mgr.Shutdown)
	return mgr
}

func e2eServer(t *testing.T) *httptest.Server {
	mux := http.NewServeMux()
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		c, _ := r.Cookie("sessao")
		valor := "nenhum"
		if c != nil {
			valor = c.Value
		}
		http.SetCookie(w, &http.Cookie{Name: "sessao", Value: "abc123", MaxAge: 3600, Path: "/"})
		fmt.Fprintf(w, `<html><head><title>Página local</title></head><body><h1>Olá</h1><p>cookie=%s</p><form action="/post" method="post"><input name="q"><input type="password" name="p"><button>Ir</button></form></body></html>`, valor)
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	return srv
}

func TestA1_RealChromium(t *testing.T) {
	mgr := e2eManager(t)
	srv := e2eServer(t)
	host := strings.TrimPrefix(srv.URL, "http://")
	c := browserCall{OrgID: "o", AgentID: "a", RunID: "r", Cfg: browserTurnWire{Enabled: true, Domains: []browserDomain{{Domain: "127.0.0.1"}}}}
	r := mgr.Call(context.Background(), c, "browser_open", map[string]any{"url": "http://" + host + "/"}, nil)
	if r.IsError || !strings.Contains(text(r), "Página local") {
		t.Fatalf("open: %s", text(r))
	}
	r = mgr.Call(context.Background(), c, "browser_read", map[string]any{"mode": "both"}, nil)
	if !strings.Contains(text(r), "Olá") || !strings.Contains(text(r), "CONTEUDO_EXTERNO_NAO_CONFIAVEL") {
		t.Fatalf("read: %s", text(r))
	}
	r = mgr.Call(context.Background(), c, "browser_screenshot", map[string]any{}, nil)
	if r.IsError {
		t.Fatalf("screenshot: %s", text(r))
	}
}

func TestA2_RealChromiumCookie(t *testing.T) {
	mgr := e2eManager(t)
	srv := e2eServer(t)
	host := strings.TrimPrefix(srv.URL, "http://")
	mk := func(agent, run string) browserCall {
		return browserCall{OrgID: "o", AgentID: agent, RunID: run, Cfg: browserTurnWire{Enabled: true, Domains: []browserDomain{{Domain: "127.0.0.1"}}}}
	}
	open := func(c browserCall) string {
		r := mgr.Call(context.Background(), c, "browser_open", map[string]any{"url": "http://" + host + "/"}, nil)
		r = mgr.Call(context.Background(), c, "browser_read", map[string]any{}, nil)
		return text(r)
	}
	if got := open(mk("a1", "r1")); !strings.Contains(got, "cookie=nenhum") {
		t.Fatalf("primeira visita: %s", got)
	}
	mgr.RunEnded("r1")
	if got := open(mk("a1", "r2")); !strings.Contains(got, "cookie=abc123") {
		t.Fatalf("o perfil deveria persistir o cookie: %s", got)
	}
	mgr.RunEnded("r2")
	if got := open(mk("a2", "r3")); !strings.Contains(got, "cookie=nenhum") {
		t.Fatalf("outro agente não pode ver o cookie: %s", got)
	}
}

func TestA9_RealChromiumSSRFAndSubmit(t *testing.T) {
	if os.Getenv("BROWSER_E2E") != "1" {
		t.Skip("defina BROWSER_E2E=1")
	}
	srv := e2eServer(t)
	host := strings.TrimPrefix(srv.URL, "http://")
	c := browserCall{OrgID: "o", AgentID: "ssrf", RunID: "r", Cfg: browserTurnWire{Enabled: true, Domains: []browserDomain{{Domain: "127.0.0.1"}}}}
	driver := newPlaywrightDriver()
	t.Cleanup(driver.Shutdown)
	// sem AllowLoopback: o proxy recusa mesmo com o domínio na lista
	strict := newBrowserManager(browserManagerOptions{Driver: driver, Home: t.TempDir(), Emit: func(any) {}})
	t.Cleanup(strict.Shutdown)
	r := strict.Call(context.Background(), c, "browser_open", map[string]any{"url": "http://" + host + "/"}, nil)
	if strings.Contains(text(r), "Página local") {
		t.Fatalf("o proxy deveria recusar loopback: %s", text(r))
	}
	// com loopback liberado: envio por clique em botão exige aprovação e a senha sai mascarada
	mgr := newBrowserManager(browserManagerOptions{Driver: driver, Home: t.TempDir(), AllowLoopback: true, Emit: func(any) {}})
	t.Cleanup(mgr.Shutdown)
	c.AgentID, c.RunID = "form", "r2"
	asked := ""
	approve := func(_ context.Context, tool string, in map[string]any) (string, error) {
		asked = tool
		return "approval_pending", nil
	}
	mgr.Call(context.Background(), c, "browser_open", map[string]any{"url": "http://" + host + "/"}, approve)
	r = mgr.Call(context.Background(), c, "browser_read", map[string]any{"mode": "a11y"}, approve)
	if !strings.Contains(text(r), "button") {
		t.Fatalf("a11y: %s", text(r))
	}
	r = mgr.Call(context.Background(), c, "browser_click", map[string]any{"text": "Ir"}, approve)
	if r.Code != "approval_pending" || asked != "browser_submit" {
		t.Fatalf("clique em envio: %+v %s", r, asked)
	}
}
