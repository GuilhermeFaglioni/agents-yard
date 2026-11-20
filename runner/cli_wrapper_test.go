package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestCLIWrapperKeepsSecretsOutOfBashEnvironmentAndFiles(t *testing.T) {
	dir := t.TempDir()
	binary := filepath.Join(dir, "fake-cli")
	if err := os.WriteFile(binary, []byte("#!/bin/sh\nprintf '%s' \"$CLI_SECRET\" > \"$1\"\n"), 0700); err != nil {
		t.Fatal(err)
	}
	turn := brainTurnWire{CliTools: []cliToolWire{{ID: "cli-1", Name: "Fake", Command: binary}}, Env: map[string]map[string]string{"cli-1": {"CLI_SECRET": "sensitive-value"}}}
	server, err := setupCLIWrappers(turn)
	if err != nil {
		t.Fatal(err)
	}
	defer server.close()
	output := filepath.Join(dir, "value")
	if err := runCLIWrapper(server.path, "cli-1", []string{output}); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(output)
	if err != nil {
		t.Fatal(err)
	}
	if string(data) != "sensitive-value" {
		t.Fatalf("CLI did not receive credential: %q", data)
	}
	if os.Getenv("CLI_SECRET") != "" {
		t.Fatal("credential leaked into runner environment")
	}
	entries, err := os.ReadDir(server.dir)
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		data, err := os.ReadFile(filepath.Join(server.dir, entry.Name()))
		if err == nil && strings.Contains(string(data), "sensitive-value") {
			t.Fatal("credential was written to wrapper files")
		}
	}
}

func TestCLIWrapperRejectsConflictingEnvironmentNames(t *testing.T) {
	turn := brainTurnWire{Env: map[string]map[string]string{"one": {"TOKEN": "one"}, "two": {"TOKEN": "two"}}}
	if _, err := setupCLIWrappers(turn); err == nil || err.Error() != "cli_env_conflict" {
		t.Fatalf("expected cli_env_conflict, got %v", err)
	}
}

func TestCLIWrapperServerStops(t *testing.T) {
	server, err := setupCLIWrappers(brainTurnWire{Env: map[string]map[string]string{"empty": {}}})
	if err != nil {
		t.Fatal(err)
	}
	if server == nil {
		t.Fatal("expected server for env map")
	}
	server.close()
	select {
	case <-server.closed:
	case <-time.After(time.Second):
		t.Fatal("wrapper server did not stop")
	}
}

func TestCLIWrapperWorksWithLongTMPDIR(t *testing.T) {
	base := t.TempDir()
	long := filepath.Join(base, strings.Repeat("x", 70), strings.Repeat("y", 40))
	if err := os.MkdirAll(long, 0700); err != nil { t.Fatal(err) }
	t.Setenv("TMPDIR", long)
	server, err := setupCLIWrappers(brainTurnWire{Env: map[string]map[string]string{"cli": {"TOKEN": "secret"}}})
	if err != nil { t.Fatal(err) }
	server.close()
}

func TestSecretsAreRedactedFromRunnerEventsAndErrors(t *testing.T) {
	turn := brainTurnWire{Env: map[string]map[string]string{"cli": {"TOKEN": "do-not-record"}}}
	secrets := collectTurnSecrets(turn)
	if got := redactSecretString("process emitted do-not-record", secrets); got != "process emitted [redacted]" {
		t.Fatalf("secret was not redacted: %q", got)
	}
	input := map[string]any{"nested": []any{"do-not-record"}}
	redacted := redactSecretValue(input, secrets).(map[string]any)
	if got := redacted["nested"].([]any)[0]; got != "[redacted]" {
		t.Fatalf("nested secret was not redacted: %v", got)
	}
}
