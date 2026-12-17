package main

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"
)

// Proxy local anti-SSRF (R6c). Todo tráfego do Chromium passa por aqui: o proxy resolve o DNS,
// recusa IPs privados e conecta ao IP já validado (fixado), o que barra DNS rebinding.

var blockedNets = func() []*net.IPNet {
	var nets []*net.IPNet
	for _, cidr := range []string{"127.0.0.0/8", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "169.254.0.0/16", "0.0.0.0/8", "100.64.0.0/10", "::1/128", "fc00::/7", "fe80::/10", "::/128", "224.0.0.0/4", "240.0.0.0/4", "ff00::/8", "2002::/16"} {
		_, n, _ := net.ParseCIDR(cidr)
		nets = append(nets, n)
	}
	return nets
}()

func isBlockedIP(ip net.IP) bool {
	if ip == nil {
		return true
	}
	if v4 := ip.To4(); v4 != nil {
		ip = v4
	} else if len(ip) == net.IPv6len && ip[0] == 0x00 && ip[1] == 0x64 && ip[2] == 0xff && ip[3] == 0x9b && bytes.Equal(ip[4:12], make([]byte, 8)) {
		// NAT64 (64:ff9b::/96): vale o IPv4 embutido
		return isBlockedIP(net.IP(ip[12:16]))
	}
	for _, n := range blockedNets {
		if n.Contains(ip) {
			return true
		}
	}
	return false
}

type lookupFunc func(ctx context.Context, host string) ([]net.IP, error)
type dialFunc func(ctx context.Context, network, addr string) (net.Conn, error)

type ssrfProxy struct {
	lookup        lookupFunc
	dial          dialFunc
	allowLoopback bool // testes com Chromium real e RUNNER_DEV_BROWSER_LOOPBACK=1: libera só loopback
	server        *http.Server
	listener      net.Listener
	transport     *http.Transport
	tunnelMu      sync.Mutex
	tunnels       map[net.Conn]struct{}
	closed        bool
}

func defaultLookup(ctx context.Context, host string) ([]net.IP, error) {
	addrs, err := net.DefaultResolver.LookupIPAddr(ctx, host)
	if err != nil {
		return nil, err
	}
	out := make([]net.IP, 0, len(addrs))
	for _, a := range addrs {
		out = append(out, a.IP)
	}
	return out, nil
}

func newSSRFProxy(lookup lookupFunc, dial dialFunc) *ssrfProxy {
	if lookup == nil {
		lookup = defaultLookup
	}
	if dial == nil {
		dial = (&net.Dialer{Timeout: 15 * time.Second}).DialContext
	}
	return &ssrfProxy{lookup: lookup, dial: dial}
}

var errBlockedHost = fmt.Errorf("browser_url_blocked")

// resolve devolve o IP validado para host ou errBlockedHost.
func (p *ssrfProxy) resolve(ctx context.Context, host string) (net.IP, error) {
	host = strings.TrimSuffix(strings.ToLower(host), ".")
	if host == "" {
		return nil, errBlockedHost
	}
	ip := net.ParseIP(strings.Trim(host, "[]"))
	if ip == nil {
		if host == "localhost" || strings.HasSuffix(host, ".localhost") || !strings.Contains(host, ".") {
			return nil, errBlockedHost
		}
		ips, err := p.lookup(ctx, host)
		if err != nil || len(ips) == 0 {
			return nil, fmt.Errorf("dns: %v", err)
		}
		for _, candidate := range ips {
			if isBlockedIP(candidate) && !(p.allowLoopback && candidate.IsLoopback()) {
				return nil, errBlockedHost
			}
		}
		return ips[0], nil
	}
	if isBlockedIP(ip) && !(p.allowLoopback && ip.IsLoopback()) {
		return nil, errBlockedHost
	}
	return ip, nil
}

func (p *ssrfProxy) dialPinned(ctx context.Context, host, port string) (net.Conn, error) {
	ip, err := p.resolve(ctx, host)
	if err != nil {
		return nil, err
	}
	return p.dial(ctx, "tcp", net.JoinHostPort(ip.String(), port))
}

func (p *ssrfProxy) Start() (string, error) {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return "", err
	}
	p.listener = listener
	p.transport = &http.Transport{
		Proxy: nil,
		DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
			host, port, err := net.SplitHostPort(addr)
			if err != nil {
				return nil, err
			}
			return p.dialPinned(ctx, host, port)
		},
		DisableKeepAlives:     true,
		ResponseHeaderTimeout: 60 * time.Second,
	}
	p.server = &http.Server{Handler: http.HandlerFunc(p.handle), ReadHeaderTimeout: 10 * time.Second}
	go func() { _ = p.server.Serve(listener) }()
	return "http://" + listener.Addr().String(), nil
}

func (p *ssrfProxy) track(c net.Conn) bool {
	p.tunnelMu.Lock()
	defer p.tunnelMu.Unlock()
	if p.closed {
		return false
	}
	if p.tunnels == nil {
		p.tunnels = map[net.Conn]struct{}{}
	}
	p.tunnels[c] = struct{}{}
	return true
}

func (p *ssrfProxy) untrack(c net.Conn) {
	p.tunnelMu.Lock()
	delete(p.tunnels, c)
	p.tunnelMu.Unlock()
	_ = c.Close()
}

func (p *ssrfProxy) Close() {
	p.tunnelMu.Lock()
	p.closed = true
	for c := range p.tunnels {
		_ = c.Close()
	}
	p.tunnelMu.Unlock()
	if p.server != nil {
		_ = p.server.Close()
	}
	if p.transport != nil {
		p.transport.CloseIdleConnections()
	}
}

func deny(w http.ResponseWriter) {
	w.Header().Set("X-Yard-Block", "browser_url_blocked")
	http.Error(w, "browser_url_blocked", http.StatusForbidden)
}

func (p *ssrfProxy) handle(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodConnect {
		p.handleConnect(w, r)
		return
	}
	if r.URL.Host == "" || (r.URL.Scheme != "http" && r.URL.Scheme != "https") {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	out := r.Clone(r.Context())
	out.RequestURI = ""
	for _, h := range []string{"Proxy-Connection", "Proxy-Authorization", "Connection", "Keep-Alive", "Te", "Trailer", "Upgrade"} {
		out.Header.Del(h)
	}
	resp, err := p.transport.RoundTrip(out)
	if err != nil {
		if strings.Contains(err.Error(), "browser_url_blocked") {
			deny(w)
		} else {
			http.Error(w, "bad gateway", http.StatusBadGateway)
		}
		return
	}
	defer resp.Body.Close()
	for k, vs := range resp.Header {
		for _, v := range vs {
			w.Header().Add(k, v)
		}
	}
	w.WriteHeader(resp.StatusCode)
	_, _ = io.Copy(w, resp.Body)
}

func (p *ssrfProxy) handleConnect(w http.ResponseWriter, r *http.Request) {
	host, port, err := net.SplitHostPort(r.Host)
	if err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	upstream, err := p.dialPinned(r.Context(), host, port)
	if err != nil {
		if err == errBlockedHost {
			deny(w)
		} else {
			http.Error(w, "bad gateway", http.StatusBadGateway)
		}
		return
	}
	hj, ok := w.(http.Hijacker)
	if !ok {
		upstream.Close()
		http.Error(w, "unsupported", http.StatusInternalServerError)
		return
	}
	client, rw, err := hj.Hijack()
	if err != nil {
		upstream.Close()
		return
	}
	if !p.track(client) || !p.track(upstream) {
		client.Close()
		upstream.Close()
		return
	}
	_, _ = client.Write([]byte("HTTP/1.1 200 Connection Established\r\n\r\n"))
	// bytes que o servidor HTTP já leu do cliente (ex.: início do handshake TLS) precisam seguir ao destino
	if n := rw.Reader.Buffered(); n > 0 {
		buffered, _ := rw.Reader.Peek(n)
		_, _ = upstream.Write(buffered)
	}
	go func() { _, _ = io.Copy(upstream, client); p.untrack(upstream); p.untrack(client) }()
	go func() { _, _ = io.Copy(client, upstream); p.untrack(upstream); p.untrack(client) }()
}

// chromiumArgs: o navegador não resolve DNS e não tem bypass de localhost (R6c).
func chromiumArgs(proxyURL string) []string {
	host := strings.TrimPrefix(proxyURL, "http://")
	if h, _, err := net.SplitHostPort(host); err == nil {
		host = h
	}
	return []string{
		"--proxy-server=" + proxyURL,
		"--proxy-bypass-list=<-loopback>",
		"--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE " + host,
		"--disable-background-networking",
		"--no-first-run",
		"--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
	}
}
