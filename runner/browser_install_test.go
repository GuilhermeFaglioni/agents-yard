package main

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"crypto/sha512"
	"encoding/base64"
	"encoding/hex"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func makeTgz(t *testing.T, files map[string]string) []byte {
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	tw := tar.NewWriter(gz)
	for name, body := range files {
		if err := tw.WriteHeader(&tar.Header{Name: name, Mode: 0o755, Size: int64(len(body)), Typeflag: tar.TypeReg}); err != nil {
			t.Fatal(err)
		}
		tw.Write([]byte(body))
	}
	tw.Close()
	gz.Close()
	return buf.Bytes()
}

func sri(data []byte) string {
	sum := sha512.Sum512(data)
	return "sha512-" + base64.StdEncoding.EncodeToString(sum[:])
}

type installRig struct {
	cfg  driverInstallConfig
	hits []string
}

func newInstallRig(t *testing.T, npmTgz, nodeTgz []byte, nodeSum string, systemNode string, systemVersion string) *installRig {
	r := &installRig{}
	mux := http.NewServeMux()
	mux.HandleFunc("/npm/playwright-core/-/playwright-core-1.2.3.tgz", func(w http.ResponseWriter, req *http.Request) {
		r.hits = append(r.hits, req.URL.Path)
		w.Write(npmTgz)
	})
	mux.HandleFunc("/node/v22.0.0/node-v22.0.0-linux-x64.tar.gz", func(w http.ResponseWriter, req *http.Request) {
		r.hits = append(r.hits, req.URL.Path)
		w.Write(nodeTgz)
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	r.cfg = driverInstallConfig{
		Dir: filepath.Join(t.TempDir(), "driver"), PlaywrightVersion: "1.2.3", NPMRegistry: srv.URL + "/npm", Integrity: sri(npmTgz),
		NodeMirror: srv.URL + "/node", NodeVersion: "v22.0.0", NodeSums: map[string]string{"node-v22.0.0-linux-x64.tar.gz": nodeSum},
		GOOS: "linux", GOARCH: "amd64", HTTP: srv.Client(),
		LookNode:      func() (string, bool) { return systemNode, systemNode != "" },
		NodeVersionOf: func(string) (string, error) { return systemVersion, nil },
	}
	return r
}

func TestR8_InstallDriverHappyPathWithSystemNode(t *testing.T) {
	npm := makeTgz(t, map[string]string{"package/cli.js": "//cli", "package/package.json": "{}"})
	node := filepath.Join(t.TempDir(), "node")
	os.WriteFile(node, []byte("#!/bin/sh"), 0o755)
	r := newInstallRig(t, npm, nil, "", node, "v20.1.0")
	if err := installDriver(context.Background(), r.cfg); err != nil {
		t.Fatal(err)
	}
	if !fileExists(filepath.Join(r.cfg.Dir, "package", "cli.js")) || !fileExists(filepath.Join(r.cfg.Dir, "node")) {
		t.Fatal("driver montado em Dir/package e Dir/node")
	}
	for _, h := range r.hits {
		if h == "/node/v22.0.0/node-v22.0.0-linux-x64.tar.gz" {
			t.Fatal("com node do sistema ≥ 18 não baixa outro")
		}
	}
}

func TestR8_InstallDriverIntegrityMismatchFailsClosed(t *testing.T) {
	npm := makeTgz(t, map[string]string{"package/cli.js": "//cli"})
	node := filepath.Join(t.TempDir(), "node")
	os.WriteFile(node, []byte("x"), 0o755)
	r := newInstallRig(t, npm, nil, "", node, "v20.1.0")
	r.cfg.Integrity = sri([]byte("outro conteúdo"))
	if err := installDriver(context.Background(), r.cfg); err == nil {
		t.Fatal("integridade divergente deve falhar")
	}
	if fileExists(filepath.Join(r.cfg.Dir, "package")) {
		t.Fatal("nada pode ficar instalado após falha de checksum")
	}
}

func TestR8_InstallDriverDownloadsNodeWhenMissingOrOld(t *testing.T) {
	npm := makeTgz(t, map[string]string{"package/cli.js": "//cli"})
	nodeTgz := makeTgz(t, map[string]string{"node-v22.0.0-linux-x64/bin/node": "binario"})
	sum := sha256.Sum256(nodeTgz)
	for name, sys := range map[string]struct{ path, ver string }{"ausente": {"", ""}, "velho": {"/bin/sh", "v16.20.0"}} {
		t.Run(name, func(t *testing.T) {
			r := newInstallRig(t, npm, nodeTgz, hex.EncodeToString(sum[:]), sys.path, sys.ver)
			if err := installDriver(context.Background(), r.cfg); err != nil {
				t.Fatal(err)
			}
			b, _ := os.ReadFile(filepath.Join(r.cfg.Dir, "node"))
			if string(b) != "binario" {
				t.Fatalf("node baixado: %q", b)
			}
		})
	}
}

func TestR8_InstallDriverNodeChecksumMismatchFailsClosed(t *testing.T) {
	npm := makeTgz(t, map[string]string{"package/cli.js": "//cli"})
	nodeTgz := makeTgz(t, map[string]string{"node-v22.0.0-linux-x64/bin/node": "binario"})
	r := newInstallRig(t, npm, nodeTgz, hex.EncodeToString(make([]byte, 32)), "", "")
	if err := installDriver(context.Background(), r.cfg); err == nil {
		t.Fatal("SHA-256 divergente deve falhar")
	}
	if fileExists(filepath.Join(r.cfg.Dir, "node")) {
		t.Fatal("node não pode ficar instalado")
	}
}

func TestR8_PinnedConfigIsComplete(t *testing.T) {
	cfg := defaultDriverInstallConfig("/tmp/x")
	if cfg.PlaywrightVersion != "1.57.0" || cfg.Integrity == "" || len(cfg.NodeSums) < 4 || cfg.NodeVersion == "" {
		t.Fatalf("pins: %+v", cfg)
	}
}

func writeFile(t *testing.T, p string) {
	t.Helper()
	if err := os.WriteFile(p, []byte("x"), 0o755); err != nil {
		t.Fatal(err)
	}
}
