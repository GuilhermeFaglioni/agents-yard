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
	script := "#!/bin/sh\nprintf '%s\\n' \"$@\" > \"$ARGS_CAPTURE\"\nprintf '%s' \"$PWD\" > \"$CWD_CAPTURE\"\nwhile [ \"$1\" != \"--settings\" ]; do shift; done\nshift\ncp \"$1\" \"$SETTINGS_CAPTURE\"\ncat >/dev/null\nprintf '%s' '" + strings.ReplaceAll(string(fixture), "'", "'\\''") + "'\n"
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
		OrgID:        "org-1",
		RunID:        "run-v7",
		Agent:        brainAgentWire{ID: "12345678-agent", Handle: "helper", Name: "Helper"},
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
		Skills: []skillWire{{
			ID:                   "skill-1",
			Name:                 "Guide",
			WhenToUse:            "Follow this guide when appropriate.",
			InstructionsMarkdown: "# Imported skill\n",
			Files: []skillFileWire{{
				Name:          "refs/intro.md",
				ContentBase64: "YXR0YWNobWVudA==",
			}},
		}},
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
	gotCwd, err := os.ReadFile(cwdFile)
	if err != nil {
		t.Fatal(err)
	}
	resolvedCwd, err := filepath.EvalSymlinks(string(gotCwd))
	if err != nil || resolvedCwd != expectedCwd {
		t.Fatalf("Claude cwd mismatch: %q, %v", gotCwd, err)
	}
	args, err := os.ReadFile(argsFile)
	if err != nil {
		t.Fatal(err)
	}
	argsText := string(args)
	paths := []string{
		filepath.Join(runnerHome, "orgs", "org-1", "workspace"),
		filepath.Join(runnerHome, "orgs", "org-1", "agents", "12345678-agent"),
		teamCwd,
		filepath.Join(runnerHome, "tasks", "0193abcd1234"),
		filepath.Join(runnerHome, "orgs", "org-1", "skills", "skill-1"),
	}
	argsLines := strings.Split(argsText, "\n")
	addDirArg := -1
	for index, line := range argsLines {
		if line == "--add-dir" {
			addDirArg = index
			break
		}
	}
	skillDir := filepath.Join(runnerHome, "orgs", "org-1", "skills", "skill-1")
	for path, want := range map[string]string{
		"SKILL.md":      "# Imported skill\n",
		"refs/intro.md": "attachment",
	} {
		got, err := os.ReadFile(filepath.Join(skillDir, filepath.FromSlash(path)))
		if err != nil || string(got) != want {
			t.Fatalf("unexpected materialized skill file %s: %q, %v", path, got, err)
		}
	}
	if addDirArg < 0 || len(argsLines) < addDirArg+1+len(paths) {
		t.Fatalf("Claude args omit mounted roots: %s", argsText)
	}
	for index, path := range paths {
		if argsLines[addDirArg+1+index] != path {
			t.Fatalf("Claude args mounted root %d is %q, want %q: %s", index, argsLines[addDirArg+1+index], path, argsText)
		}
	}
	settings, err := os.ReadFile(settingsFile)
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
	if contains(config.Sandbox.Filesystem.AllowWrite, skillDir) {
		t.Fatalf("skill folders must stay read-only: %+v", config.Sandbox.Filesystem.AllowWrite)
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
