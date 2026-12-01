package main

import (
	"bytes"
	"image"
	"image/jpeg"
	"testing"
)

// B15: Location que não dá para ler é bloqueado; B9: reduzir reaproveita a imagem decodificada.
func TestDecideRedirectBadLocation(t *testing.T) {
	for _, loc := range []string{"http://[::1", "%zz", "http://exemplo.com:abc/"} {
		v := decideRedirect(redirectInput{Method: "GET", Status: 302, From: "https://exemplo.com/a", Location: loc, TopLevel: true,
			Guard: func(string) NavVerdict { return NavVerdict{Kind: "allow"} }})
		if v.Action != "abort" || v.Blocked == nil {
			t.Fatalf("%q devia ser bloqueado: %+v", loc, v)
		}
	}
}

func TestJPEGScalerDecodesOnce(t *testing.T) {
	img := image.NewRGBA(image.Rect(0, 0, 1600, 900))
	var buf bytes.Buffer
	_ = jpeg.Encode(&buf, img, nil)
	sc, err := newJPEGScaler(buf.Bytes(), 1024)
	if err != nil {
		t.Fatal(err)
	}
	for _, q := range []int{60, 30} {
		out, w, h, err := sc.Encode(q)
		if err != nil || w != 1024 || h != 576 || len(out) == 0 {
			t.Fatalf("q%d: %d %d %v", q, w, h, err)
		}
	}
	small, w, _, _ := mustScaler(t, buf.Bytes(), 4000).Encode(70)
	if w != 1600 || len(small) == 0 {
		t.Fatalf("não amplia: %d", w)
	}
}

func mustScaler(t *testing.T, raw []byte, w int) *jpegScaler {
	t.Helper()
	sc, err := newJPEGScaler(raw, w)
	if err != nil {
		t.Fatal(err)
	}
	return sc
}
