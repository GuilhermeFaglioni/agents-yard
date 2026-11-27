package main

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestCopyVerifyRootsCreatesDisposableWritableCopy(t *testing.T) {
	runnerHome := t.TempDir()
	teamRoot := filepath.Join(runnerHome, "orgs", "org1", "teams", "team1")
	taskRoot := filepath.Join(runnerHome, "tasks", "012345abcdef")
	if err := os.MkdirAll(teamRoot, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(taskRoot, 0700); err != nil {
		t.Fatal(err)
	}
	script := filepath.Join(teamRoot, "verify.sh")
	if err := os.WriteFile(script, []byte("#!/bin/sh\nexit 0\n"), 0750); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(taskRoot, "criteria.md"), []byte("criterion"), 0600); err != nil {
		t.Fatal(err)
	}
	copyRoot, cleanup, err := copyVerifyRoots(runnerHome, []string{"orgs/org1/teams/team1", "tasks/012345abcdef"})
	if err != nil {
		t.Fatal(err)
	}
	defer cleanup()
	copyScript := filepath.Join(copyRoot, "orgs", "org1", "teams", "team1", "verify.sh")
	if _, err := os.Stat(copyScript); err != nil {
		t.Fatalf("expected copied file: %v", err)
	}
	if info, err := os.Stat(copyScript); err != nil || info.Mode().Perm()&0100 == 0 {
		t.Fatalf("verify copy must preserve executable bits: %v, %v", info, err)
	}
	if err := os.WriteFile(filepath.Join(copyRoot, "orgs", "org1", "teams", "team1", "generated.txt"), []byte("ok"), 0600); err != nil {
		t.Fatalf("copy should be writable: %v", err)
	}
	if _, err := os.Stat(filepath.Join(teamRoot, "generated.txt")); !os.IsNotExist(err) {
		t.Fatalf("source root was modified: %v", err)
	}
	if _, err := os.Stat(filepath.Join(taskRoot, "criteria.md")); err != nil {
		t.Fatalf("task root source should remain intact: %v", err)
	}
	copyTeamRoot := filepath.Join(copyRoot, "orgs", "org1", "teams", "team1")
	for _, path := range []string{copyTeamRoot, copyRoot} {
		if err := os.Chmod(path, 0000); err != nil {
			t.Fatal(err)
		}
	}
	if err := cleanup(); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(copyRoot); !os.IsNotExist(err) {
		t.Fatalf("scratch copy was not removed: %v", err)
	}
}

func TestCopyVerifyRootsCreatesEmptyCopyForMissingTaskScratch(t *testing.T) {
	runnerHome := t.TempDir()
	copyRoot, cleanup, err := copyVerifyRoots(runnerHome, []string{"tasks/012345abcdef"})
	if err != nil {
		t.Fatal(err)
	}
	defer cleanup()
	if info, err := os.Stat(filepath.Join(copyRoot, "tasks", "012345abcdef")); err != nil || !info.IsDir() {
		t.Fatalf("missing task scratch should be represented by an empty copy: %v, %v", info, err)
	}
}

func TestVerifyRootsRejectOutsidePathsAndSymlinks(t *testing.T) {
	if err := validateVerifyRoot("org1", "tasks/01a21770-d7b"); err != nil {
		t.Fatalf("uuid task root prefix rejected: %v", err)
	}
	if err := validateVerifyRoot("org1", "orgs/org1/teams/team1/worktrees/012345abcdef"); err != nil {
		t.Fatalf("dev worktree verify root should be accepted: %v", err)
	}
	for _, root := range []string{
		"../outside",
		"orgs/org2/agents/agent-12345678",
		"orgs/org1/workspace",
		"tasks/../../outside",
		"tasks/012345abcdefx",
	} {
		if err := validateVerifyRoot("org1", root); err == nil {
			t.Errorf("verify root %q should be rejected", root)
		}
	}

	runnerHome := t.TempDir()
	outside := t.TempDir()
	if err := os.MkdirAll(filepath.Join(runnerHome, "orgs", "org1", "teams"), 0700); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(runnerHome, "orgs", "org1", "teams", "team1")
	if err := os.Symlink(outside, link); err != nil {
		t.Fatal(err)
	}
	if _, _, err := copyVerifyRoots(runnerHome, []string{"orgs/org1/teams/team1"}); err == nil {
		t.Fatal("symlinked verify root should be rejected")
	}
}

func TestCopyVerifyRootsSkipsVersionedSymlinks(t *testing.T) {
	runnerHome := t.TempDir()
	root := filepath.Join(runnerHome, "orgs", "org1", "teams", "team1", "worktrees", "012345abcdef")
	if err := os.MkdirAll(root, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "tracked.txt"), []byte("ok"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink("../../../../../../outside", filepath.Join(root, "tracked-link")); err != nil {
		t.Fatal(err)
	}
	copyRoot, cleanup, err := copyVerifyRoots(runnerHome, []string{"orgs/org1/teams/team1/worktrees/012345abcdef"})
	if err != nil {
		t.Fatalf("versioned symlink should be ignored: %v", err)
	}
	defer cleanup()
	if _, err := os.Stat(filepath.Join(copyRoot, "orgs", "org1", "teams", "team1", "worktrees", "012345abcdef", "tracked-link")); !os.IsNotExist(err) {
		t.Fatalf("symlink should not be copied: %v", err)
	}
}

func TestVerifySandboxLimitsWritesAndDisablesUnsandboxedCommands(t *testing.T) {
	runnerHome := t.TempDir()
	t.Setenv("RUNNER_HOME", runnerHome)
	allowed := filepath.Join(t.TempDir(), "verify-copy")
	settingsPath, err := createVerifySandboxSettingsFile("org1", allowed)
	if err != nil {
		t.Fatal(err)
	}
	defer os.Remove(settingsPath)
	contents, err := os.ReadFile(settingsPath)
	if err != nil {
		t.Fatal(err)
	}
	var settings struct {
		Sandbox struct {
			AutoAllowBashIfSandboxed bool `json:"autoAllowBashIfSandboxed"`
			AllowUnsandboxedCommands bool `json:"allowUnsandboxedCommands"`
			Filesystem               struct {
				AllowWrite []string `json:"allowWrite"`
			} `json:"filesystem"`
		} `json:"sandbox"`
	}
	if err := json.Unmarshal(contents, &settings); err != nil {
		t.Fatal(err)
	}
	if settings.Sandbox.AutoAllowBashIfSandboxed {
		t.Fatal("sandboxed Bash must pass through approval")
	}
	if settings.Sandbox.AllowUnsandboxedCommands {
		t.Fatal("unsandboxed commands must be denied")
	}
	if len(settings.Sandbox.Filesystem.AllowWrite) != 1 || settings.Sandbox.Filesystem.AllowWrite[0] != allowed {
		t.Fatalf("unexpected writable paths: %#v", settings.Sandbox.Filesystem.AllowWrite)
	}
}

func TestVerifyRunUsesOnlyDisposableRootsAndCleansThem(t *testing.T) {
	base := t.TempDir()
	runnerHome := filepath.Join(base, "runner-home")
	home := filepath.Join(base, "home")
	teamRoot := filepath.Join(runnerHome, "orgs", "org1", "teams", "team1")
	taskRoot := filepath.Join(runnerHome, "tasks", "012345abcdef")
	if err := os.MkdirAll(teamRoot, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(taskRoot, 0700); err != nil {
		t.Fatal(err)
	}
	skillRoot := filepath.Join(runnerHome, "orgs", "org1", "skills", "not-mounted")
	if err := os.MkdirAll(skillRoot, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(skillRoot, "SKILL.md"), []byte("keep"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(teamRoot, "verify.sh"), []byte("#!/bin/sh\nexit 0\n"), 0750); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(taskRoot, "criteria.md"), []byte("must pass"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(teamRoot, 0750); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(taskRoot, 0750); err != nil {
		t.Fatal(err)
	}
	fixture, err := os.ReadFile(filepath.Join("testdata", "claude-2.1.323-success.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	argsFile := filepath.Join(base, "args")
	cwdFile := filepath.Join(base, "cwd")
	tmpFile := filepath.Join(base, "tmp")
	settingsFile := filepath.Join(base, "settings")
	stdinFile := filepath.Join(base, "stdin")
	fake := filepath.Join(base, "claude")
	script := "#!/bin/sh\nprintf '%s\\n' \"$@\" > \"$ARGS_CAPTURE\"\npwd -P > \"$CWD_CAPTURE\"\nprintf '%s' \"$TMPDIR\" > \"$TMP_CAPTURE\"\ncat > \"$STDIN_CAPTURE\"\nprevious=''\nfor arg in \"$@\"; do if [ \"$previous\" = '--settings' ]; then cp \"$arg\" \"$SETTINGS_CAPTURE\"; fi; previous=\"$arg\"; done\nprintf '%s' '" + strings.ReplaceAll(string(fixture), "'", "'\\''") + "'\n"
	if err := os.WriteFile(fake, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLAUDE_BIN", fake)
	t.Setenv("HOME", home)
	t.Setenv("RUNNER_HOME", runnerHome)
	t.Setenv("ARGS_CAPTURE", argsFile)
	t.Setenv("CWD_CAPTURE", cwdFile)
	t.Setenv("TMP_CAPTURE", tmpFile)
	t.Setenv("SETTINGS_CAPTURE", settingsFile)
	t.Setenv("STDIN_CAPTURE", stdinFile)
	prompt := "Check " + filepath.Join(runnerHome, "orgs", "org1", "teams", "team1") + " and tasks/012345abcdef."
	result := runTurn(context.Background(), brainTurnWire{
		OrgID: "org1", RunID: "verify-run", Agent: brainAgentWire{ID: "verifier-12345678", Handle: "helper", Name: "Helper"},
		SystemPrompt: "verify system", Prompt: prompt, CWD: "orgs/org1/agents/verifier-12345678",
		AddDirs: []string{"orgs/org1/agents/verifier-12345678", "orgs/org1/teams/team1", "tasks/012345abcdef"},
		Verify:  true, VerifyRoots: []string{"orgs/org1/teams/team1", "tasks/012345abcdef"},
		Tools: []string{"Read", "Glob", "Grep", "Bash"},
	}, func(brainEvent) error { return nil })
	if !result.OK {
		t.Fatalf("verify turn failed: %+v", result.Error)
	}
	cwd, err := os.ReadFile(cwdFile)
	if err != nil {
		t.Fatal(err)
	}
	args, err := os.ReadFile(argsFile)
	if err != nil {
		t.Fatal(err)
	}
	argsText := string(args)
	argsLines := strings.Split(argsText, "\n")
	addDirIndex := -1
	for index, arg := range argsLines {
		if arg == "--add-dir" {
			addDirIndex = index
			break
		}
	}
	if addDirIndex < 0 || addDirIndex+1 >= len(argsLines) {
		t.Fatalf("verify invocation did not mount its disposable copy: %s", argsText)
	}
	copyRoot := argsLines[addDirIndex+1]
	if !strings.Contains(argsText, "--permission-mode\ndontAsk\n") || !strings.Contains(argsText, "Read,Glob,Grep,Bash") {
		t.Fatalf("verify invocation did not use isolated Bash mode; args=%s", argsText)
	}
	if filepath.Base(strings.TrimSpace(string(cwd))) != filepath.Base(copyRoot) {
		t.Fatalf("Claude cwd is outside its disposable copy: cwd=%q copyRoot=%q", cwd, copyRoot)
	}
	if _, err := os.Stat(copyRoot); !os.IsNotExist(err) {
		t.Fatalf("temporary verify copy should be cleaned after the turn: %v", err)
	}
	tmp, err := os.ReadFile(tmpFile)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(string(tmp), copyRoot+string(filepath.Separator)) {
		t.Fatalf("TMPDIR is outside the verify copy: %q", tmp)
	}
	settings, err := os.ReadFile(settingsFile)
	if err != nil {
		t.Fatal(err)
	}
	var config struct {
		Sandbox struct {
			AllowUnsandboxedCommands bool `json:"allowUnsandboxedCommands"`
			Filesystem               struct {
				AllowWrite []string `json:"allowWrite"`
			} `json:"filesystem"`
		} `json:"sandbox"`
	}
	if err := json.Unmarshal(settings, &config); err != nil {
		t.Fatal(err)
	}
	if config.Sandbox.AllowUnsandboxedCommands || len(config.Sandbox.Filesystem.AllowWrite) != 1 || config.Sandbox.Filesystem.AllowWrite[0] != copyRoot {
		t.Fatalf("verify sandbox must confine writes to the disposable copy: %+v", config.Sandbox)
	}
	stdin, err := os.ReadFile(stdinFile)
	if err != nil {
		t.Fatal(err)
	}
	teamCopy := filepath.Join(copyRoot, "orgs", "org1", "teams", "team1")
	taskCopy := filepath.Join(copyRoot, "tasks", "012345abcdef")
	if strings.Contains(string(stdin), runnerHome) || strings.Count(string(stdin), teamCopy) != 1 || strings.Count(string(stdin), taskCopy) != 1 {
		t.Fatalf("verify prompt was not rewritten to disposable roots: %s", stdin)
	}
	if _, err := os.Stat(filepath.Join(teamRoot, "verify.sh")); err != nil {
		t.Fatalf("source team root was changed or removed: %v", err)
	}
	if info, err := os.Stat(teamRoot); err != nil || info.Mode().Perm() != 0750 {
		t.Fatalf("source team permissions changed during verification: %v, %v", info, err)
	}
	if _, err := os.Stat(filepath.Join(skillRoot, "SKILL.md")); err != nil {
		t.Fatalf("verification pruned persistent skills: %v", err)
	}
}
