package main

import (
	"bytes"
	"encoding/base64"
	"image/color"
	"image/jpeg"
	"testing"
	"time"
)

func frameSetup(t *testing.T) (*browserHarness, browserCall) {
	h := newBrowserHarness(t)
	c := baseCall("run1")
	openPage(t, h, c, "https://exemplo.com/")
	return h, c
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
