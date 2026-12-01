package main

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"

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
	pw, err := playwright.Run(&playwright.RunOptions{SkipInstallBrowsers: true, Stdout: nil, Stderr: nil})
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

func installBrowser() error {
	return playwright.Install(&playwright.RunOptions{Browsers: []string{"chromium"}})
}

type pwSession struct {
	bctx    playwright.BrowserContext
	mu      sync.Mutex
	page    playwright.Page
	guard   func(string) NavVerdict
	blocked *NavVerdict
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
		Headless:        playwright.Bool(true),
		AcceptDownloads: playwright.Bool(false),
		Args:            chromiumArgs(opts.ProxyURL),
		Viewport:        &playwright.Size{Width: 1280, Height: 800},
	})
	if err != nil {
		return nil, err
	}
	s := &pwSession{bctx: bctx}
	if err := bctx.Route("**/*", s.route); err != nil {
		_ = bctx.Close()
		return nil, err
	}
	bctx.OnPage(func(p playwright.Page) {
		s.mu.Lock()
		s.page = p
		s.mu.Unlock()
		if pages := bctx.Pages(); len(pages) > browserMaxTabs {
			_ = p.Close()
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

func (s *pwSession) route(r playwright.Route) {
	req := r.Request()
	rawURL := req.URL()
	scheme := strings.ToLower(strings.SplitN(rawURL, ":", 2)[0])
	topLevel := req.IsNavigationRequest() && req.Frame() != nil && req.Frame().ParentFrame() == nil
	if topLevel {
		s.mu.Lock()
		guard := s.guard
		s.mu.Unlock()
		if guard != nil && scheme != "about" {
			if v := guard(rawURL); v.Kind != "allow" {
				s.mu.Lock()
				s.blocked = &v
				s.mu.Unlock()
				_ = r.Abort("blockedbyclient")
				return
			}
		}
	} else {
		switch scheme {
		case "http", "https", "ws", "wss", "data", "blob", "about":
		default:
			_ = r.Abort("blockedbyclient")
			return
		}
	}
	_ = r.Continue()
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
	s.takeBlocked()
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
	resp, err := p.Goto(rawURL, playwright.PageGotoOptions{Timeout: playwright.Float(30000), WaitUntil: playwright.WaitUntilStateDomcontentloaded})
	if b := s.takeBlocked(); b != nil {
		return ActionResult{Blocked: b}, nil
	}
	if err != nil {
		return ActionResult{}, err
	}
	status := 0
	if resp != nil {
		status = resp.Status()
	}
	return ActionResult{Page: s.pageInfo(p, status)}, nil
}

const infoJS = `(el) => {
  if (!el) return null;
  const t = el.closest('button,input,a,select,textarea') || el;
  const tag = t.tagName.toLowerCase();
  const type = (t.getAttribute('type') || '').toLowerCase();
  const ac = (t.getAttribute('autocomplete') || '').toLowerCase();
  const sensitive = tag === 'input' && (type === 'password' || /(^|\s)(current-password|new-password|one-time-code|cc-[a-z-]+)(\s|$)/.test(ac));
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
  return {tag, type, sensitive, submit, inForm: !!form, formAction: action, fields};
}`

const snapshotJS = `() => {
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
    const ac = (el.getAttribute('autocomplete') || '').toLowerCase();
    const sensitive = tag === 'input' && (type === 'password' || /(^|\s)(current-password|new-password|one-time-code|cc-[a-z-]+)(\s|$)/.test(ac));
    const roles = {a: 'link', button: 'button', select: 'combobox', textarea: 'textbox', summary: 'button'};
    const role = el.getAttribute('role') || roles[tag] || (tag === 'input' ? (['checkbox','radio','submit','button'].includes(type) ? (type === 'submit' ? 'button' : type) : 'textbox') : 'generic');
    const name = (el.getAttribute('aria-label') || (el.labels && el.labels[0] && el.labels[0].innerText) || el.innerText || el.getAttribute('placeholder') || el.getAttribute('title') || el.getAttribute('alt') || el.getAttribute('name') || '').trim().slice(0, 80);
    const value = sensitive ? '' : ((tag === 'input' || tag === 'textarea' || tag === 'select') && type !== 'submit' ? String(el.value || '').slice(0, 200) : '');
    out.push({ref, role, name, value, sensitive});
  });
  window.__ayN = n;
  return out;
}`

const focusSensitiveJS = `() => {
  const el = document.activeElement;
  if (!el || el.tagName.toLowerCase() !== 'input') return false;
  const type = (el.getAttribute('type') || '').toLowerCase();
  const ac = (el.getAttribute('autocomplete') || '').toLowerCase();
  return type === 'password' || /(^|\s)(current-password|new-password|one-time-code|cc-[a-z-]+)(\s|$)/.test(ac);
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
		jsh, err = p.EvaluateHandle(`([x, y]) => document.elementFromPoint(x, y)`, []float64{*t.X, *t.Y})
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

func (s *pwSession) settle(p playwright.Page, status int) ActionResult {
	_ = p.WaitForLoadState(playwright.PageWaitForLoadStateOptions{State: playwright.LoadStateDomcontentloaded, Timeout: playwright.Float(3000)})
	if b := s.takeBlocked(); b != nil {
		return ActionResult{Blocked: b}
	}
	return ActionResult{Page: s.pageInfo(p, status)}
}

func (s *pwSession) Click(ctx context.Context, t ClickTarget) (ActionResult, error) {
	s.takeBlocked()
	p := s.cur()
	var err error
	switch {
	case t.Ref != "":
		err = p.Locator(refSelector(t.Ref)).First().Click(playwright.LocatorClickOptions{Timeout: playwright.Float(10000)})
	case t.Text != "":
		err = p.GetByText(t.Text).First().Click(playwright.LocatorClickOptions{Timeout: playwright.Float(10000)})
	case t.X != nil && t.Y != nil:
		err = p.Mouse().Click(*t.X, *t.Y)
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
	s.takeBlocked()
	p := s.cur()
	loc := p.Locator(refSelector(ref)).First()
	if err := loc.Fill(strings.ReplaceAll(text, "\n", ""), playwright.LocatorFillOptions{Timeout: playwright.Float(10000)}); err != nil {
		return ActionResult{}, err
	}
	if submit {
		if err := loc.Press("Enter", playwright.LocatorPressOptions{Timeout: playwright.Float(10000)}); err != nil {
			return ActionResult{}, err
		}
	}
	return s.settle(s.cur(), 0), nil
}

func (s *pwSession) Read(ctx context.Context, maxChars int) (ReadResult, error) {
	p := s.cur()
	title, _ := p.Title()
	res := ReadResult{URL: p.URL(), Title: title}
	body, err := p.Evaluate(`() => document.body ? document.body.innerText : ''`)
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
		Timeout: playwright.Float(10000),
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
	var tabs []TabInfo
	for i, p := range s.bctx.Pages() {
		title, _ := p.Title()
		tabs = append(tabs, TabInfo{Index: i, Title: title, URL: p.URL(), Active: p == cur})
	}
	return tabs, nil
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

func (s *pwSession) CloseTab(ctx context.Context, index int) error {
	pages := s.bctx.Pages()
	if index < 0 || index >= len(pages) {
		return fmt.Errorf("aba inexistente")
	}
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
	s.mu.Lock()
	s.page = remaining[0]
	s.mu.Unlock()
	return nil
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
