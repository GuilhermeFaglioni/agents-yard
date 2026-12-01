package main

import (
	"context"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"
)

// ---- unidade: política de redirecionamento e GET suspeito ----

func TestRD_DecideRedirect(t *testing.T) {
	guard := func(raw string) NavVerdict {
		return decideNav(raw, browserTurnWire{Domains: []browserDomain{{Domain: "exemplo.com"}}}, nil)
	}
	cases := []struct {
		name    string
		in      redirectInput
		blocked string // "", "approval" ou "submit"
	}{
		{"GET 302 para host da lista", redirectInput{Method: "GET", Status: 302, From: "https://exemplo.com/a", Location: "/b", TopLevel: true}, ""},
		{"GET 302 para host fora da lista", redirectInput{Method: "GET", Status: 302, From: "https://exemplo.com/a", Location: "https://atacante.net/x", TopLevel: true}, "approval"},
		{"GET 308 relativo fora", redirectInput{Method: "GET", Status: 308, From: "https://exemplo.com/a", Location: "//atacante.net/x", TopLevel: true}, "approval"},
		{"subframe GET fora da lista", redirectInput{Method: "GET", Status: 302, From: "https://exemplo.com/a", Location: "https://atacante.net/x"}, ""},
		{"POST 302 vira GET para host da lista", redirectInput{Method: "POST", Status: 302, From: "https://exemplo.com/p", Location: "/ok", TopLevel: true}, ""},
		{"POST 307 mesmo host sem armar", redirectInput{Method: "POST", Status: 307, From: "https://exemplo.com/p", Location: "/p3", TopLevel: true}, "submit"},
		{"POST 308 outro host", redirectInput{Method: "POST", Status: 308, From: "https://exemplo.com/p", Location: "https://outro.exemplo.com/p", TopLevel: true}, "submit"},
		{"POST 307 para destino armado", redirectInput{Method: "POST", Status: 307, From: "https://exemplo.com/p", Location: "/p3?x=1", TopLevel: true, SubmitArmed: "https://exemplo.com/p3"}, ""},
		{"POST 307 em domínio livre", redirectInput{Method: "POST", Status: 307, From: "https://exemplo.com/p", Location: "/p3", TopLevel: true, SubmitFree: func(string) bool { return true }}, ""},
		{"POST 307 em subframe", redirectInput{Method: "POST", Status: 307, From: "https://exemplo.com/p", Location: "https://atacante.net/x"}, "submit"},
	}
	for _, tc := range cases {
		tc.in.Guard = guard
		v := decideRedirect(tc.in)
		got := ""
		if v.Blocked != nil {
			got = v.Blocked.Kind
		}
		if got != tc.blocked || (v.Action == "continue") != (tc.blocked == "") {
			t.Errorf("%s: %+v", tc.name, v)
		}
	}
}

func TestRD_GetWithQueryFromScriptIsSubmit(t *testing.T) {
	allow := func(string) NavVerdict { return NavVerdict{Kind: "allow"} }
	base := routeInput{URL: "https://exemplo.com/s?q=segredo", Method: "GET", Navigation: true, TopLevel: true, Guard: allow, SecFetchSite: "same-origin"}
	if v := decideRoute(base); v.Blocked == nil || v.Blocked.Kind != "submit" {
		t.Fatalf("GET com query disparado por script sem ativação do usuário: %+v", v)
	}
	user := base
	user.SecFetchUser = "?1"
	if v := decideRoute(user); v.Action != "continue" {
		t.Fatalf("clique do usuário (controle de envio já passou pelo portão): %+v", v)
	}
	direct := base
	direct.SecFetchSite = "none"
	if v := decideRoute(direct); v.Action != "continue" {
		t.Fatalf("browser_open com query: %+v", v)
	}
	noQuery := base
	noQuery.URL = "https://exemplo.com/s"
	if v := decideRoute(noQuery); v.Action != "continue" {
		t.Fatalf("sem query: %+v", v)
	}
	free := base
	free.SubmitFree = func(string) bool { return true }
	if v := decideRoute(free); v.Action != "continue" {
		t.Fatalf("domínio livre: %+v", v)
	}
	armed := base
	armed.SubmitArmed = "https://exemplo.com/s"
	if v := decideRoute(armed); v.Action != "continue" {
		t.Fatalf("destino armado: %+v", v)
	}
}

// ---- E2E com Chromium real ----

type rdRig struct {
	mu    sync.Mutex
	hits  []string // "MÉTODO host caminho"
	tls   bool
	port  string
	srv   *httptest.Server
	mkLoc func(rig *rdRig, path string) string
}

func (r *rdRig) scheme() string {
	if r.tls {
		return "https"
	}
	return "http"
}

func (r *rdRig) other(path string) string {
	return fmt.Sprintf("%s://otro.exemplo.test:%s%s", r.scheme(), r.port, path)
}

func (r *rdRig) hitsTo(sub string) int {
	r.mu.Lock()
	defer r.mu.Unlock()
	n := 0
	for _, h := range r.hits {
		if strings.Contains(h, sub) {
			n++
		}
	}
	return n
}

func newRDRig(t *testing.T, tls bool, redirectStatus int) *rdRig {
	rig := &rdRig{tls: tls}
	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		rig.mu.Lock()
		rig.hits = append(rig.hits, r.Method+" "+r.Host+" "+r.URL.Path)
		rig.mu.Unlock()
		switch {
		case r.URL.Path == "/r": // GET redireciona para outro host
			w.Header().Set("Location", rig.other("/x"))
			w.WriteHeader(redirectStatus)
		case r.URL.Path == "/f": // formulário POST
			w.Header().Set("Content-Type", "text/html")
			fmt.Fprint(w, `<html><head><title>Form</title></head><body style="margin:0"><form method=POST action="/post"><input name=q value=segredo><button type=submit style="position:absolute;left:20px;top:20px;width:120px;height:40px">Enviar</button></form></body></html>`)
		case r.URL.Path == "/post" && r.Method == http.MethodPost: // POST redireciona (307/308) para outro host
			w.Header().Set("Location", rig.other("/post2"))
			w.WriteHeader(redirectStatus)
		case r.URL.Path == "/posts" && r.Method == http.MethodPost: // mesmo host
			w.Header().Set("Location", "/post3")
			w.WriteHeader(redirectStatus)
		case r.URL.Path == "/fs":
			w.Header().Set("Content-Type", "text/html")
			fmt.Fprint(w, `<html><head><title>Form</title></head><body style="margin:0"><form method=POST action="/posts"><input name=q value=segredo><button type=submit style="position:absolute;left:20px;top:20px;width:120px;height:40px">Enviar</button></form></body></html>`)
		case r.URL.Path == "/g": // form GET enviado por JS
			w.Header().Set("Content-Type", "text/html")
			fmt.Fprint(w, `<html><head><title>GET</title></head><body style="margin:0"><form id=f method=GET action="/search"><input name=q value=segredo></form><a href="#" onclick="document.getElementById('f').submit();return false" style="position:absolute;left:20px;top:20px;width:120px;height:40px;display:block">Buscar</a></body></html>`)
		default:
			w.Header().Set("Content-Type", "text/html")
			fmt.Fprint(w, "<html><head><title>Outro</title></head><body>conteudo</body></html>")
		}
	})
	if tls {
		rig.srv = httptest.NewTLSServer(handler)
	} else {
		rig.srv = httptest.NewServer(handler)
	}
	t.Cleanup(rig.srv.Close)
	host := strings.TrimPrefix(strings.TrimPrefix(rig.srv.URL, "http://"), "https://")
	rig.port = host[strings.LastIndex(host, ":")+1:]
	return rig
}

func rdManager(t *testing.T) *browserManager {
	if os.Getenv("BROWSER_E2E") != "1" {
		t.Skip("defina BROWSER_E2E=1")
	}
	driver := newPlaywrightDriver()
	t.Cleanup(driver.Shutdown)
	mgr := newBrowserManager(browserManagerOptions{
		Driver: driver, Home: t.TempDir(), AllowLoopback: true, InsecureTLS: true, Emit: func(any) {},
		Lookup: func(ctx context.Context, h string) ([]net.IP, error) { return []net.IP{net.ParseIP("127.0.0.1")}, nil },
	})
	t.Cleanup(mgr.Shutdown)
	return mgr
}

// answers: respostas para browser_submit em sequência (o resto é "approval_pending")
func rdApprove(answers ...string) (approvalFunc, *[]string) {
	var asked []string
	i := 0
	return func(_ context.Context, tool string, in map[string]any) (string, error) {
		asked = append(asked, tool)
		if tool == "browser_submit" && i < len(answers) {
			i++
			return answers[i-1], nil
		}
		return "approval_pending", nil
	}, &asked
}

func rdCall(agent string) browserCall {
	return browserCall{OrgID: "o", AgentID: agent, RunID: "r", Cfg: browserTurnWire{Enabled: true, Domains: []browserDomain{{Domain: "127.0.0.1"}}}}
}

func TestRD_RealChromiumGetRedirectOutsideAllowlist(t *testing.T) {
	for _, tls := range []bool{false, true} {
		for _, status := range []int{302, 307, 308} {
			name := fmt.Sprintf("tls=%v/%d", tls, status)
			t.Run(name, func(t *testing.T) {
				mgr := rdManager(t)
				rig := newRDRig(t, tls, status)
				approve, asked := rdApprove()
				c := rdCall(fmt.Sprintf("g%v%d", tls, status))
				r := mgr.Call(context.Background(), c, "browser_open", map[string]any{"url": rig.scheme() + "://127.0.0.1:" + rig.port + "/r"}, approve)
				time.Sleep(500 * time.Millisecond)
				if rig.hitsTo("otro.exemplo.test") != 0 {
					t.Fatalf("o hop fora da lista foi requisitado sem aprovação: %v", rig.hits)
				}
				if r.Code != "approval_pending" || len(*asked) == 0 || (*asked)[0] != "browser_navigate" {
					t.Fatalf("esperava pedido browser_navigate: %+v %v", r, *asked)
				}
			})
		}
	}
}

func TestRD_RealChromiumPostRedirectNeedsNewApproval(t *testing.T) {
	for _, tls := range []bool{false, true} {
		for _, status := range []int{307, 308} {
			for _, path := range []string{"/f", "/fs"} { // /f: outro host; /fs: mesmo host
				name := fmt.Sprintf("tls=%v/%d%s", tls, status, path)
				t.Run(name, func(t *testing.T) {
					mgr := rdManager(t)
					rig := newRDRig(t, tls, status)
					approve, asked := rdApprove("approved")
					c := rdCall(fmt.Sprintf("p%v%d%s", tls, status, strings.TrimPrefix(path, "/")))
					mgr.Call(context.Background(), c, "browser_open", map[string]any{"url": rig.scheme() + "://127.0.0.1:" + rig.port + path}, approve)
					r := mgr.Call(context.Background(), c, "browser_click", map[string]any{"text": "Enviar"}, approve)
					time.Sleep(800 * time.Millisecond)
					if rig.hitsTo("otro.exemplo.test") != 0 || rig.hitsTo("/post3") != 0 {
						t.Fatalf("o corpo do POST seguiu o redirecionamento sem aprovação: %v", rig.hits)
					}
					if r.Code != "approval_pending" || len(*asked) < 2 {
						t.Fatalf("o destino do redirecionamento deveria pedir nova aprovação: %+v %v", r, *asked)
					}
				})
			}
		}
	}
}

func TestRD_RealChromiumScriptedGetFormIsSubmit(t *testing.T) {
	mgr := rdManager(t)
	rig := newRDRig(t, false, 302)
	approve, asked := rdApprove()
	c := rdCall("getform")
	mgr.Call(context.Background(), c, "browser_open", map[string]any{"url": "http://127.0.0.1:" + rig.port + "/g"}, approve)
	r := mgr.Call(context.Background(), c, "browser_click", map[string]any{"text": "Buscar"}, approve)
	time.Sleep(500 * time.Millisecond)
	if rig.hitsTo("/search") != 0 {
		t.Fatalf("o GET com campos do usuário saiu sem aprovação: %v", rig.hits)
	}
	if r.Code != "approval_pending" || len(*asked) == 0 || (*asked)[len(*asked)-1] != "browser_submit" {
		t.Fatalf("%+v %v", r, *asked)
	}
}

func TestRD_RealChromiumClickDoesNotWaitFixedDelay(t *testing.T) {
	mgr := rdManager(t)
	rig := newRDRig(t, false, 302)
	approve, _ := rdApprove()
	c := rdCall("fast")
	mgr.Call(context.Background(), c, "browser_open", map[string]any{"url": "http://127.0.0.1:" + rig.port + "/f"}, approve)
	start := time.Now()
	mgr.Call(context.Background(), c, "browser_click", map[string]any{"x": 600.0, "y": 600.0}, approve) // clique em área vazia
	if d := time.Since(start); d > 250*time.Millisecond {
		t.Fatalf("clique sem navegação não deveria esperar o prazo fixo: %v", d)
	}
}
