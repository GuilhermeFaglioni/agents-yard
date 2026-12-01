package main

import (
	"bytes"
	"context"
	"image/jpeg"
	"os"
	"testing"
)

// A27: testes reais do macOS, SOMENTE LEITURA. Nunca clicam nem digitam: capturar, ler permissões,
// app em primeiro plano e dono da janela sob um ponto. Rodam com DESKTOP_E2E=1.
func TestA27_RealReadOnly(t *testing.T) {
	if os.Getenv("DESKTOP_E2E") != "1" {
		t.Skip("DESKTOP_E2E=1 para rodar")
	}
	d := newDesktopDriver()
	if d.Platform() != goos() {
		t.Fatalf("plataforma: %s", d.Platform())
	}
	if !d.Supported() {
		t.Skip("plataforma sem suporte a desktop")
	}
	p := d.Permissions()
	t.Logf("hostApp=%q permissões=%+v", d.HostApp(), p)
	for _, v := range []string{p.Accessibility, p.ScreenRecording} {
		if v != "granted" && v != "denied" && v != "unknown" {
			t.Fatalf("estado inválido: %q", v)
		}
	}
	w, h, err := d.ScreenSize()
	if err != nil || w < 100 || h < 100 {
		t.Fatalf("tamanho da tela: %v %v %v", w, h, err)
	}
	if app, err := d.Frontmost(); err != nil {
		t.Logf("app em primeiro plano indisponível: %v", err)
	} else if app.BundleID == "" {
		t.Fatalf("app sem bundle: %+v", app)
	}
	if _, _, err := d.WindowOwnerAt(w/2, h/2); err != nil {
		t.Logf("dono da janela indisponível: %v", err)
	}
	_ = d.Focus() // só leitura
	if p.ScreenRecording != "granted" {
		t.Skip("Gravação de Tela não concedida a este processo: captura não testada")
	}
	raw, err := d.Capture(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	img, err := jpeg.Decode(bytes.NewReader(raw))
	if err != nil || img.Bounds().Dx() < 100 {
		t.Fatalf("captura JPEG inválida: %v", err)
	}
}
