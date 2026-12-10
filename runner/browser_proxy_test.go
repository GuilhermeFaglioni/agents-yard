package main

import (
	"bufio"
	"context"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestA9_BlockedIPs(t *testing.T) {
	blocked := []string{"127.0.0.1", "127.5.5.5", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "0.0.0.0", "0.1.2.3", "100.64.0.1", "::1", "fc00::1", "fd12::1", "fe80::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1", "::ffff:169.254.169.254"}
	for _, s := range blocked {
		if !isBlockedIP(net.ParseIP(s)) {
			t.Errorf("%s deveria ser bloqueado", s)
		}
	}
	for _, s := range []string{"93.184.216.34", "8.8.8.8", "172.32.0.1", "2606:4700::1111", "100.128.0.1"} {
		if isBlockedIP(net.ParseIP(s)) {
			t.Errorf("%s deveria passar", s)
		}
	}
}

type proxyRig struct {
	proxy  *ssrfProxy
	url    string
	mu     sync.Mutex
	dialed []string
}

func newRig(t *testing.T, hosts map[string][]string, backend string) *proxyRig {
	r := &proxyRig{}
	lookup := func(ctx context.Context, host string) ([]net.IP, error) {
		ips, ok := hosts[host]
		if !ok {
			if ip := net.ParseIP(host); ip != nil {
				return []net.IP{ip}, nil
			}
			return nil, fmt.Errorf("nxdomain")
		}
		var out []net.IP
		for _, s := range ips {
			out = append(out, net.ParseIP(s))
		}
		return out, nil
	}
	dial := func(ctx context.Context, network, addr string) (net.Conn, error) {
		r.mu.Lock()
		r.dialed = append(r.dialed, addr)
		r.mu.Unlock()
		return (&net.Dialer{}).DialContext(ctx, network, backend)
	}
	r.proxy = newSSRFProxy(lookup, dial)
	u, err := r.proxy.Start()
	if err != nil {
		t.Fatal(err)
	}
	r.url = u
	t.Cleanup(r.proxy.Close)
	return r
}

func (r *proxyRig) client() *http.Client {
	pu, _ := url.Parse(r.url)
	return &http.Client{Transport: &http.Transport{Proxy: http.ProxyURL(pu)}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
}

func TestA9_ProxyBlocksPrivateTargets(t *testing.T) {
	backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { fmt.Fprint(w, "segredo-interno") }))
	defer backend.Close()
	rig := newRig(t, map[string][]string{
		"publico.exemplo.com": {"93.184.216.34"},
		"interno.exemplo.com": {"10.0.0.5"},
		"misto.exemplo.com":   {"93.184.216.34", "169.254.169.254"},
		"v6.exemplo.com":      {"::ffff:192.168.0.1"},
	}, strings.TrimPrefix(backend.URL, "http://"))
	c := rig.client()
	for _, target := range []string{
		"http://localhost/", "http://127.0.0.1/", "http://10.1.1.1/", "http://172.16.5.5/", "http://192.168.0.9/",
		"http://169.254.169.254/latest/meta-data/", "http://[::1]/", "http://interno.exemplo.com/", "http://misto.exemplo.com/",
		"http://v6.exemplo.com/", "http://intranet/", "http://0.0.0.0/",
	} {
		resp, err := c.Get(target)
		if err != nil {
			t.Fatalf("%s: %v", target, err)
		}
		if resp.StatusCode != 403 || resp.Header.Get("X-Yard-Block") != "browser_url_blocked" {
			t.Errorf("%s deveria ser recusado: %d", target, resp.StatusCode)
		}
		resp.Body.Close()
	}
	if len(rig.dialed) != 0 {
		t.Fatalf("nada deveria ser discado: %v", rig.dialed)
	}
	resp, err := c.Get("http://publico.exemplo.com/x")
	if err != nil || resp.StatusCode != 200 {
		t.Fatalf("público deveria passar: %v %v", resp, err)
	}
	if len(rig.dialed) != 1 || rig.dialed[0] != "93.184.216.34:80" {
		t.Fatalf("conecta ao IP resolvido (fixado): %v", rig.dialed)
	}
}

func TestA9_ConnectBlocked(t *testing.T) {
	rig := newRig(t, map[string][]string{"interno.exemplo.com": {"10.0.0.5"}, "ok.exemplo.com": {"93.184.216.34"}}, "127.0.0.1:1")
	pu, _ := url.Parse(rig.url)
	for _, host := range []string{"interno.exemplo.com:443", "127.0.0.1:443", "localhost:443", "[::1]:443", "169.254.169.254:80"} {
		conn, err := net.Dial("tcp", pu.Host)
		if err != nil {
			t.Fatal(err)
		}
		fmt.Fprintf(conn, "CONNECT %s HTTP/1.1\r\nHost: %s\r\n\r\n", host, host)
		resp, err := http.ReadResponse(bufio.NewReader(conn), nil)
		if err != nil || resp.StatusCode != 403 {
			t.Errorf("%s: %v %v", host, resp, err)
		}
		conn.Close()
	}
	if len(rig.dialed) != 0 {
		t.Fatalf("%v", rig.dialed)
	}
}

func TestA9_ConnectAllowedPinsIP(t *testing.T) {
	ln, _ := net.Listen("tcp", "127.0.0.1:0")
	defer ln.Close()
	go func() {
		c, err := ln.Accept()
		if err == nil {
			c.Write([]byte("pong"))
			c.Close()
		}
	}()
	rig := newRig(t, map[string][]string{"ok.exemplo.com": {"93.184.216.34"}}, ln.Addr().String())
	pu, _ := url.Parse(rig.url)
	conn, _ := net.Dial("tcp", pu.Host)
	defer conn.Close()
	fmt.Fprintf(conn, "CONNECT ok.exemplo.com:443 HTTP/1.1\r\nHost: ok.exemplo.com:443\r\n\r\n")
	br := bufio.NewReader(conn)
	resp, err := http.ReadResponse(br, nil)
	if err != nil || resp.StatusCode != 200 {
		t.Fatalf("%v %v", resp, err)
	}
	buf := make([]byte, 4)
	n, _ := br.Read(buf)
	if string(buf[:n]) != "pong" || rig.dialed[0] != "93.184.216.34:443" {
		t.Fatalf("%q %v", buf[:n], rig.dialed)
	}
}

func TestA9_DNSRebinding(t *testing.T) {
	// o mesmo nome muda de público para privado entre duas consultas: cada conexão resolve de novo e é validada,
	// e a conexão usa o IP validado (não uma segunda resolução).
	var mu sync.Mutex
	answers := []string{"93.184.216.34", "127.0.0.1"}
	calls := 0
	lookup := func(ctx context.Context, host string) ([]net.IP, error) {
		mu.Lock()
		defer mu.Unlock()
		a := answers[min(calls, len(answers)-1)]
		calls++
		return []net.IP{net.ParseIP(a)}, nil
	}
	backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { fmt.Fprint(w, "ok") }))
	defer backend.Close()
	var dialed []string
	p := newSSRFProxy(lookup, func(ctx context.Context, n, addr string) (net.Conn, error) {
		dialed = append(dialed, addr)
		return net.Dial("tcp", strings.TrimPrefix(backend.URL, "http://"))
	})
	u, _ := p.Start()
	defer p.Close()
	pu, _ := url.Parse(u)
	c := &http.Client{Transport: &http.Transport{Proxy: http.ProxyURL(pu), DisableKeepAlives: true}}
	resp, err := c.Get("http://rebind.exemplo.com/")
	if err != nil || resp.StatusCode != 200 {
		t.Fatalf("primeira: %v %v", resp, err)
	}
	resp, err = c.Get("http://rebind.exemplo.com/")
	if err != nil || resp.StatusCode != 403 {
		t.Fatalf("segunda deveria ser recusada: %v %v", resp, err)
	}
	if len(dialed) != 1 {
		t.Fatalf("%v", dialed)
	}
}

func TestA9_LaunchArgs(t *testing.T) {
	args := chromiumArgs("http://127.0.0.1:5555")
	want := []string{"--proxy-server=http://127.0.0.1:5555", "--proxy-bypass-list=<-loopback>", "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1"}
	for _, w := range want {
		found := false
		for _, a := range args {
			found = found || a == w
		}
		if !found {
			t.Errorf("falta %q em %v", w, args)
		}
	}
}

func TestR11_MoreBlockedRanges(t *testing.T) {
	for _, s := range []string{"64:ff9b::7f00:1", "64:ff9b::a00:1", "2002:7f00:1::1", "2002:c0a8:1::1", "224.0.0.1", "239.255.255.250", "ff02::1"} {
		if !isBlockedIP(net.ParseIP(s)) {
			t.Errorf("%s deveria ser bloqueado", s)
		}
	}
	found := false
	for _, a := range chromiumArgs("http://127.0.0.1:1") {
		found = found || a == "--force-webrtc-ip-handling-policy=disable_non_proxied_udp"
	}
	if !found {
		t.Fatal("falta a flag de WebRTC")
	}
}

func TestR10_ConnectForwardsBufferedBytes(t *testing.T) {
	ln, _ := net.Listen("tcp", "127.0.0.1:0")
	defer ln.Close()
	got := make(chan string, 1)
	go func() {
		c, err := ln.Accept()
		if err != nil {
			return
		}
		buf := make([]byte, 5)
		n, _ := io.ReadFull(c, buf)
		got <- string(buf[:n])
		c.Close()
	}()
	rig := newRig(t, map[string][]string{"ok.exemplo.com": {"93.184.216.34"}}, ln.Addr().String())
	pu, _ := url.Parse(rig.url)
	conn, _ := net.Dial("tcp", pu.Host)
	defer conn.Close()
	// o CONNECT e os primeiros bytes do túnel na MESMA escrita
	fmt.Fprintf(conn, "CONNECT ok.exemplo.com:443 HTTP/1.1\r\nHost: ok.exemplo.com:443\r\n\r\nhello")
	select {
	case s := <-got:
		if s != "hello" {
			t.Fatalf("%q", s)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("bytes já lidos do cliente foram perdidos")
	}
}

func TestR22_CloseTearsDownTunnels(t *testing.T) {
	ln, _ := net.Listen("tcp", "127.0.0.1:0")
	defer ln.Close()
	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			go func() { time.Sleep(time.Minute); c.Close() }()
		}
	}()
	rig := newRig(t, map[string][]string{"ok.exemplo.com": {"93.184.216.34"}}, ln.Addr().String())
	pu, _ := url.Parse(rig.url)
	conn, _ := net.Dial("tcp", pu.Host)
	defer conn.Close()
	fmt.Fprintf(conn, "CONNECT ok.exemplo.com:443 HTTP/1.1\r\nHost: ok.exemplo.com:443\r\n\r\n")
	br := bufio.NewReader(conn)
	if resp, err := http.ReadResponse(br, nil); err != nil || resp.StatusCode != 200 {
		t.Fatalf("%v %v", resp, err)
	}
	rig.proxy.Close()
	conn.SetReadDeadline(time.Now().Add(2 * time.Second))
	if _, err := br.ReadByte(); err == nil || strings.Contains(err.Error(), "timeout") {
		t.Fatalf("o túnel deveria ser derrubado no Close: %v", err)
	}
}
