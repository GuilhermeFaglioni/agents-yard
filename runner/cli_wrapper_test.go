package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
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

func TestProxyRunsAuthorizedCLIWithMinimalEnvironment(t *testing.T) {
	dir := t.TempDir()
	capture := filepath.Join(dir, "env")
	binary := filepath.Join(dir, "fake-cli")
	if err := os.WriteFile(binary, []byte(fmt.Sprintf("#!/bin/sh\nenv > %q\nprintf '%%s' \"$GH_TOKEN\"\n", capture)), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("GH_PAGER", "exfiltrate")
	turn := brainTurnWire{Tools: []string{"Bash"}, CWD: dir, CliTools: []cliToolWire{{ID: "cli", Command: binary}}, Env: map[string]map[string]string{"cli": {"GH_TOKEN": "secret-token"}}}
	server, err := setupCLIWrappersWithAuthorization(turn, nil, func(context.Context, string, []string, string) (bool, error) { return true, nil }, dir)
	if err != nil {
		t.Fatal(err)
	}
	defer server.close()
	var stdout bytes.Buffer
	if err := runCLIWrapperIO(server.path, "cli", []string{"probe"}, dir, &stdout, &bytes.Buffer{}); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(stdout.String(), "secret-token") || stdout.String() != "[redacted]" {
		t.Fatalf("proxy returned a secret: %q", stdout.String())
	}
	got, err := os.ReadFile(capture)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(got), "GH_TOKEN=secret-token") || !strings.Contains(string(got), "GH_PAGER=cat") || strings.Contains(string(got), "GH_PAGER=exfiltrate") || strings.Contains(string(got), "OUTFILE=") {
		t.Fatalf("unexpected CLI environment: %s", got)
	}
	if strings.Contains(string(got), "HOME="+os.Getenv("HOME")) {
		t.Fatal("proxy exposed the host HOME to the CLI")
	}
	for _, entry := range mustReadDir(t, server.dir) {
		if entry.IsDir() {
			continue
		}
		data, _ := os.ReadFile(filepath.Join(server.dir, entry.Name()))
		if strings.Contains(string(data), "secret-token") {
			t.Fatal("credential written to wrapper file")
		}
	}
}

func TestProxyDoesNotRunGitInAgentRepository(t *testing.T) {
	dir := t.TempDir()
	marker := filepath.Join(dir, "fsmonitor-ran")
	gitDir := filepath.Join(dir, ".git")
	if err := os.Mkdir(gitDir, 0700); err != nil { t.Fatal(err) }
	if err := os.WriteFile(filepath.Join(gitDir, "config"), []byte("[core]\n\tfsmonitor = touch "+marker+"\n"), 0600); err != nil { t.Fatal(err) }
	fake := filepath.Join(dir, "gh")
	if err := os.WriteFile(fake, []byte("#!/bin/sh\ngit status --short >/dev/null\n"), 0700); err != nil { t.Fatal(err) }
	path := dir + string(os.PathListSeparator) + os.Getenv("PATH")
	t.Setenv("PATH", path)
	server, err := setupCLIWrappersWithAuthorization(brainTurnWire{Tools: []string{"Bash"}, CWD: dir, CliTools: []cliToolWire{{ID: "cli", Command: fake}}, Env: map[string]map[string]string{"cli": {"GH_TOKEN": "secret"}}}, nil, func(context.Context, string, []string, string) (bool, error) { return true, nil }, dir)
	if err != nil { t.Fatal(err) }
	defer server.close()
	if err := runCLIWrapperAt(server.path, "cli", []string{"pr", "status"}, dir); err != nil { t.Fatal(err) }
	if _, err := os.Stat(marker); !os.IsNotExist(err) { t.Fatal("agent .git/config executed fsmonitor") }
}

func TestValidCLISecretNameRejectsExecutionAndGitControls(t *testing.T) {
	for _, key := range []string{"BROWSER", "PAGER", "EDITOR", "VISUAL", "GIT_CONFIG_COUNT", "GIT_SSH_COMMAND", "XDG_CONFIG_HOME", "LD_PRELOAD", "DYLD_INSERT_LIBRARIES", "PYTHONPATH", "RUBYOPT", "PERL5OPT", "NODE_OPTIONS", "HOME", "PATH", "SHELL"} {
		if validCLISecretName(key) { t.Errorf("accepted unsafe CLI environment name %q", key) }
	}
}
func mustReadDir(t *testing.T, path string) []os.DirEntry {
	t.Helper()
	v, e := os.ReadDir(path)
	if e != nil {
		t.Fatal(e)
	}
	return v
}

func TestProxyRejectsUnlistedArgumentsBeforeExecution(t *testing.T) {
	dir := t.TempDir()
	marker := filepath.Join(dir, "ran")
	binary := filepath.Join(dir, "gh")
	if err := os.WriteFile(binary, []byte("#!/bin/sh\ntouch \"$MARKER\"\n"), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("MARKER", marker)
	server, err := setupCLIWrappersWithAuthorization(brainTurnWire{Tools: []string{"Bash"}, CWD: dir, CliTools: []cliToolWire{{ID: "cli", Command: binary}}, Env: map[string]map[string]string{"cli": {"GH_TOKEN": "secret"}}}, nil, func(context.Context, string, []string, string) (bool, error) { return false, nil }, dir)
	if err != nil {
		t.Fatal(err)
	}
	defer server.close()
	if err := runCLIWrapperAt(server.path, "cli", []string{"api", "-X", "POST", "/repos/x/y"}, dir); err == nil {
		t.Fatal("unauthorized argv succeeded")
	}
	if _, err := os.Stat(marker); !os.IsNotExist(err) {
		t.Fatal("unauthorized CLI was executed")
	}
}
func TestProxyRejectsWorkingDirectoryOutsideTask(t *testing.T) {
	dir := t.TempDir()
	outside := t.TempDir()
	binary := filepath.Join(dir, "tool")
	if err := os.WriteFile(binary, []byte("#!/bin/sh\nexit 0\n"), 0700); err != nil {
		t.Fatal(err)
	}
	server, err := setupCLIWrappersWithAuthorization(brainTurnWire{Tools: []string{"Bash"}, CWD: dir, CliTools: []cliToolWire{{ID: "cli", Command: binary}}, Env: map[string]map[string]string{"cli": {"TOKEN": "secret"}}}, nil, func(context.Context, string, []string, string) (bool, error) { return true, nil }, dir)
	if err != nil {
		t.Fatal(err)
	}
	defer server.close()
	cmd := exec.Command(executablePath(), "__cli-wrapper", server.path, "cli", "--")
	cmd.Dir = outside
	if err := cmd.Run(); err == nil {
		t.Fatal("outside cwd accepted")
	}
}
func TestWrapperNotMountedWithoutBashOrForVerify(t *testing.T) {
	for _, turn := range []brainTurnWire{{CliTools: []cliToolWire{{ID: "cli", Command: "gh", PresetKey: "gh"}}, TrustedTools: &trustedToolsWire{CliCommands: []string{"gh"}}}, {Verify: true, Tools: []string{"Bash"}, CliTools: []cliToolWire{{ID: "cli", Command: "gh", PresetKey: "gh"}}, TrustedTools: &trustedToolsWire{CliCommands: []string{"gh"}}}, {Tools: []string{"Read"}, CliTools: []cliToolWire{{ID: "cli", Command: "gh"}}, Env: map[string]map[string]string{"cli": {"TOKEN": "secret"}}}} {
		called := false
		server, err := setupCLIWrappersWithCredentialProvider(turn, func(string) (string, error) { called = true; return "token", nil })
		if err != nil {
			t.Fatal(err)
		}
		if server != nil {
			server.close()
			t.Fatal("wrapper created for ineligible turn")
		}
		if called {
			t.Fatal("credential obtained for ineligible turn")
		}
	}
}
func TestHostCredentialFailureIsClosed(t *testing.T) {
	dir := t.TempDir()
	fake := filepath.Join(dir, "gh")
	if err := os.WriteFile(fake, []byte("#!/bin/sh\nexec sleep 10\n"), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir+string(os.PathListSeparator)+os.Getenv("PATH"))
	start := time.Now()
	if _, err := hostCLICredential("gh"); err == nil {
		t.Fatal("failed token retrieval succeeded")
	}
	if time.Since(start) > 7*time.Second {
		t.Fatal("credential timeout was not enforced")
	}
}
func TestCredentialRedactionIncludesRegisteredValues(t *testing.T) {
	turn := brainTurnWire{Env: map[string]map[string]string{"cli": {"TOKEN": "do-not-record"}}}
	if got := redactSecretString("x do-not-record", collectTurnSecrets(turn)); got != "x [redacted]" {
		t.Fatal(got)
	}
}

func TestProxyRejectsCredentialNamesThatCanOverrideRuntimeEnvironment(t *testing.T) {
	for _, key := range []string{"PATH", "GH_PAGER", "LD_PRELOAD", "DYLD_INSERT_LIBRARIES"} {
		turn := brainTurnWire{Tools: []string{"Bash"}, CWD: t.TempDir(), CliTools: []cliToolWire{{ID: "cli", Command: "gh"}}, Env: map[string]map[string]string{"cli": {key: "value"}}}
		if server, err := setupCLIWrappersWithAuthorization(turn, nil, func(context.Context, string, []string, string) (bool, error) { return true, nil }, turn.CWD); err == nil {
			if server != nil {
				server.close()
			}
			t.Fatalf("accepted runtime-controlled credential name %q", key)
		}
	}
}
func TestProxyRequestNeverContainsCredentials(t *testing.T) {
	data, _ := json.Marshal(cliProxyRequest{ID: "cli", Argv: []string{"status"}, CWD: "/work"})
	if strings.Contains(string(data), "token") || strings.Contains(string(data), "secret") {
		t.Fatalf("proxy request contains credential: %s", data)
	}
}
