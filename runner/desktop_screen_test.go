package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/color"
	"image/jpeg"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestA17_StopImmediate(t *testing.T) {
	h := newDesktopHarness(t)
	blocked := make(chan struct{})
	h.driver.typeHook = func(ctx context.Context) error {
		close(blocked)
		<-ctx.Done() // digitação longa: só termina quando o contexto é cancelado
		return ctx.Err()
	}
	c := h.deskCall("run1")
	var wg sync.WaitGroup
	var res toolResult
	wg.Add(1)
	go func() {
		defer wg.Done()
		res = h.call(c, "desktop_type", map[string]any{"text": "um texto longo"})
	}()
	<-blocked
	start := time.Now()
	h.mgr.Stop("run1", "stopped_by_user")
	if d := time.Since(start); d > time.Second {
		t.Fatalf("Parar levou %v", d)
	}
	wg.Wait()
	if !res.IsError || res.Code != "desktop_stopped" {
		t.Fatalf("a ação em curso é cancelada: %s", fmtCode(res))
	}
	if h.driver.releasedN() == 0 {
		t.Fatal("solta teclas e botões")
	}
	e := h.ended()
	if len(e) != 1 || e[0].Reason != "stopped_by_user" || e[0].SessionKind != "desktop" {
		t.Fatalf("ended: %+v", e)
	}
	// o mesmo turno (mesma sessão) não revive
	h.driver.typeHook = nil
	if r := h.call(c, "desktop_type", map[string]any{"text": "x"}); r.Code != "desktop_session_required" {
		t.Fatalf("travado: %s", fmtCode(r))
	}
	h.mgr.Stop("run1", "stopped_by_user")
	if len(h.ended()) != 1 {
		t.Fatal("Parar de novo não repete o screen.ended")
	}
}

func TestA17_StopFrame(t *testing.T) {
	h := newDesktopHarness(t)
	c := h.deskCall("run1")
	h.call(c, "desktop_screenshot", nil)
	// sessionKind do navegador não toca o desktop
	handleDesktopFrame(h.mgr, "screen.stop", []byte(`{"runId":"run1","sessionKind":"browser","reason":"stopped_by_user"}`))
	h.mgr.Flush()
	if len(h.ended()) != 0 {
		t.Fatal("stop do navegador não encerra o desktop")
	}
	handleDesktopFrame(h.mgr, "screen.stop", []byte(`{"runId":"run1","sessionKind":"desktop","reason":"disabled"}`))
	h.mgr.Flush()
	if e := h.ended(); len(e) != 1 || e[0].Reason != "disabled" {
		t.Fatalf("ended: %+v", e)
	}
	// motivo inventado vira stopped_by_user
	h2 := newDesktopHarness(t)
	h2.call(h2.deskCall("run1"), "desktop_screenshot", nil)
	handleDesktopFrame(h2.mgr, "screen.stop", []byte(`{"runId":"run1","sessionKind":"desktop","reason":"qualquer"}`))
	h2.mgr.Flush()
	if e := h2.ended(); len(e) != 1 || e[0].Reason != "stopped_by_user" {
		t.Fatalf("ended: %+v", e)
	}
}

func decodeJPEG(t *testing.T, b64 string) image.Image {
	t.Helper()
	raw, err := base64.StdEncoding.DecodeString(b64)
	if err != nil {
		t.Fatal(err)
	}
	img, err := jpeg.Decode(bytes.NewReader(raw))
	if err != nil {
		t.Fatal(err)
	}
	return img
}

func TestA21_Screenshot(t *testing.T) {
	h := newDesktopHarness(t)
	c := h.deskCall("run1")
	r := h.call(c, "desktop_screenshot", nil)
	if r.IsError {
		t.Fatal(fmtCode(r))
	}
	blk := imageBlock(t, r)
	if blk.MimeType != "image/jpeg" {
		t.Fatalf("mime: %s", blk.MimeType)
	}
	img := decodeJPEG(t, blk.Data)
	if img.Bounds().Dx() != 1568 || img.Bounds().Dy() < 780 || img.Bounds().Dy() > 788 {
		t.Fatalf("1568 px de largura: %v", img.Bounds())
	}
	if raw, _ := base64.StdEncoding.DecodeString(blk.Data); len(raw) > 1<<20 {
		t.Fatalf("≤ 1 MiB: %d", len(raw))
	}
	mustContain(t, text(r), "1568")
	// tela pequena: sem ampliar
	h2 := newDesktopHarness(t)
	h2.driver.screenW, h2.driver.screenH = 800, 500
	img2 := decodeJPEG(t, imageBlock(t, h2.call(h2.deskCall("run1"), "desktop_screenshot", nil)).Data)
	if img2.Bounds().Dx() != 800 {
		t.Fatalf("800 px: %v", img2.Bounds())
	}
	// ruído incompressível ainda cabe em 1 MiB
	h3 := newDesktopHarness(t)
	h3.driver.noisy = true
	r3 := h3.call(h3.deskCall("run1"), "desktop_screenshot", nil)
	if r3.IsError {
		t.Fatal(fmtCode(r3))
	}
	if raw, _ := base64.StdEncoding.DecodeString(imageBlock(t, r3).Data); len(raw) > 1<<20 {
		t.Fatalf("≤ 1 MiB com ruído: %d", len(raw))
	}
}

func TestA21_ScreenshotSensitive(t *testing.T) {
	h := newDesktopHarness(t)
	h.driver.setFocus(FocusInfo{Known: true, Secure: true})
	r := h.call(h.deskCall("run1"), "desktop_screenshot", nil)
	if r.Code != "screenshot_blocked_sensitive_focus" || !r.IsError {
		t.Fatalf("foco seguro: %s", fmtCode(r))
	}
	for _, c := range r.Content {
		if c.Type == "image" {
			t.Fatal("sem imagem")
		}
	}
	if h.driver.capturesN() != 0 {
		t.Fatal("não captura com foco sensível")
	}
	if _, err := os.Stat(filepath.Join(h.home, "orgs")); err == nil {
		t.Fatal("sem evidência")
	}
	// foco só desconhecido não bloqueia a captura
	h.driver.setFocus(FocusInfo{Known: false})
	if r := h.call(h.deskCall("run1"), "desktop_screenshot", nil); r.IsError {
		t.Fatalf("foco desconhecido: %s", fmtCode(r))
	}
}

func TestA21_Evidence(t *testing.T) {
	h := newDesktopHarness(t)
	c := h.deskCall("run1")
	h.call(c, "desktop_screenshot", nil)
	dir := filepath.Join(h.home, "orgs", "org1", "agents", "agent1", "evidence", "run1", "desktop")
	if h.mgr.EvidencePath("org1", "agent1", "run1", 1) != filepath.Join(dir, "1.jpg") {
		t.Fatalf("caminho: %s", h.mgr.EvidencePath("org1", "agent1", "run1", 1))
	}
	b, err := os.ReadFile(filepath.Join(dir, "1.jpg"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := jpeg.Decode(bytes.NewReader(b)); err != nil {
		t.Fatal("evidência é JPEG")
	}
	// no máximo 1 por segundo; a imagem ao modelo vem sempre
	h.clock.Advance(300 * time.Millisecond)
	r := h.call(c, "desktop_screenshot", nil)
	imageBlock(t, r)
	if _, err := os.Stat(filepath.Join(dir, "2.jpg")); err == nil {
		t.Fatal("≤ 1 evidência por segundo")
	}
	h.clock.Advance(time.Second)
	h.call(c, "desktop_screenshot", nil)
	if _, err := os.Stat(filepath.Join(dir, "2.jpg")); err != nil {
		t.Fatal("passou 1 s: nova evidência")
	}
	// sidecar só com kind desktop
	h.mgr.EvidenceStored("run1", 1, "ev-9", true, "", "browser")
	if _, err := os.Stat(filepath.Join(dir, "1.json")); err == nil {
		t.Fatal("o evidence.stored do navegador não é do desktop")
	}
	h.mgr.EvidenceStored("run1", 1, "ev-9", true, "", "desktop")
	body, err := os.ReadFile(filepath.Join(dir, "1.json"))
	if err != nil || !strings.Contains(string(body), "ev-9") {
		t.Fatalf("sidecar: %v %s", err, body)
	}
	if h.mgr.EvidencePath("../x", "agent1", "run1", 1) != "" {
		t.Fatal("ids validados")
	}
}

func frameSetupDesktop(t *testing.T) (*desktopHarness, desktopCall) {
	h := newDesktopHarness(t)
	c := h.deskCall("run1")
	h.call(c, "desktop_scroll", map[string]any{"x": 1.0, "y": 1.0, "dy": 1.0}) // cria a sessão sem capturar
	return h, c
}

func TestA22_FramesOnlyWithWatcher(t *testing.T) {
	h, _ := frameSetupDesktop(t)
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
	if f.Type != "screen.frame" || f.RunID != "run1" || f.SessionKind != "desktop" || f.Mime != "image/jpeg" || f.Width != 2000 || f.Height != 1000 || f.Seq != 1 {
		t.Fatalf("metadados do frame: tipo=%s sessão=%s dimensões=%dx%d sequência=%d", f.Type, f.SessionKind, f.Width, f.Height, f.Seq)
	}
	if img := decodeJPEG(t, f.Data); img.Bounds().Dx() != 1024 {
		t.Fatalf("JPEG reduzido para transporte: %v", img.Bounds())
	}
	h.mgr.Watch("run1", false)
	h.clock.Advance(time.Minute)
	h.mgr.Tick()
	if len(h.frames()) != 1 {
		t.Fatal("watching:false para os frames")
	}
	// sem sessão não há frame
	h2 := newDesktopHarness(t)
	h2.mgr.Watch("run1", true)
	h2.mgr.Tick()
	if len(h2.frames()) != 0 || h2.driver.capturesN() != 0 {
		t.Fatal("sem sessão não captura")
	}
}

func TestA23_RetinaHumanInputUsesLogicalScreenCoordinates(t *testing.T) {
	h, _ := frameSetupDesktop(t)
	h.driver.screenW, h.driver.screenH, h.driver.captureScale = 1440, 900, 2
	h.mgr.Watch("run1", true)
	h.mgr.Tick()
	frames := h.frames()
	if len(frames) != 1 || frames[0].Width != 1440 || frames[0].Height != 900 {
		if len(frames) == 0 {
			t.Fatal("frame Retina não foi emitido")
		}
		t.Fatalf("frame deve anunciar 1440x900 pontos lógicos, got %dx%d", frames[0].Width, frames[0].Height)
	}
	if img := decodeJPEG(t, frames[0].Data); img.Bounds().Dx() != 1024 {
		t.Fatalf("JPEG permanece reduzido, got %v", img.Bounds())
	}
	h.mgr.Control("run1", "sess-run1", "take", "m1")
	h.mgr.Input("run1", ScreenInput{Kind: "mouse", X: 720, Y: 450, Button: "left"})
	if clicks := h.driver.clicks; len(clicks) != 1 || clicks[0].X != 720 || clicks[0].Y != 450 {
		t.Fatalf("clique no centro de tela Retina deve chegar em (720,450) pontos, got %+v", clicks)
	}
}

func TestA22_FramesRateAndChange(t *testing.T) {
	h, _ := frameSetupDesktop(t)
	h.mgr.Watch("run1", true)
	h.mgr.Tick()
	h.clock.Advance(600 * time.Millisecond)
	h.mgr.Tick() // igual, < 5 s
	if len(h.frames()) != 1 {
		t.Fatalf("imagem igual não reenvia: %d", len(h.frames()))
	}
	h.driver.mu.Lock()
	h.driver.shot = color.RGBA{0, 200, 0, 255}
	h.driver.mu.Unlock()
	h.clock.Advance(100 * time.Millisecond)
	h.mgr.Tick()
	if len(h.frames()) != 2 {
		t.Fatalf("mudou e passou 500 ms: %d", len(h.frames()))
	}
	h.driver.mu.Lock()
	h.driver.shot = color.RGBA{200, 0, 0, 255}
	h.driver.mu.Unlock()
	h.clock.Advance(200 * time.Millisecond) // < 500 ms
	h.mgr.Tick()
	if len(h.frames()) != 2 {
		t.Fatalf("≤ 2 frames/s: %d", len(h.frames()))
	}
	h.clock.Advance(300 * time.Millisecond)
	h.mgr.Tick()
	if fs := h.frames(); len(fs) != 3 || fs[2].Seq != 3 {
		t.Fatalf("seq crescente: %+v", fs)
	}
	h.clock.Advance(5 * time.Second)
	h.mgr.Tick() // igual, mas 5 s
	if len(h.frames()) != 4 {
		t.Fatalf("keepalive a cada 5 s: %d", len(h.frames()))
	}
}

func TestA22_ReleaseDuringCaptureUsesSlowFrameInterval(t *testing.T) {
	h, _ := frameSetupDesktop(t)
	h.mgr.Watch("run1", true)
	h.mgr.Tick()
	h.mgr.Control("run1", "sess-run1", "take", "ana")
	h.driver.mu.Lock()
	h.driver.shot = color.RGBA{R: 220, A: 255}
	h.driver.captureHook = func() { h.mgr.Control("run1", "sess-run1", "release", "ana") }
	h.driver.mu.Unlock()
	before := len(h.frames())
	h.clock.Advance(100 * time.Millisecond)
	h.mgr.Tick()
	if got := len(h.frames()); got != before {
		t.Fatalf("captura iniciada no intervalo rápido não pode escapar após release: %d -> %d frames", before, got)
	}
}

func TestA22_FrameSize(t *testing.T) {
	h, _ := frameSetupDesktop(t)
	h.driver.noisy = true
	h.mgr.Watch("run1", true)
	h.mgr.Tick()
	for _, f := range h.frames() {
		if len(f.Data) > 273068 || f.Width != 2000 || f.Height != 1000 {
			t.Fatalf("limite: %d %d", len(f.Data), f.Width)
		}
	}
}

func TestA22_FramesSensitiveFocus(t *testing.T) {
	h, _ := frameSetupDesktop(t)
	h.mgr.Watch("run1", true)
	h.mgr.Tick() // frame normal
	before := h.driver.capturesN()
	h.driver.setFocus(FocusInfo{Known: true, Secure: true})
	h.clock.Advance(time.Second)
	h.mgr.Tick()
	h.clock.Advance(time.Second)
	h.mgr.Tick()
	if h.driver.capturesN() != before {
		t.Fatal("suspende a captura com foco sensível")
	}
	fs := h.frames()
	if len(fs) != 2 || fs[1].Placeholder != "sensitive_focus" || fs[1].Data != "" || fs[1].SessionKind != "desktop" {
		t.Fatalf("um único marcador: %+v", fs)
	}
	h.driver.setFocus(FocusInfo{Known: true, Role: "AXTextField"})
	h.clock.Advance(time.Second)
	h.mgr.Tick()
	if fs := h.frames(); len(fs) != 3 || fs[2].Data == "" || fs[2].Placeholder != "" {
		t.Fatalf("volta ao normal: %+v", fs)
	}
}

func TestA23_HumanControl(t *testing.T) {
	h, c := frameSetupDesktop(t)
	h.mgr.Input("run1", ScreenInput{Kind: "key", Key: "a"})
	if h.driver.acted() != 1 { // só o scroll do agente
		t.Fatal("screen.input sem controle é descartado")
	}
	h.mgr.Control("run1", "sess-run1", "take", "m1")
	if a := h.acks(); len(a) != 1 || !a[0].Ok || a[0].Action != "take" || a[0].Type != "screen.control.ack" {
		t.Fatalf("ack: %+v", a)
	}
	if r := h.call(c, "desktop_click", map[string]any{"x": 1.0, "y": 1.0}); r.Code != "human_control" {
		t.Fatalf("agente pausado: %s", fmtCode(r))
	}
	h.mgr.Input("run1", ScreenInput{Kind: "mouse", X: 784, Y: 392, Button: "left"})
	h.mgr.Input("run1", ScreenInput{Kind: "text", Text: "olá"})
	h.mgr.Input("run1", ScreenInput{Kind: "key", Key: "cmd+a"})
	h.mgr.Input("run1", ScreenInput{Kind: "scroll", X: 784, Y: 392, DY: 40})
	d := h.driver
	if len(d.clicks) != 1 || d.clicks[0].X != 784 || d.clicks[0].Y != 392 || len(d.typed) != 1 || len(d.keys) != 1 || len(d.scrolls) != 2 || d.scrolls[1].X != 784 || d.scrolls[1].Y != 392 {
		t.Fatalf("entrada humana: %+v %v %v %v", d.clicks, d.typed, d.keys, d.scrolls)
	}
	h.mgr.Control("run1", "sess-run1", "release", "m1")
	if r := h.call(c, "desktop_scroll", map[string]any{"x": 1.0, "y": 1.0, "dy": 1.0}); r.IsError {
		t.Fatalf("devolvido: %s", fmtCode(r))
	}
	n := d.acted()
	h.mgr.Input("run1", ScreenInput{Kind: "text", Text: "x"})
	if d.acted() != n {
		t.Fatal("depois de devolver, screen.input é descartado")
	}
	// sem sessão
	h2 := newDesktopHarness(t)
	h2.mgr.Control("run9", "s", "take", "m1")
	if a := h2.acks(); len(a) != 1 || a[0].Ok || a[0].Code != "no_session" {
		t.Fatalf("sem sessão: %+v", a)
	}
}

func TestA23_RoutingAndSecrecy(t *testing.T) {
	h, _ := frameSetupDesktop(t)
	br := newBrowserHarness(t)
	openPage(t, br, baseCall("run1"), "https://exemplo.com/")
	br.mgr.Control("run1", "sess-browser", "take", "m1")
	route := func(typ, body string) { routeScreenFrame(br.mgr, h.mgr, typ, []byte(body)) }
	route("screen.control", `{"runId":"run1","sessionId":"sess-run1","action":"take","memberId":"m1"}`)
	h.mgr.Flush()
	if len(h.acks()) != 1 || len(br.of("ack")) != 1 {
		t.Fatalf("a sessão de desktop responde sozinha: %d %d", len(h.acks()), len(br.of("ack")))
	}
	route("screen.input", `{"runId":"run1","sessionKind":"desktop","kind":"text","text":"senha-super-secreta"}`)
	h.mgr.Flush()
	if len(h.driver.typed) != 1 || h.driver.typed[0] != "senha-super-secreta" {
		t.Fatalf("entrada humana aplicada: %v", h.driver.typed)
	}
	route("screen.input", `{"runId":"run1","sessionKind":"browser","kind":"text","text":"entrada-do-browser"}`)
	br.mgr.Flush()
	if len(br.driver.last().inputs) != 1 || br.driver.last().inputs[0].Text != "entrada-do-browser" || len(h.driver.typed) != 1 {
		t.Fatalf("entrada de browser não deve ser enviada ao desktop controlado: browser=%+v desktop=%v", br.driver.last().inputs, h.driver.typed)
	}
	// nada do conteúdo vai em frames emitidos
	h.mu.Lock()
	all, _ := json.Marshal(h.emitted)
	h.mu.Unlock()
	if strings.Contains(string(all), "senha-super-secreta") {
		t.Fatal("o texto humano não sai em nenhum frame")
	}
	// sessionId desconhecido cai no navegador (que responde no_session)
	route("screen.control", `{"runId":"outro","sessionId":"x","action":"take","memberId":"m1"}`)
	if len(br.of("ack")) != 2 || len(h.acks()) != 1 {
		t.Fatalf("o resto segue ao navegador: %d %d", len(br.of("ack")), len(h.acks()))
	}
}

func TestA23_CapabilitiesRefreshReportsCurrentPermissions(t *testing.T) {
	h, _ := frameSetupDesktop(t)
	h.driver.setPerms(DesktopPermissions{Accessibility: "denied", ScreenRecording: "granted"})
	routeScreenFrame(nil, h.mgr, "capabilities.refresh", []byte(`{"type":"capabilities.refresh"}`))
	h.mgr.Flush()
	if ended := h.ended(); len(ended) != 1 || ended[0].Reason != "permissions_revoked" {
		t.Fatalf("permissão revogada precisa encerrar a sessão: %+v", ended)
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, emitted := range h.emitted {
		if frame, ok := emitted.(capabilitiesUpdatedOut); ok && frame.Type == "capabilities.updated" {
			if frame.Capabilities.Desktop.Accessibility == "denied" && frame.Capabilities.Desktop.ScreenRecording == "granted" {
				return
			}
		}
	}
	t.Fatalf("runner should reply with fresh capabilities: %+v", h.emitted)
}

func TestA24_Lifecycle(t *testing.T) {
	h := newDesktopHarness(t)
	c := h.deskCall("run1")
	h.call(c, "desktop_screenshot", nil)
	// turno novo com o desktop desligado encerra a sessão viva
	c.Cfg.Enabled = false
	if r := h.call(c, "desktop_screenshot", nil); r.Code != "desktop_disabled" {
		t.Fatalf("desligado: %s", fmtCode(r))
	}
	if e := h.ended(); len(e) != 1 || e[0].Reason != "disabled" {
		t.Fatalf("ended: %+v", e)
	}
	h2 := newDesktopHarness(t)
	h2.call(h2.deskCall("run1"), "desktop_screenshot", nil)
	before := h2.driver.releasedN()
	h2.mgr.Shutdown()
	if h2.driver.releasedN() <= before {
		t.Fatal("Shutdown solta teclas e botões")
	}
	if r := h2.call(h2.deskCall("run1"), "desktop_screenshot", nil); !r.IsError {
		t.Fatal("depois do Shutdown nada funciona")
	}
}
