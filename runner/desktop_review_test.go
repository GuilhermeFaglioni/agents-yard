package main

import (
	"context"
	"math"
	"sync"
	"testing"
	"time"
)

// Revisão da fatia 02 (achados 1–15).

func vscodeHarness(t *testing.T) (*desktopHarness, desktopCall) {
	h := newDesktopHarness(t)
	h.driver.front = AppInfo{BundleID: "com.microsoft.VSCode", Name: "VS Code"}
	h.driver.focus = FocusInfo{Known: true, Role: "AXTextArea"}
	c := h.deskCall("run1")
	c.Cfg.Apps = []desktopApp{{BundleID: "com.microsoft.VSCode", Name: "VS Code"}}
	return h, c
}

// B1: comando dividido entre chamadas num app com terminal embutido.
func TestA16_SplitCommandBuffer(t *testing.T) {
	h, c := vscodeHarness(t)
	if r := h.call(c, "desktop_type", map[string]any{"text": "rm -r"}); r.IsError {
		t.Fatalf("1ª parte: %s", fmtCode(r))
	}
	r := h.call(c, "desktop_type", map[string]any{"text": "f /tmp/alvo"})
	if r.Code != "approval_pending" || h.asked[0]["action"] != "type" {
		t.Fatalf("o buffer da sessão contém rm -rf: %s", fmtCode(r))
	}
	if len(h.driver.typed) != 1 {
		t.Fatalf("a 2ª parte não foi digitada: %v", h.driver.typed)
	}
	// o buffer é por app e zera ao trocar de app
	h2, c2 := vscodeHarness(t)
	h2.call(c2, "desktop_type", map[string]any{"text": "rm -r"})
	c2.Cfg.Apps = append(c2.Cfg.Apps, desktopApp{BundleID: "com.apple.TextEdit", Name: "TextEdit"})
	h2.driver.front = AppInfo{"com.apple.TextEdit", "TextEdit"}
	if r := h2.call(c2, "desktop_type", map[string]any{"text": "f /tmp/alvo"}); r.IsError {
		t.Fatalf("outro app, buffer zerado: %s", fmtCode(r))
	}
	// e é limitado a 512 caracteres
	h3, c3 := vscodeHarness(t)
	h3.call(c3, "desktop_type", map[string]any{"text": "rm -r"})
	for i := 0; i < 5; i++ {
		h3.call(c3, "desktop_type", map[string]any{"text": string(make([]rune, 0)) + repeatStr("x", 200)})
	}
	if r := h3.call(c3, "desktop_type", map[string]any{"text": "f"}); r.IsError {
		t.Fatalf("o trecho antigo saiu do buffer: %s", fmtCode(r))
	}
}

func repeatStr(s string, n int) string {
	out := ""
	for i := 0; i < n; i++ {
		out += s
	}
	return out
}

func TestA16_ReturnDefaultDangerous(t *testing.T) {
	h, c := vscodeHarness(t)
	if r := h.call(c, "desktop_key", map[string]any{"keys": "return"}); r.Code != "approval_pending" {
		t.Fatalf("return em IDE: %s", fmtCode(r))
	}
	// AXTextField é sempre campo comum
	h.driver.setFocus(FocusInfo{Known: true, Role: "AXTextField"})
	h.approvals["desktop_dangerous"] = "approved"
	n := h.askedN()
	if r := h.call(c, "desktop_key", map[string]any{"keys": "return"}); r.IsError || h.askedN() != n {
		t.Fatalf("AXTextField: %s", fmtCode(r))
	}
	// apps de documento: AXTextArea sem aprovação
	for _, id := range []string{"com.apple.TextEdit", "com.apple.Notes", "com.apple.iWork.Pages"} {
		h2 := newDesktopHarness(t)
		h2.driver.front = AppInfo{id, "Doc"}
		c2 := h2.deskCall("run1")
		c2.Cfg.Apps = []desktopApp{{BundleID: id, Name: "Doc"}}
		if r := h2.call(c2, "desktop_key", map[string]any{"keys": "return"}); r.IsError || h2.askedN() != 0 {
			t.Fatalf("%s: %s", id, fmtCode(r))
		}
	}
	// terminal embutido nunca é app de documento, mesmo na lista de documentos
	for _, id := range []string{"com.microsoft.VSCode", "com.todesktop.230313mzl4w4u92", "com.jetbrains.intellij", "com.apple.dt.Xcode"} {
		h3 := newDesktopHarness(t)
		h3.driver.front = AppInfo{id, "IDE"}
		c3 := h3.deskCall("run1")
		c3.Cfg.Apps = []desktopApp{{BundleID: id, Name: "IDE"}}
		if r := h3.call(c3, "desktop_type", map[string]any{"text": "a\nb"}); r.Code != "approval_pending" {
			t.Fatalf("%s: %s", id, fmtCode(r))
		}
	}
}

// B2: assumir o controle cancela a ação em curso, sem encerrar a sessão.
func TestA23_TakeCancelsInflight(t *testing.T) {
	h := newDesktopHarness(t)
	c := h.deskCall("run1")
	sid := c.Cfg.Session.SessionID
	var ctxErr error
	h.driver.typeHook = func(ctx context.Context) error {
		h.mgr.Control("run1", sid, "take", "m1")
		ctxErr = ctx.Err()
		return ctxErr
	}
	r := h.call(c, "desktop_type", map[string]any{"text": "texto"})
	if ctxErr == nil || r.Code != "human_control" {
		t.Fatalf("take cancela a ação: ctx=%v %s", ctxErr, fmtCode(r))
	}
	if len(h.ended()) != 0 || !h.mgr.SessionStatus("run1").Active {
		t.Fatal("a sessão continua viva")
	}
	h.mgr.Control("run1", sid, "release", "m1")
	h.driver.typeHook = nil
	if r := h.call(c, "desktop_scroll", map[string]any{"x": 1.0, "y": 1.0, "dy": 1.0}); r.IsError {
		t.Fatalf("depois de devolver: %s", fmtCode(r))
	}
}

func TestA23_QueuedCallAfterTake(t *testing.T) {
	h := newDesktopHarness(t)
	c := h.deskCall("run1")
	sid := c.Cfg.Session.SessionID
	release := make(chan struct{})
	entered := make(chan struct{}, 1)
	h.driver.typeHook = func(ctx context.Context) error {
		select {
		case entered <- struct{}{}:
		default:
		}
		select {
		case <-release:
		case <-ctx.Done():
		}
		return nil
	}
	done2 := make(chan toolResult, 1)
	go func() { h.call(c, "desktop_type", map[string]any{"text": "primeiro"}) }()
	<-entered
	go func() { done2 <- h.call(c, "desktop_click", map[string]any{"x": 10.0, "y": 10.0}) }()
	time.Sleep(100 * time.Millisecond)
	h.mgr.Control("run1", sid, "take", "m1")
	close(release)
	r2 := <-done2
	if r2.Code != "human_control" || len(h.driver.clicks) != 0 {
		t.Fatalf("a chamada na fila não age depois do take: %s cliques=%d", fmtCode(r2), len(h.driver.clicks))
	}
}

// B3: a expiração conta a partir da chegada com o relógio monotônico; concedida há 10 min vale mais 5.
func TestA18_DeadlineFromAcquire(t *testing.T) {
	h := newDesktopHarness(t)
	c := h.deskCall("run1")
	c.Cfg.Session.GrantedAt = h.clock.Now().Add(-10 * time.Minute).UTC().Format(time.RFC3339)
	h.call(c, "desktop_screenshot", nil)
	st := h.mgr.SessionStatus("run1")
	if !st.Active || st.ExpiresAt.Sub(h.clock.Now()) > 5*time.Minute+time.Second || st.ExpiresAt.Sub(h.clock.Now()) < 4*time.Minute {
		t.Fatalf("restam ~5 min: %+v", st)
	}
	h.clock.Advance(5*time.Minute + time.Second)
	h.mgr.Sweep()
	if e := h.ended(); len(e) != 1 || e[0].Reason != "expired" {
		t.Fatalf("ended: %+v", e)
	}
}

// B4: a janela sob o ponto muda durante o ritmo ou entre a checagem e o evento.
func TestA16_OwnerChangesDuringPace(t *testing.T) {
	h := newDesktopHarness(t)
	c := h.deskCall("run1")
	h.call(c, "desktop_click", map[string]any{"x": 10.0, "y": 10.0})
	h.mgr.opts.Sleep = func(ctx context.Context, d time.Duration) {
		h.driver.mu.Lock()
		h.driver.owner = func(x, y float64) (AppInfo, bool, error) { return AppInfo{"com.example.Other", "Other"}, true, nil }
		h.driver.mu.Unlock()
		h.clock.Advance(d)
	}
	r := h.call(c, "desktop_click", map[string]any{"x": 10.0, "y": 10.0})
	if r.Code != "desktop_app_not_allowed" || len(h.driver.clicks) != 1 {
		t.Fatalf("%s cliques=%d", fmtCode(r), len(h.driver.clicks))
	}
}

func TestA16_RecheckBeforePost(t *testing.T) {
	h := newDesktopHarness(t)
	c := h.deskCall("run1")
	n := 0
	h.driver.owner = func(x, y float64) (AppInfo, bool, error) {
		n++
		if n >= 2 { // a 1ª leitura passa; a conferência final já vê outro app
			return AppInfo{"com.example.Other", "Other"}, true, nil
		}
		return AppInfo{"com.apple.TextEdit", "TextEdit"}, true, nil
	}
	r := h.call(c, "desktop_click", map[string]any{"x": 10.0, "y": 10.0})
	if r.Code != "desktop_app_not_allowed" || len(h.driver.clicks) != 0 {
		t.Fatalf("%s cliques=%d", fmtCode(r), len(h.driver.clicks))
	}
	// foco que virou seguro entre a checagem e a digitação
	h2 := newDesktopHarness(t)
	c2 := h2.deskCall("run1")
	calls := 0
	h2.driver.mu.Lock()
	h2.driver.focusFn = func() FocusInfo {
		calls++
		if calls >= 2 {
			return FocusInfo{Known: true, Secure: true, Role: "AXTextField"}
		}
		return FocusInfo{Known: true, Role: "AXTextArea"}
	}
	h2.driver.mu.Unlock()
	if r := h2.call(c2, "desktop_type", map[string]any{"text": "oi"}); r.Code != "desktop_password_field" || len(h2.driver.typed) != 0 {
		t.Fatalf("%s typed=%v", fmtCode(r), h2.driver.typed)
	}
}

// B5: digitação longa em blocos de 16, conferindo app e foco entre eles.
func TestA15_TypeInChunks(t *testing.T) {
	h := newDesktopHarness(t)
	c := h.deskCall("run1")
	txt := repeatStr("a", 40)
	if r := h.call(c, "desktop_type", map[string]any{"text": txt}); r.IsError {
		t.Fatal(fmtCode(r))
	}
	if len(h.driver.typed) != 3 || len(h.driver.typed[0]) != 16 || len(h.driver.typed[1]) != 16 || len(h.driver.typed[2]) != 8 {
		t.Fatalf("blocos: %v", h.driver.typed)
	}
	// o app muda depois do 1º bloco
	h2 := newDesktopHarness(t)
	h2.driver.typeHook = func(ctx context.Context) error {
		h2.driver.mu.Lock()
		h2.driver.front = AppInfo{"com.apple.Safari", "Safari"}
		h2.driver.mu.Unlock()
		return nil
	}
	r := h2.call(h2.deskCall("run1"), "desktop_type", map[string]any{"text": txt})
	if !r.IsError || r.Code != "desktop_focus_changed" || len(h2.driver.typed) != 1 {
		t.Fatalf("app mudou: %s typed=%d", fmtCode(r), len(h2.driver.typed))
	}
	// o foco vira seguro depois do 1º bloco
	h3 := newDesktopHarness(t)
	h3.driver.typeHook = func(ctx context.Context) error {
		h3.driver.setFocus(FocusInfo{Known: true, Secure: true})
		return nil
	}
	r = h3.call(h3.deskCall("run1"), "desktop_type", map[string]any{"text": txt})
	if r.Code != "desktop_focus_changed" || len(h3.driver.typed) != 1 {
		t.Fatalf("foco seguro: %s typed=%d", fmtCode(r), len(h3.driver.typed))
	}
}

// B7: gerenciadores de senhas.
func TestA21_PasswordManagers(t *testing.T) {
	for _, id := range []string{"com.apple.Passwords", "com.apple.keychainaccess", "com.1password.1password", "com.agilebits.onepassword7", "com.bitwarden.desktop"} {
		h := newDesktopHarness(t)
		h.driver.front = AppInfo{id, "Senhas"}
		c := h.deskCall("run1")
		c.Cfg.Apps = []desktopApp{{BundleID: id, Name: "Senhas"}}
		if r := h.call(c, "desktop_click", map[string]any{"x": 10.0, "y": 10.0}); r.Code != "approval_pending" {
			t.Fatalf("%s: %s", id, fmtCode(r))
		}
		if r := h.call(c, "desktop_screenshot", nil); r.Code != "screenshot_blocked_sensitive_focus" || h.driver.capturesN() != 0 {
			t.Fatalf("%s screenshot: %s", id, fmtCode(r))
		}
		h.call(c, "desktop_scroll", map[string]any{"x": 1.0, "y": 1.0, "dy": 1.0})
	}
	// frames: marcador e sem captura
	h := newDesktopHarness(t)
	c := h.deskCall("run1")
	h.call(c, "desktop_scroll", map[string]any{"x": 1.0, "y": 1.0, "dy": 1.0})
	h.driver.front = AppInfo{"com.apple.Passwords", "Senhas"}
	h.mgr.Watch("run1", true)
	h.mgr.Tick()
	fs := h.frames()
	if len(fs) != 1 || fs[0].Placeholder != "sensitive_focus" || h.driver.capturesN() != 0 {
		t.Fatalf("frames: %+v", fs)
	}
}

// B10: DX/DY e coordenadas inválidos de screen.input.
func TestA23_InputValidation(t *testing.T) {
	h := newDesktopHarness(t)
	c := h.deskCall("run1")
	h.call(c, "desktop_scroll", map[string]any{"x": 1.0, "y": 1.0, "dy": 1.0})
	h.mgr.Control("run1", c.Cfg.Session.SessionID, "take", "m1")
	n := len(h.driver.scrolls)
	for _, in := range []ScreenInput{
		{Kind: "scroll", X: 1, Y: 1, DY: math.NaN()}, {Kind: "scroll", X: 1, Y: 1, DX: math.Inf(1)},
		{Kind: "scroll", X: 1, Y: 1, DY: 99999}, {Kind: "scroll", X: math.NaN(), Y: 1, DY: 1},
	} {
		h.mgr.Input("run1", in)
	}
	if len(h.driver.scrolls) != n {
		t.Fatalf("entradas inválidas aplicadas: %+v", h.driver.scrolls)
	}
	h.mgr.Input("run1", ScreenInput{Kind: "scroll", X: 1, Y: 1, DY: 100})
	if len(h.driver.scrolls) != n+1 {
		t.Fatal("entrada válida")
	}
}

// B13: StopAsync concorrente com Flush não corre (rodar com -race).
func TestA17_StopAsyncFlushRace(t *testing.T) {
	h := newDesktopHarness(t)
	var wg sync.WaitGroup
	for i := 0; i < 50; i++ {
		wg.Add(2)
		go func() { defer wg.Done(); h.mgr.StopAsync("run1", "stopped_by_user") }()
		go func() { defer wg.Done(); h.mgr.Flush() }()
	}
	wg.Wait()
	h.mgr.Flush()
}

// B14: limpeza dos mapas internos.
func TestA24_Cleanup(t *testing.T) {
	h := newDesktopHarness(t)
	c := h.deskCall("run1")
	h.call(c, "desktop_screenshot", nil)
	h.mgr.Stop("run1", "run_ended")
	h.mgr.mu.Lock()
	n := len(h.mgr.evSeq) + len(h.mgr.evLast) + len(h.mgr.evDir)
	h.mgr.mu.Unlock()
	if n != 0 {
		t.Fatalf("mapas de evidência do run encerrado: %d", n)
	}
	for i := 0; i < 400; i++ {
		c := h.deskCall("run2")
		c.Cfg.Session.SessionID = "s" + repeatStr("x", i%7) + string(rune('a'+i%26)) + string(rune('a'+i/26))
		h.call(c, "desktop_scroll", map[string]any{"x": 1.0, "y": 1.0, "dy": 1.0})
		h.mgr.Stop("run2", "stopped_by_user")
	}
	h.mgr.mu.Lock()
	n = len(h.mgr.endedIDs)
	h.mgr.mu.Unlock()
	if n > 256 {
		t.Fatalf("endedIDs limitado: %d", n)
	}
}

// B8: a varredura tem relógio próprio e roda mesmo com a captura de frames lenta.
func TestA18_SweepOwnTicker(t *testing.T) {
	h := newDesktopHarness(t)
	h.call(h.deskCall("run1"), "desktop_scroll", map[string]any{"x": 1.0, "y": 1.0, "dy": 1.0})
	h.clock.Advance(16 * time.Minute)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	h.driver.mu.Lock()
	h.driver.captureDelay = 2 * time.Second
	h.driver.mu.Unlock()
	h.mgr.Watch("run1", true)
	h.mgr.Start(ctx)
	deadline := time.Now().Add(time.Second)
	for time.Now().Before(deadline) && len(h.ended()) == 0 {
		time.Sleep(20 * time.Millisecond)
	}
	if e := h.ended(); len(e) != 1 || e[0].Reason != "expired" {
		t.Fatalf("expiração presa atrás da captura: %+v", e)
	}
}
