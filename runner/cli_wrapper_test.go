package main

import (
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

func init() {
	if len(os.Args) > 1 && os.Args[1] == "__cli-wrapper" {
		cliWrapperMain(os.Args[2:])
		os.Exit(0)
	}
}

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

func TestCLIWrapperDoesNotLeakIntoFollowingShellCommand(t *testing.T) {
	dir := t.TempDir()
	marker := filepath.Join(dir, "cli-env")
	binary := filepath.Join(dir, "fake-cli")
	if err := os.WriteFile(binary, []byte("#!/bin/sh\nprintf '%s' \"$CLI_SECRET\" > \"$CLI_MARKER\"\n"), 0700); err != nil {
		t.Fatal(err)
	}
	server, err := setupCLIWrappers(brainTurnWire{CliTools: []cliToolWire{{ID: "cli", Name: "fake", Command: binary}}, Env: map[string]map[string]string{"cli": {"CLI_SECRET": "sensitive"}}})
	if err != nil {
		t.Fatal(err)
	}
	defer server.close()
	cmd := exec.Command("sh", "-c", "fake-cli && printenv CLI_SECRET || true")
	cmd.Env = append(os.Environ(), "PATH="+server.pathEnv(), "CLI_MARKER="+marker)
	output, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("shell command failed: %v (%s)", err, output)
	}
	if strings.Contains(string(output), "sensitive") {
		t.Fatalf("secret leaked to following command: %q", output)
	}
	data, err := os.ReadFile(marker)
	if err != nil || string(data) != "sensitive" {
		t.Fatalf("CLI did not receive its secret: %q, %v", data, err)
	}
}

func TestCLIWrapperWorksWithLongTMPDIR(t *testing.T) {
	base := t.TempDir()
	long := filepath.Join(base, strings.Repeat("x", 70), strings.Repeat("y", 40))
	if err := os.MkdirAll(long, 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("TMPDIR", long)
	server, err := setupCLIWrappers(brainTurnWire{Env: map[string]map[string]string{"cli": {"TOKEN": "secret"}}})
	if err != nil {
		t.Fatal(err)
	}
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

func TestPresetHostCredentialIsScopedAndAddsSandboxDomains(t *testing.T) {
	dir := t.TempDir()
	cli := filepath.Join(dir, "gh")
	if err := os.WriteFile(cli, []byte("#!/bin/sh\nprintf '%s' \"$GH_TOKEN\" > \"$TOKEN_CAPTURE\"\n"), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir+string(os.PathListSeparator)+os.Getenv("PATH"))
	capture := filepath.Join(dir, "token")
	turn := brainTurnWire{CliTools: []cliToolWire{{ID: "gh", Command: "gh", PresetKey: "gh"}}, TrustedTools: &trustedToolsWire{CliCommands: []string{"gh"}}}
	server, err := setupCLIWrappersWithCredentialProvider(turn, func(command string) (string, error) {
		if command != "gh" {
			t.Fatalf("unexpected credential command: %s", command)
		}
		return "host-token", nil
	})
	if err != nil {
		t.Fatal(err)
	}
	defer server.close()
	cmd := exec.Command("sh", "-c", "gh; printenv GH_TOKEN || true")
	cmd.Env = append(os.Environ(), "PATH="+server.pathEnv(), "TOKEN_CAPTURE="+capture)
	output, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(output), "host-token") {
		t.Fatalf("host token leaked to Bash: %q", output)
	}
	got, err := os.ReadFile(capture)
	if err != nil || string(got) != "host-token" {
		t.Fatalf("CLI did not receive host token: %q, %v", got, err)
	}
	secrets := collectTurnSecrets(turn)
	if redactSecretString("host-token", append(secrets, server.secretValues()...)) != "[redacted]" {
		t.Fatal("host token absent from redaction set")
	}
	domains := presetNetworkDomains(turn)
	for _, domain := range []string{"api.github.com", "github.com", "codeload.github.com", "objects.githubusercontent.com", "uploads.github.com"} {
		if !slices.Contains(domains, domain) {
			t.Errorf("missing sandbox domain %s: %v", domain, domains)
		}
	}
	settingsPath, err := createSandboxSettingsFileForTurn(turn, "org-test", map[string]struct{}{})
	if err != nil {
		t.Fatal(err)
	}
	defer os.Remove(settingsPath)
	settings, err := os.ReadFile(settingsPath)
	if err != nil {
		t.Fatal(err)
	}
	var decoded struct {
		Sandbox struct {
			Network struct {
				AllowedDomains []string `json:"allowedDomains"`
			} `json:"network"`
		} `json:"sandbox"`
	}
	if err := json.Unmarshal(settings, &decoded); err != nil {
		t.Fatal(err)
	}
	if !slices.Contains(decoded.Sandbox.Network.AllowedDomains, "api.github.com") {
		t.Fatalf("sandbox settings omit preset domain: %v", decoded.Sandbox.Network.AllowedDomains)
	}
}

func TestCLIWrapperNotMountedWithoutBashOrForVerify(t *testing.T) {
	for _, turn := range []brainTurnWire{
		{CliTools: []cliToolWire{{ID: "cli", Command: "gh", PresetKey: "gh"}}, TrustedTools: &trustedToolsWire{CliCommands: []string{"gh"}}},
		{Verify: true, Tools: []string{"Bash"}, CliTools: []cliToolWire{{ID: "cli", Command: "gh", PresetKey: "gh"}}, TrustedTools: &trustedToolsWire{CliCommands: []string{"gh"}}},
		{Tools: []string{"Read"}, CliTools: []cliToolWire{{ID: "cli", Command: "gh", PresetKey: "gh"}}, TrustedTools: &trustedToolsWire{CliCommands: []string{"gh"}}},
	} {
		called := false
		server, err := setupCLIWrappersWithCredentialProvider(turn, func(string) (string, error) { called = true; return "token", nil })
		if err != nil { t.Fatal(err) }
		if server != nil { server.close(); t.Fatal("wrapper socket created without Bash-enabled non-verify turn") }
		if called { t.Fatal("host credential obtained without an eligible turn") }
	}
}

func TestCLIProxyDoesNotInheritCallerEnvironment(t *testing.T) {
	dir := t.TempDir()
	binary := filepath.Join(dir, "fake-cli")
	output := filepath.Join(dir, "env")
	if err := os.WriteFile(binary, []byte("#!/bin/sh\nenv > \"$CAPTURE\"\n"), 0700); err != nil { t.Fatal(err) }
	t.Setenv("GH_PAGER", "exfiltrate")
	server, err := setupCLIWrappersWithCredentialProvider(brainTurnWire{Tools: []string{"Bash"}, CWD: dir, CliTools: []cliToolWire{{ID: "cli", Command: binary}}}, nil)
	if err != nil { t.Fatal(err) }
	defer server.close()
	cmd := exec.Command(filepath.Join(server.dir, "fake-cli"))
	cmd.Env = append(os.Environ(), "CAPTURE="+output)
	if err := cmd.Run(); err != nil { t.Fatal(err) }
	data, err := os.ReadFile(output)
	if err != nil { t.Fatal(err) }
	if strings.Contains(string(data), "GH_PAGER=exfiltrate") || strings.Contains(string(data), "CAPTURE=") {
		t.Fatalf("caller environment reached CLI process: %q", data)
	}
}
