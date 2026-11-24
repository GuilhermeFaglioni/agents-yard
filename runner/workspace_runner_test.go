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
	skillCapture := filepath.Join(base, "skill-visible")
	promptCapture := filepath.Join(base, "prompt")
	fixture, err := os.ReadFile(filepath.Join("testdata", "claude-2.1.323-success.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	fake := filepath.Join(base, "claude")
	script := "#!/bin/sh\nprintf '%s\\n' \"$@\" > \"$ARGS_CAPTURE\"\nprintf '%s' \"$PWD\" > \"$CWD_CAPTURE\"\nskill_seen=none\nfor candidate in \"$PWD\" \"$@\"; do if [ -f \"$candidate/.claude/skills/skill-1/SKILL.md\" ]; then skill_seen=skill-1; fi; done\nprintf '%s' \"$skill_seen\" > \"$SKILL_CAPTURE\"\nwhile [ \"$1\" != \"--settings\" ]; do shift; done\nshift\ncp \"$1\" \"$SETTINGS_CAPTURE\"\ncat > \"$PROMPT_CAPTURE\"\nprintf '%s' '" + strings.ReplaceAll(string(fixture), "'", "'\\''") + "'\n"
	if err := os.WriteFile(fake, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLAUDE_BIN", fake)
	t.Setenv("HOME", home)
	t.Setenv("RUNNER_HOME", runnerHome)
	t.Setenv("ARGS_CAPTURE", argsFile)
	t.Setenv("CWD_CAPTURE", cwdFile)
	t.Setenv("SETTINGS_CAPTURE", settingsFile)
	t.Setenv("SKILL_CAPTURE", skillCapture)
	t.Setenv("PROMPT_CAPTURE", promptCapture)

	turn := brainTurnWire{
		OrgID:        "org-1",
		RunID:        "run-v7",
		Agent:        brainAgentWire{ID: "12345678-agent", Handle: "helper", Name: "Helper"},
		SessionKey:   "agent:task",
		SystemPrompt: "stable",
		Prompt:       "read .claude/skills/skill-1/SKILL.md",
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
			ID:        "skill-1",
			Name:      "Guide",
			WhenToUse: "Follow this guide when appropriate.",
			Files: []skillFileWire{
				{Path: "SKILL.md", Content: "# Imported skill\n"},
				{Path: "refs/intro.md", Content: "attachment"},
			},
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
	if strings.Contains(argsText, "--disable-slash-commands") {
		t.Fatal("Claude Code skills are disabled in the runner arguments")
	}
	paths := []string{
		filepath.Join(runnerHome, "orgs", "org-1", "workspace"),
		filepath.Join(runnerHome, "orgs", "org-1", "agents", "12345678-agent"),
		teamCwd,
		filepath.Join(runnerHome, "tasks", "0193abcd1234"),
	}
	argsLines := strings.Split(argsText, "\n")
	addDirArg := -1
	for index, line := range argsLines {
		if line == "--add-dir" {
			addDirArg = index
			break
		}
	}
	skillDir := filepath.Join(teamCwd, ".claude", "skills", "skill-1")
	if _, err := os.Stat(skillDir); !os.IsNotExist(err) {
		t.Fatalf("temporary skill was not removed after turn: %v", err)
	}
	if addDirArg < 0 || len(argsLines) < addDirArg+1+len(paths) {
		t.Fatalf("Claude args omit mounted roots: %s", argsText)
	}
	for index, path := range paths {
		if argsLines[addDirArg+1+index] != path {
			t.Fatalf("Claude args mounted root %d is %q, want %q: %s", index, argsLines[addDirArg+1+index], path, argsText)
		}
	}
	turnSkillsRoot := argsLines[addDirArg+1+len(paths)]
	if !strings.Contains(turnSkillsRoot, filepath.Join("run", "t-")) {
		t.Fatalf("private turn skills directory is not mounted with --add-dir: %q", turnSkillsRoot)
	}
	if got, err := os.ReadFile(skillCapture); err != nil || string(got) != "skill-1" {
		t.Fatalf("Claude CLI could not discover the skill under the --add-dir root: %q, %v", got, err)
	}
	prompt, err := os.ReadFile(promptCapture)
	if err != nil || !strings.Contains(string(prompt), filepath.Join(turnSkillsRoot, ".claude", "skills", "skill-1", "SKILL.md")) {
		t.Fatalf("skill prompt path was not rewritten into the private turn directory: %q, %v", prompt, err)
	}
	settings, err := os.ReadFile(settingsFile)
	if err != nil {
		t.Fatal(err)
	}
	var config struct {
		Sandbox struct {
			Filesystem struct {
				AllowWrite []string `json:"allowWrite"`
				AllowRead  []string `json:"allowRead"`
				DenyWrite  []string `json:"denyWrite"`
			} `json:"filesystem"`
		} `json:"sandbox"`
	}
	if err := json.Unmarshal(settings, &config); err != nil {
		t.Fatal(err)
	}
	if !contains(config.Sandbox.Filesystem.AllowWrite, teamCwd) || !contains(config.Sandbox.Filesystem.AllowWrite, filepath.Join(runnerHome, "orgs", "org-1", "workspace")) {
		t.Fatalf("mounted writable roots were not granted: %+v", config.Sandbox.Filesystem.AllowWrite)
	}
	if !contains(config.Sandbox.Filesystem.AllowRead, turnSkillsRoot) || !contains(config.Sandbox.Filesystem.DenyWrite, turnSkillsRoot) {
		t.Fatalf("private skills directory must be readable and read-only: %+v", config.Sandbox.Filesystem)
	}
	if contains(config.Sandbox.Filesystem.AllowWrite, turnSkillsRoot) {
		t.Fatalf("private skills directory must not be granted write access: %+v", config.Sandbox.Filesystem.AllowWrite)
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
