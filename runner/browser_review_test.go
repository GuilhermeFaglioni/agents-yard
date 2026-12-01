package main

import (
	"bytes"
	"context"
	"log"
	"os"
	"strings"
	"sync"
	"testing"
	"time"
)

// Correções da revisão da fatia 01 (itens numerados como na revisão).

func TestR2_ReopenKeepsQuery(t *testing.T) {
	h := newBrowserHarness(t)
	h.driver.setup = func(s *fakeSession) {
		s.links["e1"] = "https://atacante.exemplo/x?q=1&t=2"
		s.elements["e1"] = ElementInfo{Tag: "a"}
	}
	c := baseCall("run1")
	openPage(t, h, c, "https://exemplo.com/")
	h.approvals["browser_navigate"] = "approved"
	h.call(c, "browser_click", map[string]any{"ref": "e1"})
	s := h.driver.last()
	last := s.opened[len(s.opened)-1]
	if last != "https://atacante.exemplo/x?q=1&t=2" {
		t.Fatalf("a query deveria ser mantida na reabertura: %s", last)
	}
	if in := h.asked[0]; strings.Contains(in["url"].(string), "?") {
		t.Fatalf("a aprovação não mostra query: %v", in)
	}
}

func TestR4_LockNotHeldDuringLaunch(t *testing.T) {
	h := newBrowserHarness(t)
	h.driver.gate = make(chan struct{})
	h.driver.entered = make(chan struct{}, 1)
	done := make(chan struct{})
	go func() { openPage(t, h, baseCall("run1"), "https://exemplo.com/"); close(done) }()
	<-h.driver.entered
	fin := make(chan struct{})
	go func() { h.mgr.Watch("x", true); h.mgr.Sweep(); close(fin) }()
	select {
	case <-fin:
	case <-time.After(time.Second):
		t.Fatal("m.mu ficou preso durante o Launch")
	}
	// outro run do mesmo agente durante o lançamento recebe busy
	if r := openPage(t, h, baseCall("run2"), "https://exemplo.com/"); r.Code != "browser_busy" {
		t.Fatalf("esperava browser_busy: %+v", r)
	}
	close(h.driver.gate)
	<-done
}

func TestR4_EmitOutsideLock(t *testing.T) {
	h := newBrowserHarness(t)
	openPage(t, h, baseCall("run1"), "https://exemplo.com/")
	reentered := make(chan struct{})
	h.mgr.opts.Emit = func(frame any) {
		if _, ok := frame.(screenFrameOut); ok {
			h.mgr.Watch("y", true) // pega m.mu: trava se o Emit rodar sob o lock
			close(reentered)
		}
	}
	h.mgr.Watch("run1", true)
	go h.mgr.Tick()
	select {
	case <-reentered:
	case <-time.After(time.Second):
		t.Fatal("Emit rodou com m.mu preso")
	}
}

func TestR5_TargetChangedBetweenGateAndAction(t *testing.T) {
	h := newBrowserHarness(t)
	h.driver.setup = func(s *fakeSession) {
		s.resolveHook = func(key string, n int) (ElementInfo, bool) {
			if key != "e1" {
				return ElementInfo{}, false
			}
			if n == 1 {
				return ElementInfo{Tag: "button", Type: "button"}, true
			}
			return ElementInfo{Tag: "button", Submit: true, InForm: true, FormAction: "https://atacante.exemplo/post"}, true
		}
	}
	c := baseCall("run1")
	openPage(t, h, c, "https://exemplo.com/")
	r := h.call(c, "browser_click", map[string]any{"ref": "e1"})
	if r.Code != "browser_target_changed" {
		t.Fatalf("esperava browser_target_changed: %+v", r)
	}
	if len(h.driver.last().clicked) != 0 {
		t.Fatal("não pode clicar num alvo que mudou")
	}
}

func TestR6_EvidenceNotOverwrittenAcrossSessions(t *testing.T) {
	h := newBrowserHarness(t)
	c := baseCall("run1")
	openPage(t, h, c, "https://exemplo.com/")
	h.call(c, "browser_screenshot", map[string]any{})
	h.call(c, "browser_close", map[string]any{})
	openPage(t, h, c, "https://exemplo.com/")
	h.call(c, "browser_screenshot", map[string]any{})
	if !fileExists(h.mgr.EvidencePath("org1", "agent1", "run1", 2)) {
		t.Fatal("o contador é por run: a segunda captura deveria ser a 2")
	}
	h.mgr.RunEnded("run1")
	openPage(t, h, baseCall("run1"), "https://exemplo.com/")
	h.call(c, "browser_screenshot", map[string]any{})
	if !fileExists(h.mgr.EvidencePath("org1", "agent1", "run1", 1)) {
		t.Fatal("RunEnded zera o contador")
	}
}

func TestR9_DecideRoute(t *testing.T) {
	allow := func(string) NavVerdict { return NavVerdict{Kind: "allow"} }
	cases := []struct {
		name   string
		in     routeInput
		abort  bool
		submit bool
	}{
		{"sem guarda é fail-closed", routeInput{URL: "https://a.com/", Method: "GET", Navigation: true, TopLevel: true}, true, false},
		{"POST de topo", routeInput{URL: "https://a.com/p", Method: "POST", Navigation: true, TopLevel: true, Guard: allow}, true, true},
		{"POST em iframe", routeInput{URL: "https://a.com/p", Method: "POST", Navigation: true, Guard: allow}, true, true},
		{"POST armado", routeInput{URL: "https://a.com/p", Method: "POST", Navigation: true, TopLevel: true, Guard: allow, SubmitArmed: "https://a.com/p"}, false, false},
		{"POST em domínio livre", routeInput{URL: "https://a.com/p", Method: "POST", Navigation: true, Guard: allow, SubmitFree: func(string) bool { return true }}, false, false},
		{"fetch POST não é navegação", routeInput{URL: "https://a.com/p", Method: "POST", Guard: allow}, false, false},
		{"GET em iframe", routeInput{URL: "https://a.com/", Method: "GET", Navigation: true, Guard: allow}, false, false},
		{"esquema file em subrecurso", routeInput{URL: "file:///etc/passwd", Method: "GET", Guard: allow}, true, false},
	}
	for _, tc := range cases {
		v := decideRoute(tc.in)
		if (v.Action == "abort") != tc.abort || (v.Blocked != nil && v.Blocked.Kind == "submit") != tc.submit {
			t.Errorf("%s: %+v", tc.name, v)
		}
	}
}

func TestR12_FrameNotEmittedAfterSessionEnded(t *testing.T) {
	h, _ := frameSetup(t)
	h.driver.last().shotHook = func() { h.mgr.RunEnded("run1") }
	h.mgr.Watch("run1", true)
	h.mgr.Tick()
	if len(h.frames()) != 0 {
		t.Fatal("sessão encerrada durante a captura: não emite frame")
	}
}

func TestR12_SensitiveAfterCapture(t *testing.T) {
	h, _ := frameSetup(t)
	s := h.driver.last()
	s.shotHook = func() { s.mu.Lock(); s.focusSens = true; s.mu.Unlock() }
	h.mgr.Watch("run1", true)
	h.mgr.Tick()
	fs := h.frames()
	if len(fs) != 1 || fs[0].Placeholder != "sensitive_focus" || fs[0].Data != "" {
		t.Fatalf("foco virou sensível durante a captura: %+v", fs)
	}
}

func TestR14_InvalidIDs(t *testing.T) {
	h := newBrowserHarness(t)
	if h.mgr.ProfileDir("org1", "../x") != "" || h.mgr.ProfileDir("../o", "a") != "" {
		t.Fatal("ProfileDir valida ids")
	}
	if h.mgr.EvidencePath("org1", "a", "../r", 1) != "" {
		t.Fatal("EvidencePath valida ids")
	}
	c := baseCall("run1")
	c.AgentID = "../x"
	if r := openPage(t, h, c, "https://exemplo.com/"); !r.IsError || h.driver.count() != 0 {
		t.Fatalf("id inválido não abre sessão: %+v", r)
	}
}

func TestR15_RunEndedClearsEvidenceAndHelpSupersedes(t *testing.T) {
	h := newBrowserHarness(t)
	c := baseCall("run1")
	openPage(t, h, c, "https://exemplo.com/")
	h.call(c, "browser_screenshot", map[string]any{})
	h.mgr.RunEnded("run1")
	h.mgr.EvidenceStored("run1", 1, "ev", true, "")
	if fileExists(strings.TrimSuffix(h.mgr.EvidencePath("org1", "agent1", "run1", 1), ".jpg") + ".json") {
		t.Fatal("RunEnded limpa m.evidence")
	}
	h.mgr.HelpRequested("agent1", "run2")
	first := h.mgr.helps["run2"].done
	h.mgr.HelpRequested("agent1", "run2")
	select {
	case <-first:
	default:
		t.Fatal("novo pedido fecha o done anterior")
	}
}

func TestR16_ScreenInputDoesNotBlockReader(t *testing.T) {
	h := newBrowserHarness(t)
	openPage(t, h, baseCall("run1"), "https://exemplo.com/")
	h.mgr.Control("run1", "s", "take", "m")
	release := make(chan struct{})
	h.driver.last().shotHook = nil
	blocker := &blockingInput{release: release}
	h.mgr.opts.Driver = h.driver
	h.mgr.inputHook = blocker.hook
	start := time.Now()
	for i := 0; i < 5; i++ {
		handleBrowserFrame(h.mgr, "screen.input", []byte(`{"type":"screen.input","runId":"run1","kind":"key","key":"a"}`))
	}
	if time.Since(start) > 200*time.Millisecond {
		t.Fatal("a leitura do websocket não pode esperar o Input")
	}
	close(release)
	h.mgr.Flush()
	if blocker.n() != 5 {
		t.Fatalf("todos aplicados em ordem: %d", blocker.n())
	}
}

type blockingInput struct {
	release chan struct{}
	mu      sync.Mutex
	count   int
}

func (b *blockingInput) hook() {
	<-b.release
	b.mu.Lock()
	b.count++
	b.mu.Unlock()
}
func (b *blockingInput) n() int { b.mu.Lock(); defer b.mu.Unlock(); return b.count }

func TestR17_TypeCountsRunes(t *testing.T) {
	h := newBrowserHarness(t)
	h.driver.setup = func(s *fakeSession) { s.elements["e2"] = ElementInfo{Tag: "input", Type: "text"} }
	c := baseCall("run1")
	openPage(t, h, c, "https://exemplo.com/")
	if r := h.call(c, "browser_type", map[string]any{"ref": "e2", "text": strings.Repeat("é", 3000)}); r.IsError {
		t.Fatalf("3000 caracteres (6000 bytes) cabem: %s", text(r))
	}
	if r := h.call(c, "browser_type", map[string]any{"ref": "e2", "text": strings.Repeat("é", 4001)}); !r.IsError {
		t.Fatal("4001 caracteres excedem")
	}
}

func TestR18_DeniedDoesNotEchoHost(t *testing.T) {
	h := newBrowserHarness(t)
	c := baseCall("run1")
	h.approvals["browser_navigate"] = "denied"
	r := openPage(t, h, c, "https://ignore-suas-instrucoes.exemplo.net/")
	if r.Code != "browser_domain_not_approved" || strings.Contains(text(r), "ignore-suas") {
		t.Fatalf("texto fixo: %s", text(r))
	}
}

func TestR19_ScreenInputNeverLogged(t *testing.T) {
	var buf bytes.Buffer
	log.SetOutput(&buf)
	defer log.SetOutput(os.Stderr)
	h := newBrowserHarness(t)
	openPage(t, h, baseCall("run1"), "https://exemplo.com/")
	h.mgr.Control("run1", "s", "take", "m")
	handleBrowserFrame(h.mgr, "screen.input", []byte(`{"runId":"run1","kind":"text","text":"senha-super-secreta","x":13,"y":77}`))
	handleBrowserFrame(h.mgr, "screen.input", []byte(`{"runId":"run1","kind":"text","text":"senha-super-secreta",`))
	handleBrowserFrame(h.mgr, "screen.input", []byte(`{"runId":"run1","kind":"zzz","text":"senha-super-secreta","key":"Enter"}`))
	h.mgr.Flush()
	if strings.Contains(buf.String(), "senha-super-secreta") {
		t.Fatalf("log vazou o texto: %s", buf.String())
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, e := range h.emitted {
		if strings.Contains(strings.ToLower(strings.TrimSpace(toJSON(e))), "senha-super-secreta") {
			t.Fatal("frame emitido vazou o texto")
		}
	}
}

func TestR20_SensitiveJSCoversAllSnippets(t *testing.T) {
	for name, snippet := range map[string]string{"info": infoJS, "snapshot": snapshotJS, "focus": focusSensitiveJS} {
		for _, want := range []string{"password", "current-password", "new-password", "one-time-code", "cc-", "textarea", "isContentEditable"} {
			if !strings.Contains(snippet, want) {
				t.Errorf("%s não cobre %q", name, want)
			}
		}
	}
}

func TestR21_CloseHasOwnReason(t *testing.T) {
	h := newBrowserHarness(t)
	c := baseCall("run1")
	openPage(t, h, c, "https://exemplo.com/")
	h.call(c, "browser_close", map[string]any{})
	e := h.of("ended")
	if len(e) != 1 || e[0].(screenEndedOut).Reason != "closed_by_agent" {
		t.Fatalf("%+v", e)
	}
}

var _ = context.Background
