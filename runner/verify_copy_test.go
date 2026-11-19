package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestCopyVerifyRootsCreatesDisposableWritableCopy(t *testing.T) {
	source := t.TempDir()
	if err := os.WriteFile(filepath.Join(source, "main.go"), []byte("package main"), 0o600); err != nil {
		t.Fatal(err)
	}
	copyRoot, cleanup, err := copyVerifyRoots([]string{source})
	if err != nil {
		t.Fatal(err)
	}
	defer cleanup()
	if _, err := os.Stat(filepath.Join(copyRoot, filepath.Base(source), "main.go")); err != nil {
		t.Fatalf("expected copied file: %v", err)
	}
	if err := os.WriteFile(filepath.Join(copyRoot, filepath.Base(source), "generated.txt"), []byte("ok"), 0o600); err != nil {
		t.Fatalf("copy should be writable: %v", err)
	}
	if _, err := os.Stat(filepath.Join(source, "generated.txt")); !os.IsNotExist(err) {
		t.Fatalf("source root was modified: %v", err)
	}
	if err := cleanup(); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(copyRoot); !os.IsNotExist(err) {
		t.Fatalf("scratch copy was not removed: %v", err)
	}
}

func TestVerifySandboxLimitsWritesAndDisablesUnsandboxedCommands(t *testing.T) {
	runnerHome := t.TempDir()
	t.Setenv("RUNNER_HOME", runnerHome)
	allowed := filepath.Join(t.TempDir(), "verify-copy")
	settingsPath, err := createVerifySandboxSettingsFile("org1", map[string]struct{}{}, allowed)
	if err != nil { t.Fatal(err) }
	defer os.Remove(settingsPath)
	contents, err := os.ReadFile(settingsPath)
	if err != nil { t.Fatal(err) }
	var settings struct {
		Sandbox struct {
			AutoAllowBashIfSandboxed bool `json:"autoAllowBashIfSandboxed"`
			AllowUnsandboxedCommands bool `json:"allowUnsandboxedCommands"`
			Filesystem struct { AllowWrite []string `json:"allowWrite"` } `json:"filesystem"`
		} `json:"sandbox"`
	}
	if err := json.Unmarshal(contents, &settings); err != nil { t.Fatal(err) }
	if !settings.Sandbox.AutoAllowBashIfSandboxed { t.Fatal("sandboxed Bash should run without approval") }
	if settings.Sandbox.AllowUnsandboxedCommands { t.Fatal("unsandboxed commands must be denied") }
	if len(settings.Sandbox.Filesystem.AllowWrite) != 1 || settings.Sandbox.Filesystem.AllowWrite[0] != allowed {
		t.Fatalf("unexpected writable paths: %#v", settings.Sandbox.Filesystem.AllowWrite)
	}
}
