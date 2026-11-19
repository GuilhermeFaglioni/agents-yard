package main

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestV7TurnUsesOrganizationCwdAndOnlyMountedRootsAreWritable(t *testing.T) {
	base := t.TempDir()
	home := filepath.Join(base, "home")
	runnerHome := filepath.Join(base, "runner")
	argsFile := filepath.Join(base, "args")
	cwdFile := filepath.Join(base, "cwd")
	settingsFile := filepath.Join(base, "settings")
	fixture, err := os.ReadFile(filepath.Join("testdata", "claude-2.1.323-success.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	fake := filepath.Join(base, "claude")
	script := "#!/bin/sh\nprintf '%s\\n' \"$@\" > \"$ARGS_CAPTURE\"\nprintf '%s' \"$PWD\" > \"$CWD_CAPTURE\"\ncat >/dev/null\nprintf '%s' '" + strings.ReplaceAll(string(fixture), "'", "'\\''") + "'\n"
	if err := os.WriteFile(fake, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLAUDE_BIN", fake)
	t.Setenv("HOME", home)
	t.Setenv("RUNNER_HOME", runnerHome)
	t.Setenv("ARGS_CAPTURE", argsFile)
	t.Setenv("CWD_CAPTURE", cwdFile)
	t.Setenv("SETTINGS_CAPTURE", settingsFile)

	turn := brainTurnWire{
		OrgID: "org-1",
		RunID: "run-v7",
		Agent: brainAgentWire{ID: "12345678-agent", Handle: "helper", Name: "Helper"},
		SessionKey:   "agent:task",
		SystemPrompt: "stable",
		Prompt:       "read the workspace",
		ToolToken:    "tool-token",
		CWD:          "orgs/org-1/teams/team-1",
		Tools:        []string{"Read", "Write"},
		AddDirs: []string{
			"orgs/org-1/workspace",
			"orgs/org-1/agents/12345678-agent",
			"orgs/org-1/teams/team-1",
			"tasks/0193abcd1234",
		},
	}
	result := runTurnWithTimeout(context.Background(), turn, func(brainEvent) error { return nil }, time.Second)
	if !result.OK {
		t.Fatalf("v7 turn failed: %+v", result.Error)
	}

	teamCwd := filepath.Join(runnerHome, "orgs", "org-1", "teams", "team-1")
	expectedCwd, err := filepath.EvalSymlinks(teamCwd)
	if err != nil {
		t.Fatal(err)
	}
	if got, err := os.ReadFile(cwdFile); err != nil || string(got) != expectedCwd {
		t.Fatalf("Claude cwd mismatch: %q, %v", got, err)
	}
	args, err := os.ReadFile(argsFile)
	if err != nil {
		t.Fatal(err)
	}
	argsText := string(args)
	for _, path := range []string{
		filepath.Join(runnerHome, "orgs", "org-1", "workspace"),
		filepath.Join(runnerHome, "orgs", "org-1", "agents", "12345678-agent"),
		teamCwd,
		filepath.Join(runnerHome, "tasks", "0193abcd1234"),
	} {
		resolved, err := filepath.EvalSymlinks(path)
		if err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(argsText, "--add-dir\n"+resolved) {
			t.Fatalf("Claude args omit mounted root %q: %s", resolved, argsText)
		}
	}
	settingsPath := ""
	for _, line := range strings.Split(argsText, "\n") {
		if strings.HasSuffix(line, ".json") && strings.Contains(line, "agents-yard-sandbox-") {
			settingsPath = line
		}
	}
	if settingsPath == "" {
		t.Fatalf("could not find sandbox settings path in args: %s", argsText)
	}
	settings, err := os.ReadFile(settingsPath)
	if err != nil {
		t.Fatal(err)
	}
	var config struct {
		Sandbox struct {
			Filesystem struct {
				AllowWrite []string `json:"allowWrite"`
			} `json:"filesystem"`
		} `json:"sandbox"`
	}
	if err := json.Unmarshal(settings, &config); err != nil {
		t.Fatal(err)
	}
	if !contains(config.Sandbox.Filesystem.AllowWrite, teamCwd) || !contains(config.Sandbox.Filesystem.AllowWrite, filepath.Join(runnerHome, "orgs", "org-1", "workspace")) {
		t.Fatalf("mounted writable roots were not granted: %+v", config.Sandbox.Filesystem.AllowWrite)
	}
}

func contains(values []string, want string) bool {
	for _, value := range values {
		if value == want {
			return true
		}
	}
	return false
}
