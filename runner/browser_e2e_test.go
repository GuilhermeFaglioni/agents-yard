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
	"sync/atomic"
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

// ---- revisão: contornos do portão de envio e SSRF por subrecurso (Chromium real) ----

func e2eBypassServer(t *testing.T, posts *[]string, mu *sync.Mutex) *httptest.Server {
	pages := map[string]string{
		"/js": `<html><body style="margin:0"><form id=f method=POST action="/post"><input name=q value=x></form>
<a href="#" onclick="document.getElementById('f').submit();return false" style="position:absolute;left:20px;top:20px;width:120px;height:40px;display:block">Ir</a></body></html>`,
		"/iframe": `<html><body style="margin:0"><iframe src="/inner" style="position:absolute;left:0;top:0;width:300px;height:120px;border:0"></iframe></body></html>`,
		"/inner":  `<html><body style="margin:0"><form method=POST action="/post"><input name=q value=x><button type=submit style="position:absolute;left:20px;top:20px;width:120px;height:40px">Enviar</button></form></body></html>`,
		"/shadow": `<html><body style="margin:0"><x-btn style="position:absolute;left:20px;top:20px;display:block;width:120px;height:40px"></x-btn>
<script>const r=document.querySelector('x-btn').attachShadow({mode:'open'});r.innerHTML='<form method=POST action="/post" style="margin:0"><button type=submit style="width:120px;height:40px">Enviar</button></form>';</script></body></html>`,
		"/long": `<html><body>` + strings.Repeat("x", 300) + `</body></html>`,
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost {
			mu.Lock()
			*posts = append(*posts, r.URL.Path)
			mu.Unlock()
			fmt.Fprint(w, "<html><body>enviado</body></html>")
			return
		}
		p, ok := pages[r.URL.Path]
		if !ok {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "text/html")
		fmt.Fprint(w, p)
	}))
	t.Cleanup(srv.Close)
	return srv
}

func TestA8_RealChromiumSubmitBypasses(t *testing.T) {
	if os.Getenv("BROWSER_E2E") != "1" {
		t.Skip("defina BROWSER_E2E=1")
	}
	var posts []string
	var mu sync.Mutex
	srv := e2eBypassServer(t, &posts, &mu)
	host := strings.TrimPrefix(srv.URL, "http://")
	driver := newPlaywrightDriver()
	t.Cleanup(driver.Shutdown)
	mgr := newBrowserManager(browserManagerOptions{Driver: driver, Home: t.TempDir(), AllowLoopback: true, Emit: func(any) {}})
	t.Cleanup(mgr.Shutdown)
	cases := []struct {
		name, path string
		tool       string
		args       map[string]any
	}{
		{"form.submit() por JS", "/js", "browser_click", map[string]any{"text": "Ir"}},
		{"x,y em iframe", "/iframe", "browser_click", map[string]any{"x": 50.0, "y": 40.0}},
		{"x,y em shadow DOM", "/shadow", "browser_click", map[string]any{"x": 50.0, "y": 40.0}},
	}
	for i, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			c := browserCall{OrgID: "o", AgentID: fmt.Sprintf("bp%d", i), RunID: fmt.Sprintf("r%d", i), Cfg: browserTurnWire{Enabled: true, Domains: []browserDomain{{Domain: "127.0.0.1"}}}}
			asked := []string{}
			approve := func(_ context.Context, tool string, in map[string]any) (string, error) {
				asked = append(asked, tool)
				return "approval_pending", nil
			}
			mgr.Call(context.Background(), c, "browser_open", map[string]any{"url": "http://" + host + tc.path}, approve)
			r := mgr.Call(context.Background(), c, tc.tool, tc.args, approve)
			time.Sleep(1500 * time.Millisecond)
			mu.Lock()
			defer mu.Unlock()
			if len(posts) != 0 {
				t.Fatalf("POST chegou ao servidor sem aprovação: %v (resultado %s)", posts, text(r))
			}
			if r.Code != "approval_pending" || len(asked) == 0 || asked[len(asked)-1] != "browser_submit" {
				t.Fatalf("esperava pedido browser_submit: %+v %v", r, asked)
			}
		})
	}
}

func TestA9_RealChromiumSubresourcesAndRedirects(t *testing.T) {
	if os.Getenv("BROWSER_E2E") != "1" {
		t.Skip("defina BROWSER_E2E=1")
	}
	var hits int32
	internal := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		atomic.AddInt32(&hits, 1)
		fmt.Fprint(w, "segredo-interno")
	}))
	defer internal.Close()
	site := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/redir":
			http.Redirect(w, r, internal.URL+"/r", http.StatusFound)
		default:
			fmt.Fprintf(w, `<html><head><title>pub</title></head><body>
<img src="%[1]s/img.png"><iframe src="%[1]s/frame"></iframe>
<script>fetch("%[1]s/fetch").catch(()=>{}); fetch("http://10.0.0.1/x").catch(()=>{}); fetch("http://169.254.169.254/latest").catch(()=>{});</script>
</body></html>`, internal.URL)
		}
	}))
	defer site.Close()
	siteAddr := strings.TrimPrefix(site.URL, "http://")
	driver := newPlaywrightDriver()
	t.Cleanup(driver.Shutdown)
	mgr := newBrowserManager(browserManagerOptions{
		Driver: driver, Home: t.TempDir(), Emit: func(any) {},
		Lookup: func(ctx context.Context, host string) ([]net.IP, error) {
			return []net.IP{net.ParseIP("93.184.216.34")}, nil
		},
		Dial: func(ctx context.Context, network, addr string) (net.Conn, error) {
			return (&net.Dialer{}).DialContext(ctx, network, siteAddr)
		},
	})
	t.Cleanup(mgr.Shutdown)
	c := browserCall{OrgID: "o", AgentID: "ssrf2", RunID: "r", Cfg: browserTurnWire{Enabled: true, Domains: []browserDomain{{Domain: "exemplo.com"}}}}
	r := mgr.Call(context.Background(), c, "browser_open", map[string]any{"url": "http://www.exemplo.com/"}, nil)
	if !strings.Contains(text(r), "pub") {
		t.Fatalf("página pública deveria abrir: %s", text(r))
	}
	time.Sleep(1500 * time.Millisecond)
	mgr.Call(context.Background(), c, "browser_open", map[string]any{"url": "http://www.exemplo.com/redir"}, nil)
	time.Sleep(500 * time.Millisecond)
	if n := atomic.LoadInt32(&hits); n != 0 {
		t.Fatalf("o servidor interno recebeu %d requisições (img, iframe, fetch ou redirect)", n)
	}
}

func TestR13_RealChromiumReadMaxChars(t *testing.T) {
	if os.Getenv("BROWSER_E2E") != "1" {
		t.Skip("defina BROWSER_E2E=1")
	}
	var posts []string
	var mu sync.Mutex
	srv := e2eBypassServer(t, &posts, &mu)
	mgr := e2eManager(t)
	c := browserCall{OrgID: "o", AgentID: "rd", RunID: "r", Cfg: browserTurnWire{Enabled: true, Domains: []browserDomain{{Domain: "127.0.0.1"}}}}
	mgr.Call(context.Background(), c, "browser_open", map[string]any{"url": srv.URL + "/long"}, nil)
	r := mgr.Call(context.Background(), c, "browser_read", map[string]any{"maxChars": 50.0}, nil)
	if !strings.Contains(text(r), "[truncado]") {
		t.Fatalf("%s", text(r))
	}
}

func TestB1_RealChromiumApprovalBindsDestination(t *testing.T) {
	if os.Getenv("BROWSER_E2E") != "1" {
		t.Skip("defina BROWSER_E2E=1")
	}
	var posts []string
	var mu sync.Mutex
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost {
			mu.Lock()
			posts = append(posts, r.URL.Path)
			mu.Unlock()
			fmt.Fprint(w, "<html><body>enviado</body></html>")
			return
		}
		fmt.Fprint(w, `<html><body style="margin:0"><form id=f method=POST action="/post"><input name=q value=x><button type=submit style="position:absolute;left:20px;top:20px;width:120px;height:40px" onclick="this.form.action='/post2'">Enviar</button></form></body></html>`)
	}))
	defer srv.Close()
	driver := newPlaywrightDriver()
	t.Cleanup(driver.Shutdown)
	mgr := newBrowserManager(browserManagerOptions{Driver: driver, Home: t.TempDir(), AllowLoopback: true, Emit: func(any) {}})
	t.Cleanup(mgr.Shutdown)
	c := browserCall{OrgID: "o", AgentID: "b1", RunID: "r", Cfg: browserTurnWire{Enabled: true, Domains: []browserDomain{{Domain: "127.0.0.1"}}}}
	// aprovação dada para o formAction visto no clique (/post); o onclick troca para /post2
	approve := func(_ context.Context, tool string, in map[string]any) (string, error) { return "approved", nil }
	mgr.Call(context.Background(), c, "browser_open", map[string]any{"url": srv.URL + "/"}, approve)
	mgr.Call(context.Background(), c, "browser_click", map[string]any{"text": "Enviar"}, approve)
	time.Sleep(1200 * time.Millisecond)
	mu.Lock()
	defer mu.Unlock()
	for _, p := range posts {
		if p == "/post2" {
			t.Fatalf("a aprovação de /post não vale para /post2: %v", posts)
		}
	}
}

func TestB2_RealChromiumClosedShadowKeepsDocument(t *testing.T) {
	if os.Getenv("BROWSER_E2E") != "1" {
		t.Skip("defina BROWSER_E2E=1")
	}
	var posts []string
	var mu sync.Mutex
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost {
			mu.Lock()
			posts = append(posts, r.URL.Path)
			mu.Unlock()
			fmt.Fprint(w, "<html><body>enviado</body></html>")
			return
		}
		fmt.Fprint(w, `<html><head><title>Fechado</title></head><body style="margin:0"><div id=h style="position:absolute;left:20px;top:20px;width:120px;height:40px"><span>x</span></div>
<script>const r=document.getElementById('h').attachShadow({mode:'closed'});r.innerHTML='<form method=POST action="/post" style="margin:0"><button type=submit style="width:120px;height:40px">Enviar</button></form>';</script></body></html>`)
	}))
	defer srv.Close()
	driver := newPlaywrightDriver()
	t.Cleanup(driver.Shutdown)
	mgr := newBrowserManager(browserManagerOptions{Driver: driver, Home: t.TempDir(), AllowLoopback: true, Emit: func(any) {}})
	t.Cleanup(mgr.Shutdown)
	c := browserCall{OrgID: "o", AgentID: "b2", RunID: "r", Cfg: browserTurnWire{Enabled: true, Domains: []browserDomain{{Domain: "127.0.0.1"}}}}
	status := "approval_pending"
	approve := func(_ context.Context, tool string, in map[string]any) (string, error) { return status, nil }
	mgr.Call(context.Background(), c, "browser_open", map[string]any{"url": srv.URL + "/"}, approve)
	r := mgr.Call(context.Background(), c, "browser_click", map[string]any{"x": 50.0, "y": 40.0}, approve)
	if r.Code != "approval_pending" {
		t.Fatalf("esperava pedido de envio: %+v %s", r, text(r))
	}
	// o documento foi preservado (nada de chrome-error) e a repetição depois da aprovação funciona
	rd := mgr.Call(context.Background(), c, "browser_read", map[string]any{}, approve)
	if !strings.Contains(text(rd), "Fechado") {
		t.Fatalf("documento perdido: %s", text(rd))
	}
	status = "approved"
	mgr.Call(context.Background(), c, "browser_click", map[string]any{"x": 50.0, "y": 40.0}, approve)
	r = mgr.Call(context.Background(), c, "browser_click", map[string]any{"x": 50.0, "y": 40.0}, approve)
	time.Sleep(1200 * time.Millisecond)
	mu.Lock()
	defer mu.Unlock()
	if len(posts) == 0 {
		t.Fatalf("após aprovar e repetir, o POST deveria chegar: %s", text(r))
	}
}
