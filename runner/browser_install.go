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
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/playwright-community/playwright-go"
)

// Instalação do driver do Playwright sem depender das CDNs do playwright-go (que hoje devolvem 404):
// o pacote `playwright-core` vem do registro npm, fixado numa versão exata e com integridade sha512 conferida;
// o Node é o do sistema (≥ 18) ou o tarball oficial fixado com SHA-256. Qualquer divergência falha fechado.

const (
	pinnedPlaywrightVersion   = "1.57.0"
	pinnedPlaywrightIntegrity = "sha512-agTcKlMw/mjBWOnD6kFZttAAGHgi/Nw0CZ2o6JqWSbMlI219lAFLZZCyqByTsvVAJq5XA5H8cA6PrvBRpBWEuQ=="
	pinnedNodeVersion         = "v22.12.0"
	minNodeMajor              = 18
	maxDownload               = 300 << 20
)

var pinnedNodeSums = map[string]string{
	"node-v22.12.0-darwin-arm64.tar.gz": "293dcc6c2408da21562d135b0412525e381bb6fe150d688edb58fe850d0f3e13",
	"node-v22.12.0-darwin-x64.tar.gz":   "52bc25dd026db7247c3c00439afdb83e95087248267f02d6c1a7250d1f896173",
	"node-v22.12.0-linux-arm64.tar.gz":  "9e7905fdee722f9650a03ae644b51c4c6effd3b98ac93c588700072ab35c9ddb",
	"node-v22.12.0-linux-x64.tar.gz":    "e05a4d65232ae2b27b3d77da2e368522fb46b923335b8e0d5f77624c32484044",
}

type driverInstallConfig struct {
	Dir               string
	PlaywrightVersion string
	NPMRegistry       string
	Integrity         string
	NodeMirror        string
	NodeVersion       string
	NodeSums          map[string]string
	GOOS, GOARCH      string
	HTTP              *http.Client
	LookNode          func() (string, bool)
	NodeVersionOf     func(path string) (string, error)
}

func defaultDriverInstallConfig(dir string) driverInstallConfig {
	return driverInstallConfig{
		Dir: dir, PlaywrightVersion: pinnedPlaywrightVersion, NPMRegistry: "https://registry.npmjs.org",
		Integrity: pinnedPlaywrightIntegrity, NodeMirror: "https://nodejs.org/dist", NodeVersion: pinnedNodeVersion,
		NodeSums: pinnedNodeSums, GOOS: goos(), GOARCH: goarch(),
		HTTP: &http.Client{Timeout: 10 * time.Minute},
		LookNode: func() (string, bool) {
			p, err := exec.LookPath("node")
			return p, err == nil
		},
		NodeVersionOf: func(p string) (string, error) {
			out, err := exec.Command(p, "--version").Output()
			return strings.TrimSpace(string(out)), err
		},
	}
}

func driverDir() string {
	return filepath.Join(runnerHome(), "playwright-driver", pinnedPlaywrightVersion)
}

func driverReady(dir string) bool {
	_, e1 := os.Stat(filepath.Join(dir, "package", "cli.js"))
	_, e2 := os.Stat(filepath.Join(dir, "node"))
	return e1 == nil && e2 == nil
}

func fetch(ctx context.Context, client *http.Client, url string) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return nil, fmt.Errorf("download %s: status %d", url, resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, maxDownload+1))
	if err != nil {
		return nil, err
	}
	if len(data) > maxDownload {
		return nil, fmt.Errorf("download %s: excede o limite", url)
	}
	return data, nil
}

func verifySRI(data []byte, integrity string) error {
	want, ok := strings.CutPrefix(integrity, "sha512-")
	if !ok {
		return fmt.Errorf("integridade fixada inválida")
	}
	sum := sha512.Sum512(data)
	if base64.StdEncoding.EncodeToString(sum[:]) != want {
		return fmt.Errorf("integridade sha512 do playwright-core diverge do valor fixado")
	}
	return nil
}

// untar extrai só arquivos regulares e diretórios cujo nome (sem o prefixo) fique dentro de dest.
func untar(data []byte, dest string, keep func(name string) (string, bool)) error {
	gz, err := gzip.NewReader(bytes.NewReader(data))
	if err != nil {
		return err
	}
	tr := tar.NewReader(gz)
	for {
		hdr, err := tr.Next()
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
		if strings.Contains(hdr.Name, "\\") {
			return fmt.Errorf("entrada inválida no pacote: %q", hdr.Name)
		}
		rel, ok := keep(path.Clean(hdr.Name))
		if !ok || hdr.Typeflag != tar.TypeReg && hdr.Typeflag != tar.TypeDir {
			continue
		}
		if rel == "" || strings.HasPrefix(rel, "..") || path.IsAbs(rel) || strings.Contains(rel, "/../") || !filepath.IsLocal(filepath.FromSlash(rel)) {
			return fmt.Errorf("entrada inválida no pacote: %s", hdr.Name)
		}
		target := filepath.Join(dest, filepath.FromSlash(rel))
		if hdr.Typeflag == tar.TypeDir {
			if err := os.MkdirAll(target, 0o755); err != nil {
				return err
			}
			continue
		}
		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			return err
		}
		f, err := os.OpenFile(target, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, os.FileMode(hdr.Mode&0o777)|0o600)
		if err != nil {
			return err
		}
		if _, err := io.Copy(f, io.LimitReader(tr, maxDownload*4)); err != nil {
			f.Close()
			return err
		}
		f.Close()
	}
}

func nodeMajor(version string) int {
	v := strings.TrimPrefix(strings.TrimSpace(version), "v")
	major, _, _ := strings.Cut(v, ".")
	n, err := strconv.Atoi(major)
	if err != nil {
		return 0
	}
	return n
}

func installDriver(ctx context.Context, cfg driverInstallConfig) (err error) {
	if err := os.MkdirAll(filepath.Dir(cfg.Dir), 0o700); err != nil {
		return err
	}
	tmp, err := os.MkdirTemp(filepath.Dir(cfg.Dir), ".driver-")
	if err != nil {
		return err
	}
	defer func() {
		if err != nil {
			_ = os.RemoveAll(tmp)
		}
	}()
	tgz, err := fetch(ctx, cfg.HTTP, fmt.Sprintf("%s/playwright-core/-/playwright-core-%s.tgz", cfg.NPMRegistry, cfg.PlaywrightVersion))
	if err != nil {
		return err
	}
	if err = verifySRI(tgz, cfg.Integrity); err != nil {
		return err
	}
	if err = untar(tgz, tmp, func(name string) (string, bool) {
		return name, strings.HasPrefix(name, "package/")
	}); err != nil {
		return err
	}
	nodePath := filepath.Join(tmp, "node")
	if sys, ok := cfg.LookNode(); ok {
		if ver, verr := cfg.NodeVersionOf(sys); verr == nil && nodeMajor(ver) >= minNodeMajor {
			if err = os.Symlink(sys, nodePath); err != nil {
				return err
			}
		}
	}
	if _, statErr := os.Lstat(nodePath); statErr != nil {
		file := fmt.Sprintf("node-%s-%s-%s.tar.gz", cfg.NodeVersion, cfg.GOOS, nodeArch(cfg.GOARCH))
		want, ok := cfg.NodeSums[file]
		if !ok {
			return fmt.Errorf("plataforma sem Node fixado: %s", file)
		}
		var data []byte
		if data, err = fetch(ctx, cfg.HTTP, fmt.Sprintf("%s/%s/%s", cfg.NodeMirror, cfg.NodeVersion, file)); err != nil {
			return err
		}
		sum := sha256.Sum256(data)
		if hex.EncodeToString(sum[:]) != strings.ToLower(want) {
			return fmt.Errorf("SHA-256 do Node diverge do valor fixado")
		}
		if err = untar(data, tmp, func(name string) (string, bool) {
			parts := strings.Split(name, "/")
			if len(parts) == 3 && parts[1] == "bin" && parts[2] == "node" {
				return "node", true
			}
			return "", false
		}); err != nil {
			return err
		}
		if err = os.Chmod(nodePath, 0o755); err != nil {
			return err
		}
	}
	if err = os.RemoveAll(cfg.Dir); err != nil {
		return err
	}
	return os.Rename(tmp, cfg.Dir)
}

func nodeArch(goarch string) string {
	if goarch == "amd64" {
		return "x64"
	}
	return goarch
}

// installBrowser monta o driver fixado e baixa o Chromium (`runner browser-install`).
func installBrowser() error {
	dir := driverDir()
	if !driverReady(dir) {
		if err := installDriver(context.Background(), defaultDriverInstallConfig(dir)); err != nil {
			return fmt.Errorf("instalar o driver do Playwright: %w", err)
		}
	}
	return playwright.Install(&playwright.RunOptions{DriverDirectory: dir, Browsers: []string{"chromium"}})
}
