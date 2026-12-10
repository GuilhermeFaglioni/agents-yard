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

// Fake em memória do DesktopDriver e harness da fatia 02. Nenhum teste unitário toca o SO.

type fakeDesktop struct {
	mu           sync.Mutex
	platform     string
	supported    bool
	perms        DesktopPermissions
	screenW      float64
	screenH      float64
	captureScale int
	front        AppInfo
	frontErr     error
	owner        func(x, y float64) (AppInfo, bool, error)
	focus        FocusInfo
	shot         color.RGBA
	noisy        bool
	captures     int
	events       []string
	clicks       []fakeClick
	typed        []string
	keys         []KeyCombo
	scrolls      []fakeScroll
	released     int
	focusN       int
	typeHook     func(ctx context.Context) error // bloqueia a digitação (teste de Parar)
	clickErr     error
	focusFn      func() FocusInfo
	captureDelay time.Duration
	captureHook  func()
}

type fakeClick struct {
	X, Y   float64
	Button string
}
type fakeScroll struct{ X, Y, DX, DY float64 }

func newFakeDesktop() *fakeDesktop {
	return &fakeDesktop{
		platform: "darwin", supported: true,
		perms:   DesktopPermissions{Accessibility: "granted", ScreenRecording: "granted"},
		screenW: 2000, screenH: 1000, captureScale: 1,
		front: AppInfo{BundleID: "com.apple.TextEdit", Name: "TextEdit"},
		focus: FocusInfo{Known: true, Role: "AXTextArea"},
		shot:  color.RGBA{10, 20, 30, 255},
	}
}

func (d *fakeDesktop) Platform() string { return d.platform }
func (d *fakeDesktop) Supported() bool  { return d.supported }
func (d *fakeDesktop) HostApp() string  { return "Terminal" }
func (d *fakeDesktop) Permissions() DesktopPermissions {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.perms
}
func (d *fakeDesktop) setPerms(p DesktopPermissions)         { d.mu.Lock(); d.perms = p; d.mu.Unlock() }
func (d *fakeDesktop) ScreenSize() (float64, float64, error) { return d.screenW, d.screenH, nil }
func (d *fakeDesktop) Capture(ctx context.Context) ([]byte, error) {
	d.mu.Lock()
	d.captures++
	noisy, shot, delay := d.noisy, d.shot, d.captureDelay
	hook := d.captureHook
	w, h := int(d.screenW)*d.captureScale, int(d.screenH)*d.captureScale
	d.mu.Unlock()
	if hook != nil {
		hook()
	}
	if delay > 0 {
		time.Sleep(delay)
	}
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	rng := rand.New(rand.NewSource(1))
	for i := 0; i < len(img.Pix); i += 4 {
		if noisy {
			img.Pix[i], img.Pix[i+1], img.Pix[i+2], img.Pix[i+3] = uint8(rng.Intn(256)), uint8(rng.Intn(256)), uint8(rng.Intn(256)), 255
		} else {
			img.Pix[i], img.Pix[i+1], img.Pix[i+2], img.Pix[i+3] = shot.R, shot.G, shot.B, 255
		}
	}
	var buf bytes.Buffer
	_ = jpeg.Encode(&buf, img, &jpeg.Options{Quality: 80})
	return buf.Bytes(), nil
}
func (d *fakeDesktop) Frontmost() (AppInfo, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.front, d.frontErr
}
func (d *fakeDesktop) WindowOwnerAt(x, y float64) (AppInfo, bool, error) {
	d.mu.Lock()
	owner, front := d.owner, d.front
	d.mu.Unlock()
	if owner != nil {
		return owner(x, y)
	}
	return front, true, nil
}
func (d *fakeDesktop) Focus() FocusInfo {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.focusN++
	if d.focusFn != nil {
		return d.focusFn()
	}
	return d.focus
}
func (d *fakeDesktop) setFocus(f FocusInfo) { d.mu.Lock(); d.focus = f; d.mu.Unlock() }
func (d *fakeDesktop) Click(ctx context.Context, x, y float64, button string) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.clickErr != nil {
		return d.clickErr
	}
	d.clicks = append(d.clicks, fakeClick{x, y, button})
	d.events = append(d.events, "click")
	return nil
}
func (d *fakeDesktop) Type(ctx context.Context, text string) error {
	d.mu.Lock()
	hook := d.typeHook
	d.typed = append(d.typed, text)
	d.events = append(d.events, "type")
	d.mu.Unlock()
	if hook != nil {
		return hook(ctx)
	}
	return nil
}
func (d *fakeDesktop) Key(ctx context.Context, c KeyCombo) error {
	d.mu.Lock()
	d.keys = append(d.keys, c)
	d.events = append(d.events, "key")
	d.mu.Unlock()
	return nil
}
func (d *fakeDesktop) Scroll(ctx context.Context, x, y, dx, dy float64) error {
	d.mu.Lock()
	d.scrolls = append(d.scrolls, fakeScroll{x, y, dx, dy})
	d.events = append(d.events, "scroll")
	d.mu.Unlock()
	return nil
}
func (d *fakeDesktop) ReleaseAll() error {
	d.mu.Lock()
	d.released++
	d.mu.Unlock()
	return nil
}
func (d *fakeDesktop) acted() int {
	d.mu.Lock()
	defer d.mu.Unlock()
	return len(d.events)
}
func (d *fakeDesktop) releasedN() int { d.mu.Lock(); defer d.mu.Unlock(); return d.released }
func (d *fakeDesktop) capturesN() int { d.mu.Lock(); defer d.mu.Unlock(); return d.captures }

type desktopHarness struct {
	t         *testing.T
	clock     *fakeClock
	driver    *fakeDesktop
	mgr       *desktopManager
	home      string
	mu        sync.Mutex
	emitted   []any
	approvals map[string]string
	askedTool []string
	asked     []map[string]any
	sleeps    []time.Duration
}

func newDesktopHarness(t *testing.T) *desktopHarness {
	h := &desktopHarness{t: t, clock: newFakeClock(), driver: newFakeDesktop(), approvals: map[string]string{}, home: t.TempDir()}
	h.mgr = newDesktopManager(desktopManagerOptions{
		Driver: h.driver,
		Now:    h.clock.Now,
		Home:   h.home,
		Sleep: func(ctx context.Context, d time.Duration) {
			h.mu.Lock()
			h.sleeps = append(h.sleeps, d)
			h.mu.Unlock()
			h.clock.Advance(d)
		},
		Emit: func(frame any) {
			h.mu.Lock()
			h.emitted = append(h.emitted, frame)
			h.mu.Unlock()
		},
	})
	t.Cleanup(h.mgr.Shutdown)
	return h
}

func (h *desktopHarness) approve(ctx context.Context, tool string, input map[string]any) (string, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.askedTool = append(h.askedTool, tool)
	h.asked = append(h.asked, input)
	if s, ok := h.approvals[tool]; ok {
		return s, nil
	}
	return "approval_pending", nil
}

func (h *desktopHarness) call(c desktopCall, name string, args map[string]any) toolResult {
	return h.mgr.Call(context.Background(), c, name, args, h.approve)
}

func (h *desktopHarness) askedN() int { h.mu.Lock(); defer h.mu.Unlock(); return len(h.asked) }

func (h *desktopHarness) frames() []screenFrameOut {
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

func (h *desktopHarness) ended() []screenEndedOut {
	h.mu.Lock()
	defer h.mu.Unlock()
	var out []screenEndedOut
	for _, e := range h.emitted {
		if f, ok := e.(screenEndedOut); ok {
			out = append(out, f)
		}
	}
	return out
}

func (h *desktopHarness) acks() []screenControlAck {
	h.mu.Lock()
	defer h.mu.Unlock()
	var out []screenControlAck
	for _, e := range h.emitted {
		if f, ok := e.(screenControlAck); ok {
			out = append(out, f)
		}
	}
	return out
}

func (h *desktopHarness) permFrames() []screenPermissionsOut {
	h.mu.Lock()
	defer h.mu.Unlock()
	var out []screenPermissionsOut
	for _, e := range h.emitted {
		if f, ok := e.(screenPermissionsOut); ok {
			out = append(out, f)
		}
	}
	return out
}

// deskCall devolve uma chamada com sessão de 15 min recém-concedida e TextEdit permitido.
func (h *desktopHarness) deskCall(run string) desktopCall {
	return desktopCall{
		OrgID: "org1", AgentID: "agent1", RunID: run,
		Cfg: desktopTurnWire{
			Enabled: true,
			Apps:    []desktopApp{{BundleID: "com.apple.TextEdit", Name: "TextEdit"}},
			Session: &desktopSessionWire{SessionID: "sess-" + run, Validity: "15m", GrantedAt: h.clock.Now().UTC().Format(time.RFC3339)},
		},
	}
}

func imageBlock(t *testing.T, r toolResult) contentBlock {
	t.Helper()
	for _, c := range r.Content {
		if c.Type == "image" {
			return c
		}
	}
	t.Fatalf("sem bloco de imagem: %+v", r)
	return contentBlock{}
}

func jsonOf(v any) string { b, _ := json.Marshal(v); return b2s(b) }
func b2s(b []byte) string { return string(b) }

func mustContain(t *testing.T, s, sub string) {
	t.Helper()
	if !strings.Contains(s, sub) {
		t.Fatalf("esperava %q em %q", sub, s)
	}
}

func fmtCode(r toolResult) string { return fmt.Sprintf("%s (%s)", r.Code, text(r)) }
