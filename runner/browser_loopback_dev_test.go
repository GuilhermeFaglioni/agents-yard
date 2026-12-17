package main

import (
	"context"
	"net"
	"testing"
)

// Passo 10 · 06 (GUI-14): loopback só em desenvolvimento.

func TestGUI14_A1_LoopbackDevEnv(t *testing.T) {
	cases := map[string]bool{"": false, "0": false, "true": false, "yes": false, "1": true}
	for value, want := range cases {
		t.Setenv("RUNNER_DEV_BROWSER_LOOPBACK", value)
		if got := browserLoopbackFromEnv(); got != want {
			t.Errorf("RUNNER_DEV_BROWSER_LOOPBACK=%q: got %v, want %v", value, got, want)
		}
	}
}

func TestGUI14_A1_LoopbackDevKeepsPrivateBlocked(t *testing.T) {
	lookup := func(ctx context.Context, host string) ([]net.IP, error) {
		switch host {
		case "interno.exemplo.com":
			return []net.IP{net.ParseIP("10.0.0.1")}, nil
		case "local.exemplo.com":
			return []net.IP{net.ParseIP("127.0.0.1")}, nil
		}
		return []net.IP{net.ParseIP("93.184.216.34")}, nil
	}
	p := newSSRFProxy(lookup, nil)
	p.allowLoopback = true
	if _, err := p.resolve(context.Background(), "127.0.0.1"); err != nil {
		t.Fatalf("loopback literal deveria passar: %v", err)
	}
	if _, err := p.resolve(context.Background(), "local.exemplo.com"); err != nil {
		t.Fatalf("nome que resolve para loopback deveria passar: %v", err)
	}
	for _, host := range []string{"10.0.0.1", "169.254.169.254", "interno.exemplo.com", "localhost"} {
		if _, err := p.resolve(context.Background(), host); err == nil {
			t.Errorf("%s deveria seguir bloqueado com loopback liberado", host)
		}
	}
}
