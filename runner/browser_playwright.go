package main

import (
	"context"
	"encoding/json"
	"fmt"
	"html"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/playwright-community/playwright-go"
)

// Driver real (playwright-go + Chromium). O driver do Playwright vem embutido; o Chromium não:
// `runner browser-install` o baixa.

type playwrightDriver struct {
	mu sync.Mutex
	pw *playwright.Playwright
}

func newPlaywrightDriver() *playwrightDriver { return &playwrightDriver{} }

func (d *playwrightDriver) start() (*playwright.Playwright, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.pw != nil {
		return d.pw, nil
	}
	dir := driverDir()
	if !driverReady(dir) {
		return nil, fmt.Errorf("driver do Playwright não instalado; rode `runner browser-install`")
	}
	pw, err := playwright.Run(&playwright.RunOptions{DriverDirectory: dir, SkipInstallBrowsers: true})
	if err != nil {
		return nil, err
	}
	d.pw = pw
	return pw, nil
}

func (d *playwrightDriver) Installed() (bool, string) {
	pw, err := d.start()
	if err != nil {
		return false, ""
	}
	path := pw.Chromium.ExecutablePath()
	if _, err := os.Stat(path); err != nil {
		return false, ""
	}
	// .../chromium-1234/chrome-mac/... -> "chromium-1234"
	for _, part := range strings.Split(filepath.ToSlash(path), "/") {
		if strings.HasPrefix(part, "chromium") {
			return true, part
		}
	}
	return true, ""
}

func (d *playwrightDriver) Shutdown() {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.pw != nil {
		_ = d.pw.Stop()
		d.pw = nil
	}
}

type pwSession struct {
	bctx        playwright.BrowserContext
	mu          sync.Mutex
	page        playwright.Page
	guard       func(string) NavVerdict
	free        func(string) bool
	armed       string
	routeCh     chan struct{}
	navSeen     int
	inflight    int
	redirectOK  map[string]int // 1 = navegação legítima (open/link), 2 = salto de redirecionamento validado
	redirecting int
	hops        hopTracker
	lastStatus  int
	blocked     *NavVerdict
	tabIDs      map[playwright.Page]string
	nextTabID   uint64
}

func (d *playwrightDriver) Launch(ctx context.Context, opts LaunchOptions) (BrowserSession, error) {
	pw, err := d.start()
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(opts.ProfileDir, 0o700); err != nil {
		return nil, err
	}
	bctx, err := pw.Chromium.LaunchPersistentContext(opts.ProfileDir, playwright.BrowserTypeLaunchPersistentContextOptions{
		Headless:          playwright.Bool(true),
		AcceptDownloads:   playwright.Bool(false),
		Args:              chromiumArgs(opts.ProxyURL),
		Viewport:          &playwright.Size{Width: 1280, Height: 800},
		Proxy:             &playwright.Proxy{Server: opts.ProxyURL},
		IgnoreHttpsErrors: playwright.Bool(opts.InsecureTLS),
	})
	if err != nil {
		return nil, err
	}
	s := &pwSession{bctx: bctx, routeCh: make(chan struct{}, 1)}
	if err := bctx.Route("**/*", s.route); err != nil {
		_ = bctx.Close()
		return nil, err
	}
	bctx.OnPage(func(p playwright.Page) {
		s.mu.Lock()
		s.page = p
		s.mu.Unlock()
		if pages := bctx.Pages(); len(pages) > browserMaxTabs {
			go func() { _ = p.Close() }()
			s.mu.Lock()
			s.page = pages[0]
			s.mu.Unlock()
		}
	})
	pages := bctx.Pages()
	if len(pages) > 0 {
		s.page = pages[0]
	} else if s.page, err = bctx.NewPage(); err != nil {
		_ = bctx.Close()
		return nil, err
	}
	return s, nil
}

type routeInput struct {
	URL, Method  string
	Navigation   bool // requisição de navegação (documento ou frame)
	TopLevel     bool
	Guard        func(string) NavVerdict
	SubmitFree   func(string) bool
	SubmitArmed  string // destino (URL sem query) liberado para UM POST
	SecFetchSite string
	SecFetchUser string
	RedirectOK   bool // destino já validado como salto de redirecionamento
}

type routeVerdict struct {
	Action  string // continue | abort
	Blocked *NavVerdict
}

// decideRoute concentra a política de rede do navegador (testável sem Chromium):
// navegação de topo passa pelo guarda (sem guarda = fail-closed), e todo POST de navegação,
// em qualquer frame, exige aprovação de envio, salvo domínio com ações livres.
func decideRoute(in routeInput) routeVerdict {
	scheme := strings.ToLower(strings.SplitN(in.URL, ":", 2)[0])
	if in.Navigation && in.TopLevel {
		if in.Guard == nil {
			return routeVerdict{Action: "abort", Blocked: &NavVerdict{Kind: "blocked", Code: "browser_url_blocked"}}
		}
		if scheme != "about" {
			if v := in.Guard(in.URL); v.Kind != "allow" {
				return routeVerdict{Action: "abort", Blocked: &v}
			}
		}
	} else {
		switch scheme {
		case "http", "https", "ws", "wss", "data", "blob", "about":
		default:
			return routeVerdict{Action: "abort"}
		}
	}
	if in.Navigation && strings.EqualFold(in.Method, "POST") && stripQuery(in.URL) != in.SubmitArmed && !(in.SubmitFree != nil && in.SubmitFree(in.URL)) {
		return routeVerdict{Action: "abort", Blocked: &NavVerdict{Kind: "submit", Domain: hostOf(in.URL), URL: stripQuery(in.URL), RawURL: in.URL}}
	}
	// GET com query disparado por script (sem ativação do usuário) pode ser um formulário GET com dados: conta como envio
	if in.Navigation && in.TopLevel && !in.RedirectOK && strings.EqualFold(in.Method, "GET") && strings.Contains(in.URL, "?") &&
		in.SecFetchSite != "none" && in.SecFetchUser != "?1" && stripQuery(in.URL) != in.SubmitArmed && !(in.SubmitFree != nil && in.SubmitFree(in.URL)) {
		return routeVerdict{Action: "abort", Blocked: &NavVerdict{Kind: "submit", Domain: hostOf(in.URL), URL: stripQuery(in.URL), RawURL: in.URL}}
	}
	return routeVerdict{Action: "continue"}
}

type redirectInput struct {
	Method, From, Location string
	Status                 int
	TopLevel               bool
	Guard                  func(string) NavVerdict
	SubmitFree             func(string) bool
	SubmitArmed            string
}

// decideRedirect valida cada salto 3xx antes de ele ser seguido (o Chromium não passa saltos de
// redirecionamento pelo route, então o runner os resolve, um a um, em route.Fetch).
func decideRedirect(in redirectInput) routeVerdict {
	base, err := url.Parse(in.From)
	ref, err2 := url.Parse(in.Location)
	if err != nil || err2 != nil {
		return routeVerdict{Action: "abort", Blocked: &NavVerdict{Kind: "invalid", Code: "browser_url_invalid"}}
	}
	destURL := base.ResolveReference(ref)
	dest := destURL.String()
	if sc := strings.ToLower(destURL.Scheme); sc != "http" && sc != "https" {
		return routeVerdict{Action: "abort", Blocked: &NavVerdict{Kind: "blocked", Code: "browser_url_blocked"}}
	}
	keepsBody := (in.Status == 307 || in.Status == 308) && !strings.EqualFold(in.Method, "GET") && !strings.EqualFold(in.Method, "HEAD")
	if keepsBody && stripQuery(dest) != in.SubmitArmed && !(in.SubmitFree != nil && in.SubmitFree(dest)) {
		return routeVerdict{Action: "abort", Blocked: &NavVerdict{Kind: "submit", Domain: hostOf(dest), URL: stripQuery(dest), RawURL: dest}}
	}
	if in.TopLevel {
		if in.Guard == nil {
			return routeVerdict{Action: "abort", Blocked: &NavVerdict{Kind: "blocked", Code: "browser_url_blocked"}}
		}
		if v := in.Guard(dest); v.Kind != "allow" {
			return routeVerdict{Action: "abort", Blocked: &v}
		}
	}
	return routeVerdict{Action: "continue"}
}

func (s *pwSession) route(r playwright.Route) {
	req := r.Request()
	s.mu.Lock()
	in := routeInput{
		URL: req.URL(), Method: req.Method(), Navigation: req.IsNavigationRequest(),
		Guard: s.guard, SubmitFree: s.free, SubmitArmed: s.armed,
	}
	s.mu.Unlock()
	in.TopLevel = in.Navigation && req.Frame() != nil && req.Frame().ParentFrame() == nil
	if in.Navigation {
		defer s.decided()
		for k, v := range req.Headers() { // AllHeaders() bloqueia dentro do handler
			switch strings.ToLower(k) {
			case "sec-fetch-site":
				in.SecFetchSite = v
			case "sec-fetch-user":
				in.SecFetchUser = v
			}
		}
		s.mu.Lock()
		s.navSeen++
		s.inflight++
		key := normURL(in.URL)
		kind := s.redirectOK[key]
		delete(s.redirectOK, key)
		in.RedirectOK = kind != 0
		if kind == 2 && s.redirecting > 0 {
			s.redirecting--
		}
		s.mu.Unlock()
	}
	v := decideRoute(in)
	if v.Action == "abort" {
		s.block(v.Blocked)
		if in.Navigation {
			// 204 cancela a navegação mas mantém o documento atual (Abort deixaria a página em chrome-error)
			_ = r.Fulfill(playwright.RouteFulfillOptions{Status: playwright.Int(204)})
		} else {
			_ = r.Abort("blockedbyclient")
		}
		return
	}
	if !in.Navigation {
		_ = r.Continue()
		return
	}
	if strings.EqualFold(in.Method, "POST") && in.SubmitArmed != "" && stripQuery(in.URL) == in.SubmitArmed {
		s.mu.Lock()
		s.armed = "" // o armamento vale para um único POST
		s.mu.Unlock()
	}
	// navegação: busca sem seguir redirecionamentos para validar cada salto
	resp, err := r.Fetch(playwright.RouteFetchOptions{MaxRedirects: playwright.Int(0)})
	if err != nil {
		_ = r.Abort("failed")
		return
	}
	status := resp.Status()
	location := resp.Headers()["location"]
	if status >= 300 && status < 400 && location != "" {
		s.followRedirect(r, req, in, resp, status, location)
		return
	}
	s.mu.Lock()
	s.hops.Done(normURL(in.URL))
	s.lastStatus = status
	s.mu.Unlock()
	_ = r.Fulfill(playwright.RouteFulfillOptions{Response: resp})
}

func normURL(raw string) string {
	u, err := url.Parse(raw)
	if err != nil {
		return raw
	}
	u.Fragment = ""
	return u.String()
}

const maxRedirectHops = 20

// hopTracker conta os saltos de redirecionamento por CADEIA (não por sessão): cada salto aprovado passa a
// contagem da URL de origem para a de destino; uma cadeia que termina libera a entrada.
type hopTracker struct {
	m     map[string]int
	total int // rede de segurança: URLs que o Chromium normaliza diferente não fecham o laço
}

// Advance registra o salto from→to e devolve o número do salto nesta cadeia (a partir de 1).
func (h *hopTracker) Advance(from, to string) (n int, tooMany bool) {
	if h.m == nil {
		h.m = map[string]int{}
	}
	n = h.m[from] + 1
	delete(h.m, from)
	h.total++
	if n > maxRedirectHops || h.total > maxRedirectHops*5 {
		return n, true
	}
	h.m[to] = n
	return n, false
}

// Done encerra a cadeia que chegou em url.
func (h *hopTracker) Done(url string) { delete(h.m, url) }

func (h *hopTracker) Reset() { h.m, h.total = nil, 0 }

// resolveLocation resolve o cabeçalho Location contra a URL da requisição.
func resolveLocation(base, location string) (string, bool) {
	b, err := url.Parse(base)
	if err != nil {
		return "", false
	}
	r, err := url.Parse(location)
	if err != nil {
		return "", false
	}
	return b.ResolveReference(r).String(), true
}

// markRedirect (com s.mu) registra o destino de um salto já validado; o route o consome uma única vez.
func (s *pwSession) markRedirect(dest string) {
	if s.redirectOK == nil {
		s.redirectOK = map[string]int{}
	}
	s.redirectOK[normURL(dest)] = 2
	s.redirecting++
}

func (s *pwSession) block(v *NavVerdict) {
	if v == nil {
		return
	}
	s.mu.Lock()
	s.blocked = v
	s.mu.Unlock()
	select {
	case s.routeCh <- struct{}{}:
	default:
	}
}

// followRedirect valida o salto e o executa como uma NOVA navegação (que volta ao route), nunca dentro do Chromium.
func (s *pwSession) followRedirect(r playwright.Route, req playwright.Request, in routeInput, resp playwright.APIResponse, status int, location string) {
	s.mu.Lock()
	tooMany := false
	if dest, ok := resolveLocation(in.URL, location); ok {
		_, tooMany = s.hops.Advance(normURL(in.URL), normURL(dest))
	}
	s.mu.Unlock()
	if tooMany {
		s.block(&NavVerdict{Kind: "blocked", Code: "browser_url_blocked"})
		_ = r.Fulfill(playwright.RouteFulfillOptions{Status: playwright.Int(204)})
		return
	}
	s.mu.Lock()
	red := redirectInput{Method: in.Method, Status: status, From: in.URL, Location: location, TopLevel: in.TopLevel, Guard: s.guard, SubmitFree: s.free, SubmitArmed: s.armed}
	s.mu.Unlock()
	if v := decideRedirect(red); v.Action != "continue" {
		s.block(v.Blocked)
		_ = r.Fulfill(playwright.RouteFulfillOptions{Status: playwright.Int(204)})
		return
	}
	base, _ := url.Parse(in.URL)
	ref, _ := url.Parse(location)
	dest := base.ResolveReference(ref).String()
	headers := map[string]string{"content-type": "text/html; charset=utf-8", "cache-control": "no-store"}
	if sc := resp.Headers()["set-cookie"]; sc != "" {
		headers["set-cookie"] = sc
	}
	var body string
	if (status == 307 || status == 308) && !strings.EqualFold(in.Method, "GET") && !strings.EqualFold(in.Method, "HEAD") {
		// 307/308 preservam o método e o corpo: reenvia como formulário (só application/x-www-form-urlencoded)
		data, _ := req.PostData()
		values, perr := url.ParseQuery(data)
		ct := ""
		for k, v := range req.Headers() { // HeaderValue() bloqueia dentro do handler
			if strings.EqualFold(k, "content-type") {
				ct = v
			}
		}
		if perr != nil || !strings.Contains(strings.ToLower(ct), "application/x-www-form-urlencoded") {
			s.block(&NavVerdict{Kind: "blocked", Code: "browser_url_blocked"})
			_ = r.Fulfill(playwright.RouteFulfillOptions{Status: playwright.Int(204)})
			return
		}
		var fields strings.Builder
		for k, vs := range values {
			for _, v := range vs {
				fmt.Fprintf(&fields, `<input type="hidden" name="%s" value="%s">`, html.EscapeString(k), html.EscapeString(v))
			}
		}
		s.mu.Lock()
		s.armed = stripQuery(dest)
		s.markRedirect(dest)
		s.mu.Unlock()
		body = fmt.Sprintf(`<!doctype html><meta charset="utf-8"><form id="f" method="POST" action="%s">%s</form><script>document.getElementById("f").submit()</script>`, html.EscapeString(dest), fields.String())
	} else {
		quoted, _ := json.Marshal(dest)
		body = fmt.Sprintf(`<!doctype html><meta charset="utf-8"><script>location.replace(%s)</script>`, quoted)
		s.mu.Lock()
		s.markRedirect(dest)
		s.mu.Unlock()
	}
	_ = r.Fulfill(playwright.RouteFulfillOptions{Status: playwright.Int(200), Headers: headers, Body: body})
}

func (s *pwSession) SetSubmitPolicy(free func(string) bool) {
	s.mu.Lock()
	s.free = free
	s.mu.Unlock()
}

func (s *pwSession) AllowSubmit(dest string) {
	s.mu.Lock()
	s.armed = dest
	s.mu.Unlock()
}

func (s *pwSession) SetNavGuard(g func(string) NavVerdict) {
	s.mu.Lock()
	s.guard = g
	s.mu.Unlock()
}

func (s *pwSession) cur() playwright.Page {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.page
}

func (s *pwSession) TakePending() *NavVerdict { return s.takeBlocked() }

func (s *pwSession) takeBlocked() *NavVerdict {
	s.mu.Lock()
	defer s.mu.Unlock()
	b := s.blocked
	s.blocked = nil
	return b
}

func (s *pwSession) pageInfo(p playwright.Page, status int) PageInfo {
	title, _ := p.Title()
	return PageInfo{Title: title, URL: p.URL(), Status: status}
}

func (s *pwSession) Open(ctx context.Context, rawURL string, newTab bool) (ActionResult, error) {
	s.resetNav()
	p := s.cur()
	if newTab {
		np, err := s.bctx.NewPage()
		if err != nil {
			return ActionResult{}, err
		}
		p = np
		s.mu.Lock()
		s.page = np
		s.mu.Unlock()
	}
	key := normURL(rawURL)
	s.mu.Lock()
	if s.redirectOK == nil {
		s.redirectOK = map[string]int{}
	}
	s.redirectOK[key] = 1 // navegação iniciada pelo runner (browser_open), não por script da página
	s.lastStatus = 0
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		if s.redirectOK[key] == 1 {
			delete(s.redirectOK, key)
		}
		s.mu.Unlock()
	}()
	type gotoResult struct {
		resp playwright.Response
		err  error
	}
	done := make(chan gotoResult, 1)
	go func() {
		resp, err := p.Goto(rawURL, playwright.PageGotoOptions{Timeout: playwright.Float(30000), WaitUntil: playwright.WaitUntilStateDomcontentloaded})
		done <- gotoResult{resp, err}
	}()
	var gr gotoResult
wait:
	for { // um bloqueio cancela a navegação: não espera o Goto expirar
		select {
		case gr = <-done:
			break wait
		case <-time.After(10 * time.Millisecond):
			s.mu.Lock()
			blocked := s.blocked != nil
			s.mu.Unlock()
			if blocked {
				break wait
			}
		}
	}
	resp, err := gr.resp, gr.err
	s.awaitRoute() // encadeamentos de redirecionamento continuam depois do primeiro documento
	if b := s.takeBlocked(); b != nil {
		return ActionResult{Blocked: b}, nil
	}
	if err != nil {
		return ActionResult{}, err
	}
	_ = p.WaitForLoadState(playwright.PageWaitForLoadStateOptions{State: playwright.LoadStateDomcontentloaded, Timeout: playwright.Float(5000)})
	status := 0
	if resp != nil {
		status = resp.Status()
	}
	s.mu.Lock()
	if s.lastStatus != 0 {
		status = s.lastStatus
	}
	s.mu.Unlock()
	return ActionResult{Page: s.pageInfo(p, status)}, nil
}

const sensJS = `const AC = /(^|\s)(current-password|new-password|one-time-code|cc-[a-z-]+)(\s|$)/;
  const isSens = (el) => {
    if (!el || !el.tagName) return false;
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute('type') || '').toLowerCase();
    const ac = (el.getAttribute('autocomplete') || '').toLowerCase();
    if (tag === 'input' && type === 'password') return true;
    if ((tag === 'input' || tag === 'textarea' || tag === 'select') && AC.test(ac)) return true;
    if (el.isContentEditable) {
      if (AC.test(ac)) return true;
      const f = el.closest('form');
      if (f && f.querySelector('input[type=password]')) return true;
    }
    return false;
  };`

var infoJS = strings.Replace(`(el) => {
  /*SENS*/
  if (!el) return null;
  const t = el.closest('button,input,a,select,textarea') || el;
  const tag = t.tagName.toLowerCase();
  const type = (t.getAttribute('type') || '').toLowerCase();
  const sensitive = isSens(t);
  const form = t.form || t.closest('form');
  let submit = false;
  if (form) {
    if (tag === 'button') submit = type === '' || type === 'submit';
    else if (tag === 'input') submit = type === 'submit' || type === 'image';
  }
  let action = '';
  if (form) {
    const own = (tag === 'button' || tag === 'input') ? t.getAttribute('formaction') : null;
    action = new URL(own || form.getAttribute('action') || location.href, location.href).href;
  }
  const fields = form ? Array.from(form.elements).map(e => e.name || e.id).filter(Boolean) : [];
  return {tag, type, sensitive, submit, inForm: !!form, formAction: action, fields, href: tag === 'a' ? t.href : ''};
}`, "/*SENS*/", sensJS, 1)

var snapshotJS = strings.Replace(`() => {
  /*SENS*/
  let n = window.__ayN || 0;
  const out = [];
  const sel = 'a,button,input,select,textarea,summary,[role=button],[role=link],[role=textbox],[onclick],[contenteditable=true]';
  document.querySelectorAll(sel).forEach(el => {
    if (out.length >= 400) return;
    const type = (el.getAttribute('type') || '').toLowerCase();
    if (type === 'hidden') return;
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return;
    let ref = el.getAttribute('data-ay-ref');
    if (!ref) { ref = 'e' + (++n); el.setAttribute('data-ay-ref', ref); }
    const tag = el.tagName.toLowerCase();
    const sensitive = isSens(el);
    const roles = {a: 'link', button: 'button', select: 'combobox', textarea: 'textbox', summary: 'button'};
    const role = el.getAttribute('role') || roles[tag] || (tag === 'input' ? (['checkbox','radio','submit','button'].includes(type) ? (type === 'submit' ? 'button' : type) : 'textbox') : 'generic');
    const name = (el.getAttribute('aria-label') || (el.labels && el.labels[0] && el.labels[0].innerText) || el.innerText || el.getAttribute('placeholder') || el.getAttribute('title') || el.getAttribute('alt') || el.getAttribute('name') || '').trim().slice(0, 80);
    let value = '';
    if (!sensitive && (tag === 'input' || tag === 'textarea' || tag === 'select') && type !== 'submit') value = String(el.value || '').slice(0, 200);
    if (!sensitive && el.isContentEditable && tag !== 'input' && tag !== 'textarea') value = String(el.innerText || '').slice(0, 200);
    out.push({ref, role, name: sensitive ? name.slice(0, 40) : name, value, sensitive});
  });
  window.__ayN = n;
  return out;
}`, "/*SENS*/", sensJS, 1)

var focusSensitiveJS = strings.Replace(`() => {
  /*SENS*/
  let el = document.activeElement;
  for (let i = 0; i < 10 && el; i++) {
    if (el.shadowRoot && el.shadowRoot.activeElement) { el = el.shadowRoot.activeElement; continue; }
    if (el.tagName === 'IFRAME' || el.tagName === 'FRAME') {
      try {
        const d = el.contentDocument;
        if (!d) return true;
        if (d.activeElement && d.activeElement !== d.body) { el = d.activeElement; continue; }
        return false;
      } catch (e) { return true; }
    }
    break;
  }
  return isSens(el);
}`, "/*SENS*/", sensJS, 1)

// hit-test que atravessa shadow roots e iframes; mode 'flag' diz se não foi possível resolver (fail-closed)
var hitJS = `([x, y, mode]) => {
  const hit = (doc, x, y, depth) => {
    let el = doc.elementFromPoint(x, y);
    for (let i = 0; i < 12 && el; i++) {
      if (el.shadowRoot) {
        const inner = el.shadowRoot.elementFromPoint(x, y);
        if (inner && inner !== el) { el = inner; continue; }
      } else if (el.tagName.includes('-') && !el.shadowRoot && el.children.length === 0) {
        return {el, unresolved: true};
      }
      if (el.tagName === 'IFRAME' || el.tagName === 'FRAME') {
        let d = null;
        try { d = el.contentDocument; } catch (e) {}
        if (!d || depth > 4) return {el, unresolved: true};
        const r = el.getBoundingClientRect();
        const inner = hit(d, x - r.left - el.clientLeft, y - r.top - el.clientTop, depth + 1);
        return inner.el ? inner : {el, unresolved: false};
      }
      break;
    }
    return {el, unresolved: false};
  };
  const res = hit(document, x, y, 0);
  return mode === 'flag' ? res.unresolved : res.el;
}`

func refSelector(ref string) string {
	clean := strings.Map(func(r rune) rune {
		if r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '-' || r == '_' {
			return r
		}
		return -1
	}, ref)
	return fmt.Sprintf(`[data-ay-ref="%s"]`, clean)
}

func (s *pwSession) infoOf(h playwright.ElementHandle) (ElementInfo, error) {
	if h == nil {
		return ElementInfo{}, nil
	}
	raw, err := h.Evaluate(infoJS, nil)
	if err != nil || raw == nil {
		return ElementInfo{}, err
	}
	data, _ := json.Marshal(raw)
	var info ElementInfo
	if err := json.Unmarshal(data, &info); err != nil {
		return ElementInfo{}, err
	}
	return info, nil
}

func (s *pwSession) Resolve(ctx context.Context, t ClickTarget) (ElementInfo, error) {
	p := s.cur()
	var h playwright.ElementHandle
	var err error
	switch {
	case t.Ref != "":
		h, err = p.Locator(refSelector(t.Ref)).First().ElementHandle(playwright.LocatorElementHandleOptions{Timeout: playwright.Float(5000)})
	case t.Text != "":
		h, err = p.GetByText(t.Text).First().ElementHandle(playwright.LocatorElementHandleOptions{Timeout: playwright.Float(5000)})
	case t.X != nil && t.Y != nil:
		var jsh playwright.JSHandle
		var flag any
		if flag, err = p.Evaluate(hitJS, []any{*t.X, *t.Y, "flag"}); err == nil {
			if unresolved, _ := flag.(bool); unresolved {
				// não dá para ver o que há sob o clique (iframe de outra origem, shadow DOM fechado): trata como envio
				return ElementInfo{Tag: "unresolved", Submit: true, InForm: true}, nil
			}
			jsh, err = p.EvaluateHandle(hitJS, []any{*t.X, *t.Y, "el"})
		}
		if err == nil && jsh != nil {
			h = jsh.AsElement()
		}
	}
	if err != nil {
		return ElementInfo{}, err
	}
	return s.infoOf(h)
}

func (s *pwSession) ResolveRef(ctx context.Context, ref string) (ElementInfo, error) {
	return s.Resolve(ctx, ClickTarget{Ref: ref})
}

func (s *pwSession) decided() {
	s.mu.Lock()
	if s.inflight > 0 {
		s.inflight--
	}
	s.mu.Unlock()
}

func (s *pwSession) resetNav() {
	s.mu.Lock()
	s.navSeen, s.inflight, s.redirecting = 0, 0, 0
	s.hops.Reset()
	s.mu.Unlock()
}

// awaitRoute espera o veredito das requisições de navegação que a ação disparou, em vez de um atraso fixo:
// sem navegação, volta após uma janela curta de observação.
func (s *pwSession) awaitRoute() {
	start := time.Now()
	for {
		s.mu.Lock()
		blocked, seen, inflight, redirecting := s.blocked != nil, s.navSeen, s.inflight, s.redirecting > 0
		s.mu.Unlock()
		elapsed := time.Since(start)
		switch {
		case blocked, seen > 0 && inflight == 0 && !redirecting, seen == 0 && !redirecting && elapsed >= 100*time.Millisecond, elapsed >= 15*time.Second:
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func (s *pwSession) settle(p playwright.Page, status int) ActionResult {
	_ = p.WaitForLoadState(playwright.PageWaitForLoadStateOptions{State: playwright.LoadStateDomcontentloaded, Timeout: playwright.Float(3000)})
	if b := s.takeBlocked(); b != nil {
		return ActionResult{Blocked: b}
	}
	return ActionResult{Page: s.pageInfo(p, status)}
}

func (s *pwSession) Click(ctx context.Context, t ClickTarget) (ActionResult, error) {
	s.resetNav()
	select {
	case <-s.routeCh:
	default:
	}
	p := s.cur()
	var err error
	if info, rerr := s.Resolve(ctx, t); rerr == nil && info.Tag == "a" && info.Href != "" {
		key := normURL(info.Href)
		s.mu.Lock() // clique em link com href: navegação do usuário, só para este clique
		if s.redirectOK == nil {
			s.redirectOK = map[string]int{}
		}
		s.redirectOK[key] = 1
		s.mu.Unlock()
		defer func() {
			s.mu.Lock()
			if s.redirectOK[key] == 1 {
				delete(s.redirectOK, key)
			}
			s.mu.Unlock()
		}()
	}
	switch {
	case t.Ref != "":
		err = p.Locator(refSelector(t.Ref)).First().Click(playwright.LocatorClickOptions{Timeout: playwright.Float(10000)})
	case t.Text != "":
		err = p.GetByText(t.Text).First().Click(playwright.LocatorClickOptions{Timeout: playwright.Float(10000)})
	case t.X != nil && t.Y != nil:
		err = p.Mouse().Click(*t.X, *t.Y)
	}
	if err == nil {
		s.awaitRoute()
	}
	if b := s.takeBlocked(); b != nil {
		return ActionResult{Blocked: b}, nil
	}
	if err != nil {
		return ActionResult{}, err
	}
	return s.settle(s.cur(), 0), nil
}

func (s *pwSession) Type(ctx context.Context, ref, text string, submit bool) (ActionResult, error) {
	s.resetNav()
	p := s.cur()
	loc := p.Locator(refSelector(ref)).First()
	if err := loc.Fill(strings.ReplaceAll(text, "\n", ""), playwright.LocatorFillOptions{Timeout: playwright.Float(10000)}); err != nil {
		return ActionResult{}, err
	}
	if submit {
		select {
		case <-s.routeCh:
		default:
		}
		if err := loc.Press("Enter", playwright.LocatorPressOptions{Timeout: playwright.Float(10000)}); err != nil {
			return ActionResult{}, err
		}
		s.awaitRoute()
	}
	return s.settle(s.cur(), 0), nil
}

func (s *pwSession) Read(ctx context.Context, maxChars int) (ReadResult, error) {
	p := s.cur()
	title, _ := p.Title()
	res := ReadResult{URL: p.URL(), Title: title}
	body, err := p.Evaluate(`(n) => document.body ? document.body.innerText.slice(0, n + 1) : ''`, maxChars)
	if err != nil {
		return res, err
	}
	res.Text, _ = body.(string)
	raw, err := p.Evaluate(snapshotJS)
	if err == nil {
		data, _ := json.Marshal(raw)
		_ = json.Unmarshal(data, &res.Nodes)
	}
	return res, nil
}

func (s *pwSession) Screenshot(ctx context.Context, fullPage bool, quality int) ([]byte, error) {
	return s.cur().Screenshot(playwright.PageScreenshotOptions{
		Type: playwright.ScreenshotTypeJpeg, Quality: playwright.Int(quality), FullPage: playwright.Bool(fullPage),
		Scale: playwright.ScreenshotScaleCss, Timeout: playwright.Float(10000),
	})
}

func (s *pwSession) FocusSensitive(ctx context.Context) bool {
	v, err := s.cur().Evaluate(focusSensitiveJS)
	if err != nil {
		return true // na dúvida, trata como sensível
	}
	b, _ := v.(bool)
	return b
}

func (s *pwSession) Tabs(ctx context.Context) ([]TabInfo, error) {
	cur := s.cur()
	pages := s.bctx.Pages()
	live := make(map[playwright.Page]struct{}, len(pages))
	for _, page := range pages {
		live[page] = struct{}{}
	}
	s.mu.Lock()
	for page := range s.tabIDs {
		if _, ok := live[page]; !ok {
			delete(s.tabIDs, page)
		}
	}
	s.mu.Unlock()
	var tabs []TabInfo
	for i, p := range pages {
		title, _ := p.Title()
		tabs = append(tabs, TabInfo{ID: s.idForPage(p), Index: i, Title: title, URL: p.URL(), Active: p == cur})
	}
	return tabs, nil
}

func (s *pwSession) idForPage(page playwright.Page) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.tabIDs == nil {
		s.tabIDs = map[playwright.Page]string{}
	}
	if id := s.tabIDs[page]; id != "" {
		return id
	}
	s.nextTabID++
	id := fmt.Sprintf("tab-%d", s.nextTabID)
	s.tabIDs[page] = id
	return id
}

func (s *pwSession) SwitchTab(ctx context.Context, index int) error {
	pages := s.bctx.Pages()
	if index < 0 || index >= len(pages) {
		return fmt.Errorf("aba inexistente")
	}
	s.mu.Lock()
	s.page = pages[index]
	s.mu.Unlock()
	return pages[index].BringToFront()
}

func (s *pwSession) NewTab(ctx context.Context) error {
	p, err := s.bctx.NewPage()
	if err != nil {
		return err
	}
	s.mu.Lock()
	s.page = p
	s.mu.Unlock()
	return nil
}

func (s *pwSession) CloseTab(ctx context.Context, index int) error {
	pages := s.bctx.Pages()
	if index < 0 || index >= len(pages) {
		return fmt.Errorf("aba inexistente")
	}
	active := s.cur()
	closingActive := pages[index] == active
	if err := pages[index].Close(); err != nil {
		return err
	}
	remaining := s.bctx.Pages()
	if len(remaining) == 0 {
		p, err := s.bctx.NewPage()
		if err != nil {
			return err
		}
		remaining = []playwright.Page{p}
	}
	if !closingActive {
		for _, page := range remaining {
			if page == active {
				s.mu.Lock()
				s.page = active
				s.mu.Unlock()
				return nil
			}
		}
	}
	s.mu.Lock()
	s.page = remaining[0]
	s.mu.Unlock()
	return nil
}

func (s *pwSession) NavigateHistory(ctx context.Context, action string) error {
	p := s.cur()
	switch action {
	case "back":
		_, err := p.GoBack()
		return err
	case "forward":
		_, err := p.GoForward()
		return err
	case "reload":
		_, err := p.Reload()
		return err
	default:
		return fmt.Errorf("ação de histórico inválida")
	}
}

func (s *pwSession) Input(ctx context.Context, in ScreenInput) error {
	p := s.cur()
	switch in.Kind {
	case "mouse":
		button := playwright.MouseButtonLeft
		if in.Button == "right" {
			button = playwright.MouseButtonRight
		}
		return p.Mouse().Click(in.X, in.Y, playwright.MouseClickOptions{Button: button})
	case "key":
		return p.Keyboard().Press(in.Key)
	case "text":
		return p.Keyboard().InsertText(in.Text)
	case "scroll":
		return p.Mouse().Wheel(in.DX, in.DY)
	}
	return fmt.Errorf("kind inválido")
}

func (s *pwSession) Close() error { return s.bctx.Close() }
