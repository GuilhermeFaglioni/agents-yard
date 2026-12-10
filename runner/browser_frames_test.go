package main

import (
	"bytes"
	"encoding/base64"
	"image/color"
	"image/jpeg"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"
)

func frameSetup(t *testing.T) (*browserHarness, browserCall) {
	h := newBrowserHarness(t)
	c := baseCall("run1")
	openPage(t, h, c, "https://exemplo.com/")
	return h, c
}

func TestA1_HumanControlRaisesFrameRateAndReleaseRestoresIt(t *testing.T) {
	h, _ := frameSetup(t)
	s := h.driver.last()
	h.mgr.Watch("run1", true)
	h.mgr.Tick()
	s.mu.Lock()
	s.shot = color.RGBA{R: 0, G: 220, A: 255}
	s.mu.Unlock()
	h.mgr.Control("run1", "sess-run1", "take", "m1")
	h.clock.Advance(100 * time.Millisecond)
	h.mgr.Tick()
	if len(h.frames()) != 2 {
		t.Fatalf("controle humano permite novo frame em 100 ms: %d", len(h.frames()))
	}
	s.mu.Lock()
	s.shot = color.RGBA{B: 220, A: 255}
	s.mu.Unlock()
	h.mgr.Control("run1", "sess-run1", "release", "m1")
	h.clock.Advance(100 * time.Millisecond)
	h.mgr.Tick()
	if len(h.frames()) != 2 {
		t.Fatalf("release restaura o limite de 500 ms: %d", len(h.frames()))
	}
	h.clock.Advance(400 * time.Millisecond)
	h.mgr.Tick()
	if len(h.frames()) != 3 {
		t.Fatalf("após 500 ms o frame volta a sair: %d", len(h.frames()))
	}
}

func TestA2_TabsSanitizeAndOnlyEmitWhileWatching(t *testing.T) {
	h, _ := frameSetup(t)
	s := h.driver.last()
	s.tabs = make([]TabInfo, 21)
	for i := range s.tabs {
		s.tabs[i] = TabInfo{ID: strings.Repeat("x", 70), Index: i, URL: "https://user:secret@example.com/" + strings.Repeat("a", 2100), Title: strings.Repeat("ação", 60), Active: i == 0}
	}
	s.tabs[1].URL = "javascript:alert(1)"
	h.mgr.Tick()
	for _, event := range h.emitted {
		if _, ok := event.(screenTabsOut); ok {
			t.Fatal("abas não são enviadas sem watch")
		}
	}
	h.mgr.Watch("run1", true)
	var got screenTabsOut
	for _, event := range h.emitted {
		if tabs, ok := event.(screenTabsOut); ok {
			got = tabs
		}
	}
	if len(got.Tabs) != 20 || len(got.Tabs[0].ID) > 64 || len([]rune(got.Tabs[0].Title)) > 200 || len(got.Tabs[0].URL) > 2048 || strings.Contains(got.Tabs[0].URL, "secret") {
		t.Fatalf("limites e userinfo: %+v", got)
	}
	if got.Tabs[1].URL != "about:blank" {
		t.Fatalf("esquema inválido precisa virar about:blank: %+v", got.Tabs[1])
	}
}

func TestA2_URLUserInfoIsRemovedBeforeTruncation(t *testing.T) {
	url := "https://user:secret@example.com/" + strings.Repeat("a", browserMaxURL-len("https://user:secret@example.com/")-1) + "%20tail"
	got := sanitizeTabURL(url)
	if got == "about:blank" || len(got) > browserMaxURL || strings.Contains(got, "secret") {
		t.Fatalf("URL válida precisa ser sanitizada antes do limite: %q", got)
	}
}

func TestA1_ReleaseAndRetakeDiscardQueuedNavigation(t *testing.T) {
	h, _ := frameSetup(t)
	s := h.driver.last()
	h.mgr.Control("run1", "sess-run1", "take", "ana")
	entered := make(chan struct{})
	resume := make(chan struct{})
	var once sync.Once
	h.mgr.inputHook = func() {
		once.Do(func() {
			close(entered)
			<-resume
		})
	}
	h.mgr.InputAsync("run1", ScreenInput{Kind: "key", Key: "a"})
	<-entered
	h.mgr.InputAsync("run1", ScreenInput{Kind: "nav", NavAction: "goto", URL: "https://exemplo.com/ana"})
	h.mgr.Control("run1", "sess-run1", "release", "ana")
	h.mgr.Control("run1", "sess-run1", "take", "bruno")
	close(resume)
	h.mgr.Flush()
	s.mu.Lock()
	currentURL := s.cur
	s.mu.Unlock()
	if currentURL == "https://exemplo.com/ana" {
		t.Fatal("navegação enfileirada por Ana não pode executar sob o controle de Bruno")
	}
}

func TestA1_StaleReleaseCannotRevokeNewerControl(t *testing.T) {
	h, _ := frameSetup(t)
	h.mgr.Control("run1", "sess-run1", "take", "ana", 1)
	h.mgr.Control("run1", "sess-run1", "take", "bruno", 3)
	h.mgr.Control("run1", "sess-run1", "release", "ana", 1)
	h.mgr.Input("run1", ScreenInput{Kind: "key", Key: "a", ControlEpoch: 3})
	s := h.driver.last()
	if len(s.inputs) != 1 {
		t.Fatal("release de geração antiga não pode revogar o controle atual")
	}
}

func TestA1_ReleaseDuringCaptureDropsSlowBrowserFrame(t *testing.T) {
	h, _ := frameSetup(t)
	h.mgr.Watch("run1", true)
	h.mgr.frame(h.mgr.byRun("run1"))
	h.mgr.Control("run1", "sess-run1", "take", "ana")
	before := len(h.frames())
	s := h.driver.last()
	s.shotHook = func() { h.mgr.Control("run1", "sess-run1", "release", "ana") }
	h.clock.Advance(100 * time.Millisecond)
	h.mgr.Tick()
	if got := len(h.frames()); got != before {
		t.Fatalf("captura iniciada no intervalo rápido não pode escapar após release: %d -> %d frames", before, got)
	}
}

func TestA2_TabChangesAreDebouncedTo250Milliseconds(t *testing.T) {
	h, _ := frameSetup(t)
	h.mgr.Watch("run1", true)
	countTabs := func() int {
		n := 0
		for _, event := range h.emitted {
			if _, ok := event.(screenTabsOut); ok {
				n++
			}
		}
		return n
	}
	if countTabs() != 1 {
		t.Fatalf("watch envia a lista inicial: %d", countTabs())
	}
	s := h.driver.last()
	s.tabs = []TabInfo{{ID: "tab-0", Index: 0, URL: "https://exemplo.com/mudou", Active: true}}
	h.clock.Advance(200 * time.Millisecond)
	h.mgr.Tick()
	if countTabs() != 1 {
		t.Fatalf("mudança antes de 250 ms deve aguardar debounce: %d", countTabs())
	}
	h.clock.Advance(50 * time.Millisecond)
	h.mgr.Tick()
	if countTabs() != 2 {
		t.Fatalf("mudança deve ser enviada ao completar 250 ms: %d", countTabs())
	}
}

func TestA2_InitialTabsSnapshotIsNotDuplicated(t *testing.T) {
	h, _ := frameSetup(t)
	s := h.driver.last()
	entered, resume, done := make(chan struct{}), make(chan struct{}), make(chan struct{})
	s.tabsHook = func() {
		select {
		case <-entered:
		default:
			close(entered)
		}
		<-resume
	}
	go func() { h.mgr.Watch("run1", true); close(done) }()
	<-entered
	h.mgr.Tick()
	close(resume)
	<-done
	count := 0
	for _, event := range h.emitted {
		if _, ok := event.(screenTabsOut); ok {
			count++
		}
	}
	if count != 1 {
		t.Fatalf("snapshot inicial deve ser emitido uma única vez: %d", count)
	}
}

func TestA5_HumanNavigationUsesAllowlistAndSupportsActions(t *testing.T) {
	h, c := frameSetup(t)
	h.mgr.Control("run1", "sess-run1", "take", "m1")
	h.mgr.InputAsync("run1", ScreenInput{Kind: "nav", NavAction: "tab_close", TabID: "tab-0"})
	h.mgr.Flush()
	var lastTabResult screenNavResult
	for _, event := range h.emitted {
		if r, ok := event.(screenNavResult); ok {
			lastTabResult = r
		}
	}
	if lastTabResult.OK || lastTabResult.Code != "last_tab" {
		t.Fatalf("fechar a última aba é recusado: %+v", lastTabResult)
	}
	h.mgr.InputAsync("run1", ScreenInput{Kind: "nav", NavAction: "goto", URL: "https://fora.com/"})
	h.mgr.Flush()
	var result screenNavResult
	for _, event := range h.emitted {
		if r, ok := event.(screenNavResult); ok {
			result = r
		}
	}
	if result.OK || result.Code != "domain_not_allowed" || len(h.driver.last().opened) != 1 {
		t.Fatalf("domínio fora da lista não navega: result=%+v opened=%v", result, h.driver.last().opened)
	}
	for _, action := range []string{"back", "forward", "reload", "tab_new"} {
		h.mgr.InputAsync("run1", ScreenInput{Kind: "nav", SessionKind: "browser", NavAction: action})
		h.mgr.Flush()
	}
	h.mgr.InputAsync("run1", ScreenInput{Kind: "nav", NavAction: "tab_activate", TabID: "tab-1"})
	h.mgr.Flush()
	h.mgr.InputAsync("run1", ScreenInput{Kind: "nav", NavAction: "goto", URL: "https://exemplo.com/proxima"})
	h.mgr.Flush()
	h.mgr.InputAsync("run1", ScreenInput{Kind: "nav", NavAction: "tab_close", TabID: "tab-0"})
	h.mgr.Flush()
	if len(h.driver.last().opened) != 2 || h.driver.last().opened[1] != "https://exemplo.com/proxima" {
		t.Fatalf("goto permitido: opened=%v emitted=%+v", h.driver.last().opened, h.emitted)
	}
	session := h.driver.last()
	if !reflect.DeepEqual(session.historyActions, []string{"back", "forward", "reload"}) ||
		!reflect.DeepEqual(session.switches, []int{1}) ||
		!reflect.DeepEqual(session.closes, []int{0}) {
		t.Fatalf("ações humanas encaminhadas incorretamente: history=%v switch=%v close=%v", session.historyActions, session.switches, session.closes)
	}
	_ = c
}

func TestA5_HumanNavigationEnforcesEightTabLimit(t *testing.T) {
	h, _ := frameSetup(t)
	h.mgr.Control("run1", "sess-run1", "take", "m1")
	for i := 0; i < browserMaxTabs-1; i++ {
		h.mgr.InputAsync("run1", ScreenInput{Kind: "nav", NavAction: "tab_new"})
		h.mgr.Flush()
	}
	h.mgr.InputAsync("run1", ScreenInput{Kind: "nav", NavAction: "tab_new"})
	h.mgr.Flush()
	var result screenNavResult
	for _, event := range h.emitted {
		if r, ok := event.(screenNavResult); ok {
			result = r
		}
	}
	if result.OK || result.Code != "tab_limit" {
		t.Fatalf("nona aba deve respeitar o teto de oito: %+v", result)
	}
}

func TestA6_FramesOnlyWithWatcher(t *testing.T) {
	h, _ := frameSetup(t)
	h.mgr.Tick()
	if len(h.frames()) != 0 {
		t.Fatal("sem espectador não há frame")
	}
	h.mgr.Watch("run1", true)
	h.mgr.Tick()
	if len(h.frames()) != 1 {
		t.Fatalf("com espectador, 1 frame: %d", len(h.frames()))
	}
	f := h.frames()[0]
	if f.Type != "screen.frame" || f.RunID != "run1" || f.SessionKind != "browser" || f.Mime != "image/jpeg" || f.Width != 1600 || f.Height != 900 {
		t.Fatalf("frame metadata should match the original browser viewport, got %dx%d", f.Width, f.Height)
	}
	data, err := base64.StdEncoding.DecodeString(f.Data)
	if err != nil {
		t.Fatal(err)
	}
	config, err := jpeg.DecodeConfig(bytes.NewReader(data))
	if err != nil || config.Width != 1024 || config.Height != 576 {
		t.Fatalf("imagem reduzida, mas metadados preservam o viewport: config=%+v err=%v", config, err)
	}
	h.mgr.Watch("run1", false)
	h.clock.Advance(time.Minute)
	h.mgr.Tick()
	if len(h.frames()) != 1 {
		t.Fatal("watching:false para os frames")
	}
}

func TestA6_FramesRateAndChange(t *testing.T) {
	h, _ := frameSetup(t)
	s := h.driver.last()
	h.mgr.Watch("run1", true)
	h.mgr.Tick() // t0
	h.clock.Advance(600 * time.Millisecond)
	h.mgr.Tick() // igual, < 5 s
	if len(h.frames()) != 1 {
		t.Fatalf("imagem igual não reenvia: %d", len(h.frames()))
	}
	s.mu.Lock()
	s.shot = color.RGBA{0, 200, 0, 255}
	s.mu.Unlock()
	h.clock.Advance(100 * time.Millisecond) // 700 ms desde o último
	h.mgr.Tick()
	if len(h.frames()) != 2 {
		t.Fatalf("mudou e passou 500 ms: %d", len(h.frames()))
	}
	s.mu.Lock()
	s.shot = color.RGBA{0, 0, 200, 255}
	s.mu.Unlock()
	h.clock.Advance(200 * time.Millisecond)
	h.mgr.Tick()
	if len(h.frames()) != 2 {
		t.Fatalf("máx. 2 fps: %d", len(h.frames()))
	}
	h.clock.Advance(400 * time.Millisecond)
	h.mgr.Tick()
	if len(h.frames()) != 3 {
		t.Fatalf("depois de 500 ms: %d", len(h.frames()))
	}
	h.clock.Advance(5 * time.Second)
	h.mgr.Tick()
	if len(h.frames()) != 4 {
		t.Fatalf("a cada 5 s mesmo sem mudar: %d", len(h.frames()))
	}
	fs := h.frames()
	for i := 1; i < len(fs); i++ {
		if fs[i].Seq <= fs[i-1].Seq {
			t.Fatal("seq crescente")
		}
	}
}

func TestA6_FrameSizeLimit(t *testing.T) {
	h, _ := frameSetup(t)
	h.driver.last().noisy = true
	h.mgr.Watch("run1", true)
	h.mgr.Tick()
	for _, f := range h.frames() {
		if len(f.Data) > 273068 {
			t.Fatalf("frame de %d caracteres excede 273068", len(f.Data))
		}
	}
}

func TestA6_SensitiveFocusPlaceholder(t *testing.T) {
	h, _ := frameSetup(t)
	h.mgr.Watch("run1", true)
	h.driver.last().focusSens = true
	h.mgr.Tick()
	fs := h.frames()
	if len(fs) != 1 || fs[0].Placeholder != "sensitive_focus" || fs[0].Data != "" {
		t.Fatalf("marcador sem imagem: %+v", fs)
	}
	h.clock.Advance(600 * time.Millisecond)
	h.mgr.Tick()
	if len(h.frames()) != 1 {
		t.Fatal("o marcador não repete a cada tick")
	}
	h.driver.last().focusSens = false
	h.clock.Advance(600 * time.Millisecond)
	h.mgr.Tick()
	fs = h.frames()
	if len(fs) != 2 || fs[1].Data == "" || fs[1].Placeholder != "" {
		t.Fatalf("volta a enviar imagem: %+v", fs)
	}
}
