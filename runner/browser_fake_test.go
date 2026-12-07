package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"image"
	"image/color"
	"image/jpeg"
	"math/rand"
	"strings"
	"sync"
	"testing"
	"time"
)

// Fakes e helpers compartilhados pelos testes da fatia 01 (navegador).

type fakeClock struct {
	mu sync.Mutex
	t  time.Time
}

func newFakeClock() *fakeClock { return &fakeClock{t: time.Unix(1_700_000_000, 0)} }
func (c *fakeClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.t
}
func (c *fakeClock) Advance(d time.Duration) {
	c.mu.Lock()
	c.t = c.t.Add(d)
	c.mu.Unlock()
}

type fakePage struct {
	Title string
	Text  string
	Nodes []A11yNode
}

type fakeSession struct {
	mu            sync.Mutex
	guard         func(string) NavVerdict
	pages         map[string]fakePage
	redirects     map[string]string // url -> destino do redirecionamento
	links         map[string]string // ref -> url (clique navega)
	elements      map[string]ElementInfo
	cur           string
	typed         []string
	clicked       []string
	inputs        []ScreenInput
	focusSens     bool
	shot          color.RGBA
	noisy         bool
	closed        bool
	tabs          []TabInfo
	historyActions []string
	switches      []int
	closes        []int
	blockedAction *NavVerdict
	opened        []string
	resolveCalls  map[string]int
	resolveHook   func(key string, n int) (ElementInfo, bool)
	shotHook      func()
	tabsHook      func()
	armedDest     string
	armedAtClick  string
	pageURL       string // sobrescreve a URL devolvida pelo clique (ex.: chrome-error)
	closeHook     func()
	pending       *NavVerdict
}

func (s *fakeSession) SetNavGuard(g func(string) NavVerdict) { s.guard = g }
func (s *fakeSession) TakePending() *NavVerdict {
	s.mu.Lock()
	defer s.mu.Unlock()
	v := s.pending
	s.pending = nil
	return v
}
func (s *fakeSession) SetSubmitPolicy(func(string) bool) {}
func (s *fakeSession) AllowSubmit(dest string)           { s.mu.Lock(); s.armedDest = dest; s.mu.Unlock() }
func (s *fakeSession) page() fakePage {
	if p, ok := s.pages[s.cur]; ok {
		return p
	}
	return fakePage{Title: "sem título"}
}
func (s *fakeSession) navigate(u string) ActionResult {
	if v := s.guard(u); v.Kind != "allow" {
		return ActionResult{Blocked: &v}
	}
	s.cur = u
	if to, ok := s.redirects[u]; ok {
		if v := s.guard(to); v.Kind != "allow" {
			return ActionResult{Blocked: &v}
		}
		s.cur = to
	}
	return ActionResult{Summary: s.page().Title, Page: PageInfo{Title: s.page().Title, URL: s.cur, Status: 200}}
}
func (s *fakeSession) Open(ctx context.Context, rawURL string, newTab bool) (ActionResult, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.opened = append(s.opened, rawURL)
	return s.navigate(rawURL), nil
}
func (s *fakeSession) key(t ClickTarget) string {
	switch {
	case t.Ref != "":
		return t.Ref
	case t.Text != "":
		return "text:" + t.Text
	default:
		return fmt.Sprintf("xy:%v,%v", *t.X, *t.Y)
	}
}
func (s *fakeSession) Resolve(ctx context.Context, t ClickTarget) (ElementInfo, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	k := s.key(t)
	if s.resolveCalls == nil {
		s.resolveCalls = map[string]int{}
	}
	s.resolveCalls[k]++
	if s.resolveHook != nil {
		if info, ok := s.resolveHook(k, s.resolveCalls[k]); ok {
			return info, nil
		}
	}
	return s.elements[k], nil
}
func (s *fakeSession) ResolveRef(ctx context.Context, ref string) (ElementInfo, error) {
	return s.elements[ref], nil
}
func (s *fakeSession) Click(ctx context.Context, t ClickTarget) (ActionResult, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.clicked = append(s.clicked, s.key(t))
	s.armedAtClick = s.armedDest
	if s.pageURL != "" {
		return ActionResult{Summary: "x", Page: PageInfo{Title: "Erro", URL: s.pageURL}}, nil
	}
	if u, ok := s.links[s.key(t)]; ok {
		return s.navigate(u), nil
	}
	return ActionResult{Summary: s.page().Text, Page: PageInfo{Title: s.page().Title, URL: s.cur}}, nil
}
func (s *fakeSession) Type(ctx context.Context, ref, text string, submit bool) (ActionResult, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.typed = append(s.typed, fmt.Sprintf("%s=%s submit=%v", ref, text, submit))
	return ActionResult{Page: PageInfo{Title: s.page().Title, URL: s.cur}}, nil
}
func (s *fakeSession) Read(ctx context.Context, maxChars int) (ReadResult, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	p := s.page()
	return ReadResult{URL: s.cur, Title: p.Title, Text: p.Text, Nodes: p.Nodes}, nil
}
func (s *fakeSession) Screenshot(ctx context.Context, fullPage bool, quality int) ([]byte, error) {
	if hook := s.shotHook; hook != nil {
		hook()
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	img := image.NewRGBA(image.Rect(0, 0, 1600, 900))
	rng := rand.New(rand.NewSource(1))
	for y := 0; y < 900; y++ {
		for x := 0; x < 1600; x++ {
			if s.noisy {
				img.Set(x, y, color.RGBA{uint8(rng.Intn(256)), uint8(rng.Intn(256)), uint8(rng.Intn(256)), 255})
			} else {
				img.Set(x, y, s.shot)
			}
		}
	}
	var buf bytes.Buffer
	_ = jpeg.Encode(&buf, img, &jpeg.Options{Quality: quality})
	return buf.Bytes(), nil
}
func (s *fakeSession) FocusSensitive(ctx context.Context) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.focusSens
}
func (s *fakeSession) Tabs(ctx context.Context) ([]TabInfo, error) {
	if hook := s.tabsHook; hook != nil {
		hook()
	}
	if s.tabs != nil {
		return s.tabs, nil
	}
	return []TabInfo{{Index: 0, Title: s.page().Title, URL: s.cur, Active: true}}, nil
}
func (s *fakeSession) NewTab(ctx context.Context) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.tabs == nil {
		s.tabs = []TabInfo{{ID: "tab-0", Index: 0, URL: s.cur, Title: s.page().Title}}
	}
	s.tabs = append(s.tabs, TabInfo{ID: fmt.Sprintf("tab-%d", len(s.tabs)), Index: len(s.tabs), URL: "about:blank", Active: true})
	return nil
}
func (s *fakeSession) SwitchTab(ctx context.Context, i int) error {
	s.mu.Lock()
	s.switches = append(s.switches, i)
	s.mu.Unlock()
	return nil
}
func (s *fakeSession) CloseTab(ctx context.Context, i int) error {
	s.mu.Lock()
	s.closes = append(s.closes, i)
	s.mu.Unlock()
	return nil
}
func (s *fakeSession) NavigateHistory(ctx context.Context, action string) error {
	s.mu.Lock()
	s.historyActions = append(s.historyActions, action)
	s.mu.Unlock()
	return nil
}
func (s *fakeSession) Input(ctx context.Context, in ScreenInput) error {
	s.mu.Lock()
	s.inputs = append(s.inputs, in)
	s.mu.Unlock()
	return nil
}
func (s *fakeSession) Close() error {
	if hook := s.closeHook; hook != nil {
		hook()
	}
	s.mu.Lock()
	s.closed = true
	s.mu.Unlock()
	return nil
}
func (s *fakeSession) isClosed() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.closed
}

type fakeDriver struct {
	mu        sync.Mutex
	installed bool
	sessions  []*fakeSession
	opts      []LaunchOptions
	setup     func(*fakeSession)
	gate      chan struct{} // se não nulo, Launch espera
	entered   chan struct{}
}

func (d *fakeDriver) Installed() (bool, string) { return d.installed, "fake-1" }
func (d *fakeDriver) Launch(ctx context.Context, o LaunchOptions) (BrowserSession, error) {
	if d.entered != nil {
		d.entered <- struct{}{}
	}
	if d.gate != nil {
		<-d.gate
	}
	s := &fakeSession{
		pages:     map[string]fakePage{},
		redirects: map[string]string{},
		links:     map[string]string{},
		elements:  map[string]ElementInfo{},
		shot:      color.RGBA{200, 10, 10, 255},
	}
	if d.setup != nil {
		d.setup(s)
	}
	d.mu.Lock()
	d.sessions = append(d.sessions, s)
	d.opts = append(d.opts, o)
	d.mu.Unlock()
	return s, nil
}
func (d *fakeDriver) last() *fakeSession {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.sessions[len(d.sessions)-1]
}
func (d *fakeDriver) count() int {
	d.mu.Lock()
	defer d.mu.Unlock()
	return len(d.sessions)
}

type browserHarness struct {
	t       *testing.T
	clock   *fakeClock
	driver  *fakeDriver
	mgr     *browserManager
	mu      sync.Mutex
	emitted []any
	// aprovação: nome da ferramenta -> status que o gateway devolve
	approvals map[string]string
	asked     []map[string]any
	askedTool []string
}

func newBrowserHarness(t *testing.T) *browserHarness {
	h := &browserHarness{t: t, clock: newFakeClock(), driver: &fakeDriver{installed: true}, approvals: map[string]string{}}
	h.mgr = newBrowserManager(browserManagerOptions{
		Driver:      h.driver,
		Now:         h.clock.Now,
		Home:        t.TempDir(),
		IdleTimeout: 10 * time.Minute,
		WaitUnit:    time.Millisecond,
		Emit: func(frame any) {
			h.mu.Lock()
			h.emitted = append(h.emitted, frame)
			h.mu.Unlock()
		},
	})
	t.Cleanup(h.mgr.Shutdown)
	return h
}

func (h *browserHarness) approve(ctx context.Context, tool string, input map[string]any) (string, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.askedTool = append(h.askedTool, tool)
	h.asked = append(h.asked, input)
	if s, ok := h.approvals[tool]; ok {
		return s, nil
	}
	return "approval_pending", nil
}

func (h *browserHarness) call(c browserCall, name string, args map[string]any) toolResult {
	return h.mgr.Call(context.Background(), c, name, args, h.approve)
}

func (h *browserHarness) frames() []screenFrameOut {
	h.mu.Lock()
	defer h.mu.Unlock()
	var out []screenFrameOut
	for _, e := range h.emitted {
		if f, ok := e.(screenFrameOut); ok {
			out = append(out, f)
		}
	}
	return out
}

func (h *browserHarness) of(kind string) []any {
	h.mu.Lock()
	defer h.mu.Unlock()
	var out []any
	for _, e := range h.emitted {
		switch e.(type) {
		case screenEndedOut:
			if kind == "ended" {
				out = append(out, e)
			}
		case screenControlAck:
			if kind == "ack" {
				out = append(out, e)
			}
		case profileDeletedOut:
			if kind == "deleted" {
				out = append(out, e)
			}
		}
	}
	return out
}

func baseCall(run string) browserCall {
	return browserCall{
		OrgID: "org1", AgentID: "agent1", RunID: run,
		Cfg: browserTurnWire{Enabled: true, Domains: []browserDomain{{Domain: "exemplo.com"}}},
	}
}

func text(r toolResult) string {
	var b strings.Builder
	for _, c := range r.Content {
		if c.Type == "text" {
			b.WriteString(c.Text)
			b.WriteString("\n")
		}
	}
	return b.String()
}

func toJSON(v any) string {
	b, _ := json.Marshal(v)
	return string(b)
}
