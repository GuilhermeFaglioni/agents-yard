package main

import (
	"context"
	"encoding/json"
	"os"
	"os/exec"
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
	skillCapture := filepath.Join(base, "skill-read-by-prompt")
	promptCapture := filepath.Join(base, "prompt")
	fixture, err := os.ReadFile(filepath.Join("testdata", "claude-2.1.323-success.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	fake := filepath.Join(base, "claude")
	script := "#!/bin/sh\nprintf '%s\\n' \"$@\" > \"$ARGS_CAPTURE\"\nprintf '%s' \"$PWD\" > \"$CWD_CAPTURE\"\nprevious=''\nfor arg in \"$@\"; do\n  if [ \"$previous\" = '--settings' ]; then cp \"$arg\" \"$SETTINGS_CAPTURE\"; fi\n  if [ \"$previous\" = '--append-system-prompt-file' ]; then cp \"$arg\" \"$PROMPT_CAPTURE\"; fi\n  previous=\"$arg\"\ndone\nskill_path=$(sed -n 's/^Read this skill: //p' \"$PROMPT_CAPTURE\")\nif [ -f \"$skill_path\" ]; then cat \"$skill_path\" > \"$SKILL_CAPTURE\"; fi\ncat >/dev/null\nprintf '%s' '" + strings.ReplaceAll(string(fixture), "'", "'\\''") + "'\n"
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
		SystemPrompt: "Read this skill: .claude/skills/skill-1/SKILL.md",
		Prompt:       "read the selected skill",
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
	teamCwd := filepath.Join(runnerHome, "orgs", "org-1", "teams", "team-1")
	projectSkill := filepath.Join(teamCwd, ".claude", "skills", "project-guide", "SKILL.md")
	if err := os.MkdirAll(filepath.Dir(projectSkill), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(projectSkill, []byte("tracked team skill\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := exec.Command("git", "-C", teamCwd, "init").Run(); err != nil {
		t.Fatal(err)
	}
	if err := exec.Command("git", "-C", teamCwd, "add", ".claude/skills/project-guide/SKILL.md").Run(); err != nil {
		t.Fatal(err)
	}
	result := runTurnWithTimeout(context.Background(), turn, func(brainEvent) error { return nil }, time.Second)
	if !result.OK {
		t.Fatalf("v7 turn failed: %+v", result.Error)
	}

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
	if !strings.Contains(argsText, "--disable-slash-commands") {
		t.Fatal("Claude slash commands must stay disabled; skills are read from the system prompt")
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
	if got, err := os.ReadFile(projectSkill); err != nil || string(got) != "tracked team skill\n" {
		t.Fatalf("tracked team skill was removed or changed by the turn: %q, %v", got, err)
	}
	if addDirArg < 0 || len(argsLines) < addDirArg+1+len(paths) {
		t.Fatalf("Claude args omit mounted roots: %s", argsText)
	}
	for index, path := range paths {
		if argsLines[addDirArg+1+index] != path {
			t.Fatalf("Claude args mounted root %d is %q, want %q: %s", index, argsLines[addDirArg+1+index], path, argsText)
		}
	}
	if got, err := os.ReadFile(skillCapture); err != nil || string(got) != "# Imported skill\n" {
		t.Fatalf("Read path in the system prompt did not resolve to the skill: %q, %v", got, err)
	}
	prompt, err := os.ReadFile(promptCapture)
	if err != nil {
		t.Fatalf("could not read appended system prompt: %v", err)
	}
	promptText := string(prompt)
	skillFileSuffix := filepath.Join(".claude", "skills", "skill-1", "SKILL.md")
	skillPath := strings.TrimSpace(strings.TrimPrefix(promptText, "Read this skill: "))
	if strings.TrimPrefix(promptText, "Read this skill: ") == promptText || !strings.HasSuffix(skillPath, skillFileSuffix) {
		t.Fatalf("skill path was not rewritten into the stable session directory: %q, %v", prompt, err)
	}
	turnSkillsRoot := filepath.Clean(strings.TrimSuffix(skillPath, skillFileSuffix))
	resolvedRunnerHome, err := filepath.EvalSymlinks(runnerHome)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(turnSkillsRoot, filepath.Join(resolvedRunnerHome, "run", "skills", "org-1", "12345678-agent", "session-")) {
		t.Fatalf("skill path is not scoped to this agent session: %q", turnSkillsRoot)
	}
	if len(argsLines) <= addDirArg+1+len(paths) || argsLines[addDirArg+1+len(paths)] != turnSkillsRoot {
		t.Fatalf("Claude args must add the private skills root for reading: %s", argsText)
	}
	if len(argsLines) > addDirArg+2+len(paths) && argsLines[addDirArg+2+len(paths)] != "--settings" {
		t.Fatalf("unexpected argument after mounted skill root: %q", argsLines[addDirArg+2+len(paths)])
	}
	settings, err := os.ReadFile(settingsFile)
	if err != nil {
		t.Fatal(err)
	}
	var config struct {
		Sandbox struct {
			Filesystem struct {
				DenyRead   []string `json:"denyRead"`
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
	if !contains(config.Sandbox.Filesystem.DenyRead, filepath.Join(resolvedRunnerHome, "run")) {
		t.Fatalf("runner run directory must be unreadable by default: %+v", config.Sandbox.Filesystem.DenyRead)
	}
	for _, allowed := range config.Sandbox.Filesystem.AllowRead {
		if strings.HasPrefix(allowed, filepath.Join(resolvedRunnerHome, "run")+string(filepath.Separator)) && allowed != turnSkillsRoot {
			t.Fatalf("sandbox granted another session's private skills path: %q", allowed)
		}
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
