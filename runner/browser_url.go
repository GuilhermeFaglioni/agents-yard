package main

import (
	"bytes"
	"fmt"
	xdraw "golang.org/x/image/draw"
	"golang.org/x/net/idna"
	"image"
	"image/jpeg"
	"net/url"
	"strings"
)

// wrapExternal marca conteúdo derivado de página como não confiável (R10).
func wrapExternal(origin, content string) string {
	neutralize := func(s string) string {
		s = strings.ReplaceAll(s, "<<<", "‹‹‹")
		return strings.ReplaceAll(s, ">>>", "›››")
	}
	origin = neutralize(stripQuery(origin))
	origin = strings.ReplaceAll(origin, `"`, "'")
	return fmt.Sprintf("<<<CONTEUDO_EXTERNO_NAO_CONFIAVEL origem=\"%s\">>>\n%s\n<<<FIM_CONTEUDO_EXTERNO>>>", origin, neutralize(content))
}

// stripQuery remove query e fragmento; texto que não é URL volta sem alteração de estrutura.
func stripQuery(raw string) string {
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" {
		if i := strings.IndexAny(raw, "?#"); i >= 0 {
			return raw[:i]
		}
		return raw
	}
	u.RawQuery, u.Fragment, u.User = "", "", nil
	return u.String()
}

// asciiHost leva o host a minúsculas e punycode (IDN), para comparar sempre na mesma forma.
func asciiHost(host string) string {
	host = strings.ToLower(host)
	if ascii, err := idna.Lookup.ToASCII(host); err == nil {
		return ascii
	}
	return host
}

func hostOf(raw string) string {
	u, err := url.Parse(raw)
	if err != nil {
		return ""
	}
	return asciiHost(u.Hostname())
}

// domainMatches: a lista do agente casa o domínio e seus subdomínios.
func domainMatches(host, domain string) bool {
	host, domain = asciiHost(host), asciiHost(strings.TrimPrefix(domain, "."))
	return host == domain || strings.HasSuffix(host, "."+domain)
}

// decideNav aplica R6a para uma navegação de topo.
func decideNav(rawURL string, cfg browserTurnWire, approved map[string]bool) NavVerdict {
	if len(rawURL) > browserMaxURL {
		return NavVerdict{Kind: "invalid", Code: "browser_url_invalid"}
	}
	u, err := url.Parse(rawURL)
	if err != nil {
		return NavVerdict{Kind: "invalid", Code: "browser_url_invalid"}
	}
	switch strings.ToLower(u.Scheme) {
	case "http", "https":
	case "":
		return NavVerdict{Kind: "invalid", Code: "browser_url_invalid"}
	default:
		return NavVerdict{Kind: "blocked", Code: "browser_url_blocked"}
	}
	host := asciiHost(u.Hostname())
	if host == "" {
		return NavVerdict{Kind: "invalid", Code: "browser_url_invalid"}
	}
	if len(u.EscapedPath()) > browserMaxPath || len(u.RawQuery) > browserMaxQuery {
		return NavVerdict{Kind: "invalid", Code: "browser_url_invalid"}
	}
	clean := stripQuery(rawURL)
	for _, d := range cfg.Domains {
		if domainMatches(host, d.Domain) {
			return NavVerdict{Kind: "allow", Domain: host, URL: clean, RawURL: rawURL}
		}
	}
	if approved[host] {
		return NavVerdict{Kind: "allow", Domain: host, URL: clean, RawURL: rawURL}
	}
	for _, d := range cfg.ApprovedDomains {
		if strings.EqualFold(d, host) {
			return NavVerdict{Kind: "allow", Domain: host, URL: clean, RawURL: rawURL}
		}
	}
	return NavVerdict{Kind: "approval", Code: "approval_pending", Domain: host, URL: clean, RawURL: rawURL}
}

func freeActions(host string, cfg browserTurnWire) bool {
	for _, d := range cfg.Domains {
		if d.FreeActions && domainMatches(host, d.Domain) {
			return true
		}
	}
	return false
}

// jpegScaler decodifica o JPEG uma vez e o recodifica em várias qualidades (reduz a largura, nunca amplia).
type jpegScaler struct {
	img              image.Image
	w, h             int
	sourceW, sourceH int
}

func newJPEGScaler(data []byte, maxW int) (*jpegScaler, error) {
	src, err := jpeg.Decode(bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	b := src.Bounds()
	w, h := b.Dx(), b.Dy()
	sourceW, sourceH := w, h
	if w > maxW {
		nw, nh := maxW, h*maxW/w
		if nh < 1 {
			nh = 1
		}
		dst := image.NewRGBA(image.Rect(0, 0, nw, nh))
		xdraw.ApproxBiLinear.Scale(dst, dst.Bounds(), src, b, xdraw.Src, nil)
		return &jpegScaler{img: dst, w: nw, h: nh, sourceW: sourceW, sourceH: sourceH}, nil
	}
	return &jpegScaler{img: src, w: w, h: h, sourceW: sourceW, sourceH: sourceH}, nil
}

func (s *jpegScaler) Encode(quality int) (out []byte, width, height int, err error) {
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, s.img, &jpeg.Options{Quality: quality}); err != nil {
		return nil, 0, 0, err
	}
	return buf.Bytes(), s.w, s.h, nil
}

// downscaleJPEG reduz a largura para no máx. maxW e recodifica.
func downscaleJPEG(data []byte, maxW, quality int) (out []byte, width, height int, err error) {
	sc, err := newJPEGScaler(data, maxW)
	if err != nil {
		return nil, 0, 0, err
	}
	return sc.Encode(quality)
}
