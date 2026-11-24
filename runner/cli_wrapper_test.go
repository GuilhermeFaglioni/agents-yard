package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"

	"golang.org/x/sys/unix"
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
	for _, entry := range strings.Split(string(got), "\n") {
		if entry == "HOME="+os.Getenv("HOME") {
			t.Fatal("proxy exposed the host HOME to the CLI")
		}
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
	if err := os.Mkdir(gitDir, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(gitDir, "config"), []byte("[core]\n\tfsmonitor = touch "+marker+"\n"), 0600); err != nil {
		t.Fatal(err)
	}
	fake := filepath.Join(dir, "gh")
	if err := os.WriteFile(fake, []byte("#!/bin/sh\ngit status --short >/dev/null 2>&1\n"), 0700); err != nil {
		t.Fatal(err)
	}
	path := dir + string(os.PathListSeparator) + os.Getenv("PATH")
	t.Setenv("PATH", path)
	server, err := setupCLIWrappersWithAuthorization(brainTurnWire{Tools: []string{"Bash"}, CWD: dir, CliTools: []cliToolWire{{ID: "cli", Command: fake}}, Env: map[string]map[string]string{"cli": {"GH_TOKEN": "secret"}}}, nil, func(context.Context, string, []string, string) (bool, error) { return true, nil }, dir)
	if err != nil {
		t.Fatal(err)
	}
	defer server.close()
	_ = runCLIWrapperAt(server.path, "cli", []string{"pr", "status"}, dir)
	if _, err := os.Stat(marker); !os.IsNotExist(err) {
		t.Fatal("agent .git/config executed fsmonitor")
	}
}

func TestValidCLISecretNameRejectsExecutionAndGitControls(t *testing.T) {
	for _, key := range []string{"BROWSER", "PAGER", "CUSTOM_PAGER", "EDITOR", "VISUAL", "GIT_CONFIG_COUNT", "GIT_SSH_COMMAND", "XDG_CONFIG_HOME", "LD_PRELOAD", "DYLD_INSERT_LIBRARIES", "PYTHONPATH", "RUBYOPT", "PERL5OPT", "NODE_OPTIONS", "HOME", "PATH", "SHELL", "TMPDIR", "GH_CONFIG_DIR"} {
		if validCLISecretName(key) {
			t.Errorf("accepted unsafe CLI environment name %q", key)
		}
	}
	if !validCLISecretNameForPreset("gh", "gh", "GH_TOKEN") || !validCLISecretNameForPreset("glab", "glab", "GITLAB_TOKEN") {
		t.Fatal("rejected a declared preset credential")
	}
	if validCLISecretNameForPreset("vercel", "vercel", "GH_TOKEN") || !validCLISecretNameForPreset("vercel", "vercel", "VERCEL_TOKEN") {
		t.Fatal("did not enforce the Vercel credential allowlist")
	}
}

func TestCloneMoveRejectsSwappedSymlinkAndProtectedCaseInsensitiveNames(t *testing.T) {
	root := t.TempDir()
	outside := t.TempDir()
	stage := t.TempDir()
	if err := os.Mkdir(filepath.Join(stage, "repo"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(root, "link")); err != nil {
		t.Fatal(err)
	}
	if err := moveClonedRepository(stage, root, filepath.Join("link", "repo")); err == nil {
		t.Fatal("accepted symlinked destination parent")
	}
	if err := moveClonedRepository(stage, root, ".CLAUDE"); err == nil {
		t.Fatal("accepted protected name with different case")
	}
}

func TestDirectoryEntryChecksDoNotShareDirectoryOffset(t *testing.T) {
	dir := t.TempDir()
	if err := os.Mkdir(filepath.Join(dir, "Existing"), 0700); err != nil {
		t.Fatal(err)
	}
	fd, err := unix.Open(dir, unix.O_RDONLY|unix.O_DIRECTORY|unix.O_CLOEXEC, 0)
	if err != nil {
		t.Fatal(err)
	}
	defer unix.Close(fd)
	for range 2 {
		got, err := dirHasExactEntry(fd, "Existing")
		if err != nil || !got {
			t.Fatalf("exact lookup after repeated read: got %v, err %v", got, err)
		}
	}
	if _, err := dirHasExactEntry(fd, "existing"); err != nil {
		t.Fatal(err)
	}
	got, err := dirHasCaseInsensitiveEntry(fd, "existing")
	if err != nil || !got {
		t.Fatalf("case-insensitive lookup after exact lookup: got %v, err %v", got, err)
	}
}

func TestCloneIsStagedOutsideWorkdirThenMovedInside(t *testing.T) {
	dir := t.TempDir()
	runnerHome, err := os.MkdirTemp("/tmp", "rh-")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(runnerHome)
	t.Setenv("RUNNER_HOME", runnerHome)
	binary := filepath.Join(dir, "fake-gh")
	if err := os.WriteFile(binary, []byte("#!/bin/sh\nmkdir -p dest/.git\nprintf 'ok' > dest/README.md\n"), 0700); err != nil {
		t.Fatal(err)
	}
	server, err := setupCLIWrappersWithAuthorization(brainTurnWire{Tools: []string{"Bash"}, CWD: dir, CliTools: []cliToolWire{{ID: "cli", Command: binary, PresetKey: "gh"}}}, nil, func(context.Context, string, []string, string) (bool, error) { return true, nil }, dir)
	if err != nil {
		t.Fatal(err)
	}
	defer server.close()
	if err := runCLIWrapperAt(server.path, "cli", []string{"repo", "clone", "owner/repo", "dest"}, dir); err != nil {
		t.Fatal(err)
	}
	if data, err := os.ReadFile(filepath.Join(dir, "dest", "README.md")); err != nil || string(data) != "ok" {
		t.Fatalf("clone was not moved into workdir: %q %v", data, err)
	}
}

func TestCLIWrapperSocketsArePerTurnAndUnderDeniedRunRoot(t *testing.T) {
	dir := t.TempDir()
	runnerHome, err := os.MkdirTemp("/tmp", "rh-")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(runnerHome)
	t.Setenv("RUNNER_HOME", runnerHome)
	bin := filepath.Join(dir, "cli")
	if err := os.WriteFile(bin, []byte("#!/bin/sh\nexit 0\n"), 0700); err != nil {
		t.Fatal(err)
	}
	turn := brainTurnWire{Tools: []string{"Bash"}, CWD: dir, CliTools: []cliToolWire{{ID: "cli", Command: bin}}}
	first, err := setupCLIWrappersWithAuthorization(turn, nil, func(context.Context, string, []string, string) (bool, error) { return true, nil }, dir)
	if err != nil {
		t.Fatal(err)
	}
	defer first.close()
	second, err := setupCLIWrappersWithAuthorization(turn, nil, func(context.Context, string, []string, string) (bool, error) { return true, nil }, dir)
	if err != nil {
		t.Fatal(err)
	}
	defer second.close()
	realRunnerHome, err := filepath.EvalSymlinks(runnerHome)
	if err != nil {
		t.Fatal(err)
	}
	if first.path == second.path || !withinPath(filepath.Join(realRunnerHome, "run"), first.path) || !withinPath(filepath.Join(realRunnerHome, "run"), second.path) {
		t.Fatal("CLI socket path was shared or outside denied run root")
	}
	for _, server := range []*cliWrapperServer{first, second} {
		dirInfo, err := os.Stat(server.dir)
		if err != nil || dirInfo.Mode().Perm() != 0500 {
			t.Errorf("turn directory mode = %v, err %v; want 500", dirInfo, err)
		}
		for _, entry := range mustReadDir(t, server.dir) {
			if entry.Name() == "s" {
				continue // Unix socket permissions are controlled by allowUnixSockets.
			}
			info, err := entry.Info()
			if err != nil {
				t.Fatal(err)
			}
			if info.Mode().Perm()&0222 != 0 {
				t.Errorf("turn artifact %q is writable: %o", entry.Name(), info.Mode().Perm())
			}
		}
		settingsPath, err := createSandboxSettingsFileModeForTurn("", nil, false, server)
		if err != nil {
			t.Fatal(err)
		}
		settingsData, err := os.ReadFile(settingsPath)
		_ = os.Remove(settingsPath)
		if err != nil {
			t.Fatal(err)
		}
		var settings struct {
			Sandbox struct {
				Filesystem struct {
					DenyRead  []string `json:"denyRead"`
					AllowRead []string `json:"allowRead"`
					DenyWrite []string `json:"denyWrite"`
				} `json:"filesystem"`
				Network struct {
					AllowUnixSockets []string `json:"allowUnixSockets"`
				} `json:"network"`
			} `json:"sandbox"`
		}
		if err := json.Unmarshal(settingsData, &settings); err != nil {
			t.Fatal(err)
		}
		if !slices.Contains(settings.Sandbox.Filesystem.DenyRead, filepath.Join(realRunnerHome, "run")) ||
			!slices.Contains(settings.Sandbox.Filesystem.AllowRead, server.dir) ||
			!slices.Contains(settings.Sandbox.Filesystem.DenyWrite, server.dir) ||
			(runtime.GOOS == "darwin" && !slices.Contains(settings.Sandbox.Network.AllowUnixSockets, server.path)) ||
			(runtime.GOOS != "darwin" && len(settings.Sandbox.Network.AllowUnixSockets) != 0) {
			t.Errorf("sandbox did not grant only the current wrapper directory/socket: %+v", settings.Sandbox)
		}
		if !slices.Contains(settings.Sandbox.Filesystem.DenyRead, server.info["cli"].Path) {
			t.Errorf("sandbox best-effort denyRead missing real CLI binary %q", server.info["cli"].Path)
		}
		if slices.Contains(settings.Sandbox.Filesystem.AllowRead, first.dir) && server != first ||
			slices.Contains(settings.Sandbox.Filesystem.AllowRead, second.dir) && server != second {
			t.Errorf("sandbox grants access to another turn: %+v", settings.Sandbox.Filesystem.AllowRead)
		}
	}
}

func TestCLIProxyDialFailureIsClear(t *testing.T) {
	var stderr bytes.Buffer
	err := runCLIWrapperIO(filepath.Join(t.TempDir(), "missing.sock"), "cli", []string{"--version"}, t.TempDir(), &bytes.Buffer{}, &stderr)
	if err == nil || err.Error() != "CLI proxy unavailable in this sandbox" {
		t.Fatalf("dial error = %v, want clear sandbox-unavailable error", err)
	}
	if !strings.Contains(stderr.String(), "CLI proxy unavailable in this sandbox") {
		t.Fatalf("stderr = %q, want clear message", stderr.String())
	}
}

func TestVoltaShimIsShared(t *testing.T) {
	if !hasSharedCLIShim("/Users/x/.volta/bin/volta-shim", "vercel") {
		t.Fatal("volta-shim must be treated as a shared shim")
	}
}

func TestCLIWrapperRejectsGlobMetacharactersInRunnerHome(t *testing.T) {
	t.Setenv("RUNNER_HOME", filepath.Join(t.TempDir(), "bad[home]"))
	bin := filepath.Join(t.TempDir(), "gh")
	if err := os.WriteFile(bin, []byte("#!/bin/sh\nexit 0\n"), 0700); err != nil {
		t.Fatal(err)
	}
	_, err := setupCLIWrappersWithAuthorization(brainTurnWire{Tools: []string{"Bash"}, CWD: t.TempDir(), CliTools: []cliToolWire{{ID: "gh", Command: bin}}}, nil, nil, t.TempDir())
	if err == nil || !strings.Contains(err.Error(), "glob metacharacters") {
		t.Fatalf("setup error = %v, want glob path rejection", err)
	}
}

func TestSandboxSettingsRejectGlobMetacharactersInTurnDir(t *testing.T) {
	turnDir := filepath.Join(t.TempDir(), "turn[unsafe]")
	if err := os.MkdirAll(turnDir, 0700); err != nil {
		t.Fatal(err)
	}
	_, err := createSandboxSettingsFileModeForTurn("", nil, false, &cliWrapperServer{dir: turnDir, info: map[string]cliWrapperInfo{}})
	if err == nil || !strings.Contains(err.Error(), "glob metacharacters") {
		t.Fatalf("settings error = %v, want turn path rejection", err)
	}
}

func TestCLIRealBinaryDenyReadPathsIncludesPathOccurrencesAndHomebrew(t *testing.T) {
	first, second := t.TempDir(), t.TempDir()
	for _, dir := range []string{first, second} {
		if err := os.MkdirAll(dir, 0700); err != nil {
			t.Fatal(err)
		}
		bin := filepath.Join(dir, "gh")
		if err := os.WriteFile(bin, []byte("#!/bin/sh\nexit 0\n"), 0700); err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv("PATH", first+string(os.PathListSeparator)+second)
	got := cliBinaryDenyReadPaths(cliWrapperInfo{Command: "gh", Path: filepath.Join(first, "gh")})
	wants := []string{filepath.Join(first, "gh"), filepath.Join(second, "gh")}
	if runtime.GOOS == "darwin" {
		wants = append(wants, "/opt/homebrew/opt/gh", "/opt/homebrew/Cellar/gh")
	}
	for _, want := range wants {
		if !slices.Contains(got, want) {
			t.Errorf("denyRead missing %q: %v", want, got)
		}
	}
}

func TestCLIRealBinaryDenyReadSkipsSharedShims(t *testing.T) {
	dir := t.TempDir()
	shimDir := filepath.Join(dir, "shims")
	if err := os.MkdirAll(shimDir, 0700); err != nil {
		t.Fatal(err)
	}
	bin := filepath.Join(shimDir, "gh")
	if err := os.WriteFile(bin, []byte("#!/bin/sh\nexit 0\n"), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", shimDir)
	got := cliBinaryDenyReadPaths(cliWrapperInfo{Command: "gh", Path: bin})
	if slices.Contains(got, bin) {
		t.Fatalf("shared shim was denied: %v", got)
	}
}

func TestCLIWrapperEnvironmentFileOverridesShellSnapshot(t *testing.T) {
	dir := t.TempDir()
	runnerHome, err := os.MkdirTemp("/tmp", "rh-")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(runnerHome)
	t.Setenv("RUNNER_HOME", runnerHome)
	bin := filepath.Join(dir, "gh")
	if err := os.WriteFile(bin, []byte("#!/bin/sh\nexit 0\n"), 0700); err != nil {
		t.Fatal(err)
	}
	server, err := setupCLIWrappersWithAuthorization(brainTurnWire{Tools: []string{"Bash"}, CWD: dir, CliTools: []cliToolWire{{ID: "gh", Command: bin}}}, nil, nil, dir)
	if err != nil {
		t.Fatal(err)
	}
	defer server.close()
	envPath := filepath.Join(server.dir, "claude-env")
	info, err := os.Stat(envPath)
	if err != nil {
		t.Fatalf("Claude Code environment file missing: %v", err)
	}
	if info.Mode().Perm() != 0400 {
		t.Fatalf("environment file mode = %o, want 400", info.Mode().Perm())
	}
	command := fmt.Sprintf("PATH=/usr/bin:/bin; . %s; command -v gh; printf 'SOCKET=%%s\\n' \"$YARD_CLI_SOCKET\"", shellQuote(envPath))
	output, err := exec.Command("/bin/sh", "-c", command).CombinedOutput()
	if err != nil {
		t.Fatalf("source Claude environment: %v: %s", err, output)
	}
	lines := strings.Split(strings.TrimSpace(string(output)), "\n")
	if len(lines) != 2 || lines[0] != filepath.Join(server.dir, "gh") || lines[1] != "SOCKET="+server.path {
		t.Fatalf("environment file did not restore wrapper precedence/socket: %q", output)
	}
}

func TestUnavailableCLIWrapperFailsClosedAndIsLoggedWithoutSecrets(t *testing.T) {
	dir := t.TempDir()
	runnerHome, err := os.MkdirTemp("/tmp", "rh-")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(runnerHome)
	t.Setenv("RUNNER_HOME", runnerHome)
	var logs bytes.Buffer
	previous := log.Writer()
	log.SetOutput(&logs)
	defer log.SetOutput(previous)
	command := "yard-test-command-that-does-not-exist"
	server, err := setupCLIWrappersWithAuthorization(brainTurnWire{Tools: []string{"Bash"}, CWD: dir, CliTools: []cliToolWire{{ID: "gh", Command: command}}}, nil, func(context.Context, string, []string, string) (bool, error) { return true, nil }, dir)
	if err != nil {
		t.Fatal(err)
	}
	if server == nil {
		t.Fatal("missing CLI must leave a fail-closed wrapper mounted")
	}
	defer server.close()
	if server.info["gh"].Path != command {
		t.Fatalf("missing CLI unexpectedly resolves to another executable: %q", server.info["gh"].Path)
	}
	if err := runCLIWrapperAt(server.path, "gh", []string{"--version"}, dir); err == nil {
		t.Fatal("missing host CLI unexpectedly ran successfully")
	}
	if !strings.Contains(logs.String(), "CLI wrapper binary unavailable") || !strings.Contains(logs.String(), "not_found") || strings.Contains(logs.String(), "secret") {
		t.Fatalf("missing safe skip diagnostic: %q", logs.String())
	}
}

func TestCredentialFailureKeepsProxyWrapperMounted(t *testing.T) {
	dir := t.TempDir()
	runnerHome, err := os.MkdirTemp("/tmp", "rh-")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(runnerHome)
	t.Setenv("RUNNER_HOME", runnerHome)
	binary := filepath.Join(dir, "gh")
	if err := os.WriteFile(binary, []byte("#!/bin/sh\nexit 0\n"), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir+string(os.PathListSeparator)+os.Getenv("PATH"))
	var logs bytes.Buffer
	previous := log.Writer()
	log.SetOutput(&logs)
	defer log.SetOutput(previous)
	turn := brainTurnWire{
		Tools: []string{"Bash"}, CWD: dir,
		CliTools:     []cliToolWire{{ID: "gh", Command: "gh", PresetKey: "gh"}},
		TrustedTools: &trustedToolsWire{CliCommands: []string{"gh"}},
	}
	server, err := setupCLIWrappersWithAuthorization(turn, func(string) (string, error) { return "", fmt.Errorf("unavailable") }, func(context.Context, string, []string, string) (bool, error) { return true, nil }, dir)
	if err != nil {
		t.Fatal(err)
	}
	if server == nil {
		t.Fatal("credential failure must not remove the proxy wrapper")
	}
	defer server.close()
	if !strings.Contains(logs.String(), "credential unavailable") || len(server.info["gh"].Env) != 0 {
		t.Fatalf("credential failure was not safely reported: log=%q env=%v", logs.String(), server.info["gh"].Env)
	}
}

func TestClosingProxyKillsCLIProcessGroup(t *testing.T) {
	dir := t.TempDir()
	marker := filepath.Join(dir, "child-survived")
	binary := filepath.Join(dir, "fake-cli")
	if err := os.WriteFile(binary, []byte("#!/bin/sh\n(sleep 1; touch "+marker+") &\necho started\nwait\n"), 0700); err != nil {
		t.Fatal(err)
	}
	server, err := setupCLIWrappersWithAuthorization(brainTurnWire{Tools: []string{"Bash"}, CWD: dir, CliTools: []cliToolWire{{ID: "cli", Command: binary}}, Env: map[string]map[string]string{"cli": {"TOKEN": "secret"}}}, nil, func(context.Context, string, []string, string) (bool, error) { return true, nil }, dir)
	if err != nil {
		t.Fatal(err)
	}
	finished := make(chan error, 1)
	go func() { finished <- runCLIWrapperAt(server.path, "cli", []string{"run"}, dir) }()
	time.Sleep(100 * time.Millisecond)
	server.close()
	select {
	case <-finished:
	case <-time.After(3 * time.Second):
		t.Fatal("wrapper did not finish after proxy close")
	}
	time.Sleep(1200 * time.Millisecond)
	if _, err := os.Stat(marker); !os.IsNotExist(err) {
		t.Fatal("child process survived proxy cancellation")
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
	var denialStderr bytes.Buffer
	if err := runCLIWrapperIO(server.path, "cli", []string{"api", "-X", "POST", "/repos/x/y"}, dir, &bytes.Buffer{}, &denialStderr); err == nil {
		t.Fatal("unauthorized argv succeeded")
	}
	if !strings.Contains(denialStderr.String(), "without shell expansion") {
		t.Fatalf("denial was not written to stderr: %q", denialStderr.String())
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

func TestCloneMoveRejectsSymlinkBeforeRename(t *testing.T) {
	root := t.TempDir()
	source := t.TempDir()
	outside := t.TempDir()
	if err := os.Mkdir(filepath.Join(source, "repo"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(source, "repo", "link")); err != nil {
		t.Fatal(err)
	}
	if err := moveClonedRepository(source, root, "repo"); err == nil {
		t.Fatal("accepted cloned tree containing symlink")
	}
	if _, err := os.Lstat(filepath.Join(source, "repo")); err != nil {
		t.Fatalf("source moved before validation: %v", err)
	}
}

func TestStreamCutRechecksEarlierSecretsAfterLaterCut(t *testing.T) {
	pending := []byte("hello000000XYZABCD")
	secrets := []string{strings.Repeat("Z", 30), "000000XYZA", "ABCD12"}
	cut := safeStreamPrefix(pending, len(pending), secrets)
	if cut > 5 {
		t.Fatalf("unsafe prefix cut %d, want at most 5", cut)
	}
}

func TestClaudeEnvFileDoesNotAddCurrentDirectoryWhenPathEmpty(t *testing.T) {
	dir := t.TempDir()
	rh, err := os.MkdirTemp("/tmp", "yr")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(rh)
	t.Setenv("RUNNER_HOME", rh)
	bin := filepath.Join(dir, "gh")
	if err := os.WriteFile(bin, []byte("#!/bin/sh\nexit 0\n"), 0700); err != nil {
		t.Fatal(err)
	}
	server, err := setupCLIWrappersWithAuthorization(brainTurnWire{Tools: []string{"Bash"}, CWD: dir, CliTools: []cliToolWire{{ID: "gh", Command: bin}}}, nil, nil, dir)
	if err != nil {
		t.Fatal(err)
	}
	defer server.close()
	output, err := exec.Command("/bin/sh", "-c", "PATH=; . "+shellQuote(server.envFile)+"; printf '%s' \"$PATH\"").CombinedOutput()
	if err != nil {
		t.Fatalf("%v: %s", err, output)
	}
	if string(output) != server.dir {
		t.Fatalf("PATH = %q, want %q", output, server.dir)
	}
}

func TestUnavailableCLIBinaryDropsSecretsAndDeniesBeforeAuthorize(t *testing.T) {
	dir := t.TempDir()
	rh, mkErr := os.MkdirTemp("/tmp", "yr")
	if mkErr != nil {
		t.Fatal(mkErr)
	}
	defer os.RemoveAll(rh)
	t.Setenv("RUNNER_HOME", rh)
	authorized := false
	authorize := func(context.Context, string, []string, string) (bool, error) { authorized = true; return true, nil }
	server, err := setupCLIWrappersWithAuthorization(brainTurnWire{Tools: []string{"Bash"}, CWD: dir, CliTools: []cliToolWire{{ID: "x", Command: "yard-missing-cli-binary"}}, Env: map[string]map[string]string{"x": {"X_TOKEN": "secret"}}}, nil, authorize, dir)
	if err != nil {
		t.Fatal(err)
	}
	defer server.close()
	if info := server.info["x"]; len(info.Env) != 0 || info.Available {
		t.Fatalf("unavailable binary kept env/availability: %+v", info)
	}
	client, peer := net.Pipe()
	go server.handle(peer)
	_ = json.NewEncoder(client).Encode(cliProxyRequest{ID: "x", Argv: []string{"list"}, CWD: dir})
	var resp cliProxyResponse
	_ = json.NewDecoder(client).Decode(&resp)
	client.Close()
	if resp.Kind != "deny" || authorized {
		t.Fatalf("resp=%+v authorized=%v", resp, authorized)
	}
}
