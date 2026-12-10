package main

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
)

// I2 (unidade): um bloqueio assíncrono pendente aparece na próxima chamada, qualquer que seja a ferramenta.
func TestI2_PendingBlockSurfacesOnAnyTool(t *testing.T) {
	for _, tool := range []string{"browser_read", "browser_tabs", "browser_screenshot", "browser_open", "browser_click", "browser_type"} {
		t.Run(tool, func(t *testing.T) {
			h := newBrowserHarness(t)
			h.driver.setup = func(s *fakeSession) { s.elements["e1"] = ElementInfo{Tag: "input"} }
			c := baseCall("run1")
			openPage(t, h, c, "https://exemplo.com/")
			h.driver.last().pending = &NavVerdict{Kind: "approval", Domain: "atacante.exemplo", URL: "https://atacante.exemplo/x", RawURL: "https://atacante.exemplo/x?q=1"}
			args := map[string]any{"url": "https://exemplo.com/", "ref": "e1", "text": "x", "action": "list"}
			r := h.call(c, tool, args)
			if r.Code != "approval_pending" || len(h.askedTool) == 0 || h.askedTool[0] != "browser_navigate" {
				t.Fatalf("o bloqueio pendente deveria pedir aprovação: %+v %v", r, h.askedTool)
			}
		})
	}
}

func TestI2_PendingSubmitSurfaces(t *testing.T) {
	h := newBrowserHarness(t)
	c := baseCall("run1")
	openPage(t, h, c, "https://exemplo.com/")
	h.driver.last().pending = &NavVerdict{Kind: "submit", Domain: "exemplo.com", URL: "https://exemplo.com/post", RawURL: "https://exemplo.com/post"}
	r := h.call(c, "browser_read", map[string]any{})
	if r.Code != "approval_pending" || h.askedTool[0] != "browser_submit" {
		t.Fatalf("%+v %v", r, h.askedTool)
	}
}

// ---- E2E ----

type r4Rig struct {
	mu   sync.Mutex
	hits []string
	srv  *httptest.Server
	port string
}

func (r *r4Rig) count(sub string) int {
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

func newR4Rig(t *testing.T) *r4Rig {
	rig := &r4Rig{}
	rig.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		rig.mu.Lock()
		body := ""
		if r.Method == http.MethodPost {
			r.ParseForm()
			body = " q=" + r.PostForm.Get("q")
		}
		rig.hits = append(rig.hits, r.Method+" "+r.Host+" "+r.URL.RequestURI()+body)
		rig.mu.Unlock()
		w.Header().Set("Content-Type", "text/html")
		switch r.URL.Path {
		case "/links":
			fmt.Fprint(w, `<html><head><title>L</title></head><body style="margin:0">
<a id=lnk href="/dead?q=SECRET" onclick="return false" style="position:absolute;left:20px;top:20px;width:120px;height:30px;display:block">Link</a>
<button id=nav onclick="location.href='/dead?q=SECRET'" style="position:absolute;left:20px;top:80px;width:120px;height:30px">Nav</button></body></html>`)
		case "/meta":
			fmt.Fprintf(w, `<html><head><title>M</title><meta http-equiv="refresh" content="1;url=http://otro.exemplo.test:%s/x"></head><body>meta</body></html>`, rig.port)
		case "/loop":
			http.Redirect(w, r, "/loop", http.StatusFound)
		case "/a":
			http.Redirect(w, r, "/b?x=1", http.StatusFound)
		case "/b":
			fmt.Fprint(w, "<html><head><title>Final B</title></head><body>b</body></html>")
		case "/form":
			fmt.Fprint(w, `<html><head><title>F</title></head><body style="margin:0"><form method=POST action="/post"><input name=q value=segredo><button type=submit style="position:absolute;left:20px;top:20px;width:120px;height:40px">Enviar</button></form></body></html>`)
		case "/post":
			w.Header().Set("Location", "/post3")
			w.WriteHeader(307)
		default:
			fmt.Fprint(w, "<html><head><title>Fim</title></head><body>fim</body></html>")
		}
	}))
	t.Cleanup(rig.srv.Close)
	host := strings.TrimPrefix(rig.srv.URL, "http://")
	rig.port = host[strings.LastIndex(host, ":")+1:]
	return rig
}

func TestI1_RealChromiumLinkMarkerIsSingleUse(t *testing.T) {
	mgr := rdManager(t)
	rig := newR4Rig(t)
	approve, asked := rdApprove()
	c := rdCall("i1")
	mgr.Call(context.Background(), c, "browser_open", map[string]any{"url": rig.srv.URL + "/links"}, approve)
	mgr.Call(context.Background(), c, "browser_click", map[string]any{"text": "Link"}, approve) // não navega (onclick cancela)
	r := mgr.Call(context.Background(), c, "browser_click", map[string]any{"text": "Nav"}, approve)
	time.Sleep(600 * time.Millisecond)
	if rig.count("/dead") != 0 {
		t.Fatalf("o marcador do clique anterior liberou a navegação por script: %v", rig.hits)
	}
	if r.Code != "approval_pending" || len(*asked) == 0 {
		t.Fatalf("%+v %v", r, *asked)
	}
}

func TestI2_RealChromiumMetaRefreshBlockSurfaces(t *testing.T) {
	mgr := rdManager(t)
	rig := newR4Rig(t)
	approve, asked := rdApprove()
	c := rdCall("i2")
	mgr.Call(context.Background(), c, "browser_open", map[string]any{"url": rig.srv.URL + "/meta"}, approve)
	time.Sleep(2 * time.Second)
	r := mgr.Call(context.Background(), c, "browser_read", map[string]any{}, approve)
	if r.Code != "approval_pending" || len(*asked) == 0 || (*asked)[0] != "browser_navigate" {
		t.Fatalf("o meta refresh bloqueado deveria aparecer na próxima chamada: %+v %v", r, *asked)
	}
	if rig.count("otro.exemplo.test") != 0 {
		t.Fatalf("%v", rig.hits)
	}
}

func TestI3_RealChromiumRedirectLoopIsCut(t *testing.T) {
	mgr := rdManager(t)
	rig := newR4Rig(t)
	approve, _ := rdApprove()
	c := rdCall("i3")
	start := time.Now()
	r := mgr.Call(context.Background(), c, "browser_open", map[string]any{"url": rig.srv.URL + "/loop"}, approve)
	if r.Code != "browser_url_blocked" {
		t.Fatalf("laço de redirecionamento deveria ser cortado: %+v %s", r, text(r))
	}
	if n := rig.count("GET"); n > 25 || time.Since(start) > 20*time.Second {
		t.Fatalf("máx. 20 saltos: %d requisições em %v", n, time.Since(start))
	}
}

func TestI3_RealChromiumAllowedChainReturnsFinalPage(t *testing.T) {
	mgr := rdManager(t)
	rig := newR4Rig(t)
	approve, _ := rdApprove()
	c := rdCall("i3b")
	r := mgr.Call(context.Background(), c, "browser_open", map[string]any{"url": rig.srv.URL + "/a"}, approve)
	if r.IsError || !strings.Contains(text(r), "Final B") {
		t.Fatalf("browser_open deveria devolver a página final do encadeamento: %s", text(r))
	}
}

func TestI4_RealChromiumPostRedirectFormResubmit(t *testing.T) {
	mgr := rdManager(t)
	rig := newR4Rig(t)
	approve, _ := rdApprove()
	c := rdCall("i4")
	c.Cfg.Domains = []browserDomain{{Domain: "127.0.0.1", FreeActions: true}}
	mgr.Call(context.Background(), c, "browser_open", map[string]any{"url": rig.srv.URL + "/form"}, approve)
	done := make(chan struct{})
	go func() {
		mgr.Call(context.Background(), c, "browser_click", map[string]any{"text": "Enviar"}, approve)
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(20 * time.Second):
		t.Fatal("o reenvio do 307 travou (HeaderValue dentro do handler)")
	}
	time.Sleep(500 * time.Millisecond)
	if rig.count("POST") < 2 || rig.count("/post3 q=segredo") != 1 {
		t.Fatalf("o corpo deveria chegar ao destino do 307: %v", rig.hits)
	}
}
