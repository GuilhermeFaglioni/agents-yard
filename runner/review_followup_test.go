package main

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"
)

func TestResumedSessionRebuildsSkillAtStablePromptPath(t *testing.T) {
	fixture, err := os.ReadFile(filepath.Join("testdata", "claude-2.1.323-success.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	base := t.TempDir()
	runnerHome := filepath.Join(base, "runner-home")
	fake := filepath.Join(base, "claude")
	script := "#!/bin/sh\n" +
		"printf '%s\\n' \"$@\" > \"$ARGS_CAPTURE\"\n" +
		"previous=''\n" +
		"for arg in \"$@\"; do\n" +
		"  if [ \"$previous\" = '--append-system-prompt-file' ]; then cp \"$arg\" \"$PROMPT_CAPTURE\"; fi\n" +
		"  previous=\"$arg\"\n" +
		"done\n" +
		"find \"$RUNNER_HOME/run/skills\" -type f -path '*/.claude/skills/skill-resume/SKILL.md' -print > \"$SKILL_PATH_CAPTURE\"\n" +
		"skill_path=$(cat \"$SKILL_PATH_CAPTURE\")\nif [ -f \"$skill_path\" ]; then cat \"$skill_path\" > \"$SKILL_CONTENT_CAPTURE\"; fi\n" +
		"cat >/dev/null\n" +
		"printf '%s' '" + strings.ReplaceAll(string(fixture), "'", "'\\''") + "'\n"
	if err := os.WriteFile(fake, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLAUDE_BIN", fake)
	t.Setenv("RUNNER_HOME", runnerHome)
	resumeID := "00000000-0000-4000-8000-000000000123"
	var skillPaths []string
	var systemPrompts []string
	var turnArgs [][]string
	for turnNumber := 1; turnNumber <= 2; turnNumber++ {
		promptFile := filepath.Join(base, "prompt-"+strconv.Itoa(turnNumber))
		pathFile := filepath.Join(base, "skill-path-"+strconv.Itoa(turnNumber))
		contentFile := filepath.Join(base, "skill-content-"+strconv.Itoa(turnNumber))
		argsFile := filepath.Join(base, "args-"+strconv.Itoa(turnNumber))
		t.Setenv("PROMPT_CAPTURE", promptFile)
		t.Setenv("SKILL_PATH_CAPTURE", pathFile)
		t.Setenv("SKILL_CONTENT_CAPTURE", contentFile)
		t.Setenv("ARGS_CAPTURE", argsFile)
		turn := brainTurnWire{
			OrgID: "org-1", RunID: "run-resume", SessionKey: "agent-12345678:channel-1",
			Agent:        brainAgentWire{ID: "agent-12345678", Handle: "helper", Name: "Helper"},
			CWD:          "orgs/org-1/agents/agent-12345678",
			SystemPrompt: "Read this skill: .claude/skills/skill-resume/SKILL.md",
			Prompt:       "Continue the task.",
			Skills:       []skillWire{{ID: "skill-resume", Name: "Resume guide", Files: []skillFileWire{{Path: "SKILL.md", Content: "# Resume guide\n"}}}},
		}
		if turnNumber == 2 {
			turn.ResumeSessionID = &resumeID
		}
		result := runTurnWithTimeout(context.Background(), turn, func(brainEvent) error { return nil }, 2*time.Second)
		if !result.OK {
			t.Fatalf("turn %d failed: %+v", turnNumber, result.Error)
		}
		gotPath, err := os.ReadFile(pathFile)
		if err != nil {
			t.Fatal(err)
		}
		paths := strings.Fields(string(gotPath))
		if len(paths) != 1 {
			t.Fatalf("turn %d should expose one materialized skill at its prompt path, found %q", turnNumber, paths)
		}
		skillPaths = append(skillPaths, paths[0])
		if contents, err := os.ReadFile(contentFile); err != nil || string(contents) != "# Resume guide\n" {
			t.Fatalf("turn %d skill contents = %q, err = %v", turnNumber, contents, err)
		}
		prompt, err := os.ReadFile(promptFile)
		if err != nil || !strings.Contains(string(prompt), paths[0]) {
			t.Fatalf("turn %d system prompt does not name its readable skill path: %q, %v", turnNumber, prompt, err)
		}
		systemPrompts = append(systemPrompts, string(prompt))
		args, err := os.ReadFile(argsFile)
		if err != nil {
			t.Fatal(err)
		}
		turnArgs = append(turnArgs, strings.Fields(string(args)))
	}
	if skillPaths[0] != skillPaths[1] {
		t.Fatalf("resumed session skill path changed: %q then %q", skillPaths[0], skillPaths[1])
	}
	if systemPrompts[0] != systemPrompts[1] {
		t.Fatalf("resumed session system prompt changed between turns: %q then %q", systemPrompts[0], systemPrompts[1])
	}
	if slices.Contains(turnArgs[0], "--resume") {
		t.Fatalf("turn 1 unexpectedly resumed a session: %q", turnArgs[0])
	}
	resumeIndex := slices.Index(turnArgs[1], "--resume")
	if resumeIndex < 0 || resumeIndex+1 >= len(turnArgs[1]) || turnArgs[1][resumeIndex+1] != resumeID {
		t.Fatalf("turn 2 must resume session %q, got args %q", resumeID, turnArgs[1])
	}
}

func TestRunnerStartupSweepsCrashLeftoversOnlyWhileHomeLockHeld(t *testing.T) {
	runnerHome := t.TempDir()
	codexStarted := filepath.Join(runnerHome, "codex-started")
	codexRelease := filepath.Join(runnerHome, "codex-release")
	codexBin := filepath.Join(runnerHome, "codex")
	codexScript := "#!/bin/sh\ntouch " + strconv.Quote(codexStarted) + "\nwhile [ ! -e " + strconv.Quote(codexRelease) + " ]; do sleep 0.01; done\necho 'codex 0.179.0'\n"
	if err := os.WriteFile(codexBin, []byte(codexScript), 0700); err != nil {
		t.Fatal(err)
	}
	runRoot := filepath.Join(runnerHome, "run")
	for _, name := range []string{"t-crashed-runner", "t-crashed-cli-wrapper"} {
		if err := os.MkdirAll(filepath.Join(runRoot, name), 0700); err != nil {
			t.Fatal(err)
		}
	}
	crashedSkill := filepath.Join(runRoot, "t-crashed-runner", ".claude", "skills", "crashed-skill")
	if err := os.MkdirAll(crashedSkill, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(crashedSkill, "SKILL.md"), []byte("stale"), 0400); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(crashedSkill, 0500); err != nil {
		t.Fatal(err)
	}
	staleSessionSkills := filepath.Join(runRoot, "skills", "org-1", "agent-1", "session-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")
	if err := os.MkdirAll(filepath.Join(staleSessionSkills, ".claude", "skills", "stale-skill"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(staleSessionSkills, ".claude", "skills", "stale-skill", "SKILL.md"), []byte("stale"), 0600); err != nil {
		t.Fatal(err)
	}
	start := func() *exec.Cmd {
		cmd := exec.Command(os.Args[0], "-test.run=^TestRunnerStartupHelperProcess$")
		cmd.Env = append(os.Environ(),
			"TEST_RUNNER_STARTUP_HELPER=1",
			"RUNNER_HOME="+runnerHome,
			"RUNNER_TOKEN=test-token",
			"RUNNER_URL=ws://127.0.0.1:1/api/runner",
			"CLAUDE_BIN="+filepath.Join(runnerHome, "missing-claude"),
			"CODEX_BIN="+codexBin,
		)
		return cmd
	}
	first := start()
	if err := first.Start(); err != nil {
		t.Fatal(err)
	}
	firstStopped := false
	defer func() {
		if !firstStopped {
			_ = first.Process.Kill()
			_ = first.Wait()
		}
	}()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		_, runnerErr := os.Lstat(filepath.Join(runRoot, "t-crashed-runner"))
		_, wrapperErr := os.Lstat(filepath.Join(runRoot, "t-crashed-cli-wrapper"))
		_, skillsErr := os.Lstat(staleSessionSkills) // a limpeza das três pastas não é atômica: espera as três
		if os.IsNotExist(runnerErr) && os.IsNotExist(wrapperErr) && os.IsNotExist(skillsErr) {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	for _, name := range []string{"t-crashed-runner", "t-crashed-cli-wrapper"} {
		if _, err := os.Lstat(filepath.Join(runRoot, name)); !os.IsNotExist(err) {
			t.Fatalf("startup left crashed turn directory %q behind: %v", name, err)
		}
	}
	if _, err := os.Lstat(staleSessionSkills); !os.IsNotExist(err) {
		t.Fatalf("startup left a crashed session skills directory behind: %v", err)
	}
	deadline = time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if _, err := os.Stat(codexStarted); err == nil {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if _, err := os.Stat(codexStarted); err != nil {
		t.Fatalf("A3: Codex version detection did not start: %v", err)
	}

	liveLeftover := filepath.Join(runRoot, "t-created-while-running")
	if err := os.Mkdir(liveLeftover, 0700); err != nil {
		t.Fatal(err)
	}
	second := start()
	if err := second.Start(); err != nil {
		t.Fatal(err)
	}
	secondDone := make(chan error, 1)
	go func() { secondDone <- second.Wait() }()
	select {
	case err := <-secondDone:
		if err == nil {
			t.Fatal("a second runner started on the same RUNNER_HOME")
		}
	case <-time.After(5 * time.Second):
		_ = second.Process.Kill()
		_ = second.Wait()
		t.Fatal("second runner did not reject the occupied RUNNER_HOME lock")
	}
	if _, err := os.Stat(liveLeftover); err != nil {
		t.Fatalf("second runner swept directories while another runner held RUNNER_HOME: %v", err)
	}
	if err := first.Process.Signal(syscall.SIGTERM); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(codexRelease, nil, 0600); err != nil {
		t.Fatal(err)
	}
	if err := first.Wait(); err != nil {
		t.Fatalf("A3: first runner did not stop cleanly during Codex detection: %v", err)
	}
	firstStopped = true
}

func TestRunnerStartupHelperProcess(t *testing.T) {
	if os.Getenv("TEST_RUNNER_STARTUP_HELPER") != "1" {
		return
	}
	main()
}

func TestTurnsWithSameSessionKeyRunSerially(t *testing.T) {
	fixture, err := os.ReadFile(filepath.Join("testdata", "claude-2.1.323-success.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	base := t.TempDir()
	runnerHome := filepath.Join(base, "runner-home")
	fake := filepath.Join(base, "claude")
	firstStarted := filepath.Join(base, "first-started")
	firstComplete := filepath.Join(base, "first-complete")
	secondStarted := filepath.Join(base, "second-started")
	releaseFirst := filepath.Join(base, "release-first")
	reservation := filepath.Join(base, "first-reservation")
	script := "#!/bin/sh\n" +
		"if [ ! -e \"$FIRST_COMPLETE\" ]; then\n" +
		"  if mkdir \"$FIRST_RESERVATION\" 2>/dev/null; then\n" +
		"    : > \"$FIRST_STARTED\"\n" +
		"    while [ ! -e \"$RELEASE_FIRST\" ]; do sleep 0.01; done\n" +
		"    : > \"$FIRST_COMPLETE\"\n" +
		"    rmdir \"$FIRST_RESERVATION\"\n" +
		"  else\n" +
		"    : > \"$SECOND_STARTED\"\n" +
		"  fi\n" +
		"else\n" +
		"  : > \"$SECOND_STARTED\"\n" +
		"fi\n" +
		"cat >/dev/null\n" +
		"printf '%s' '" + strings.ReplaceAll(string(fixture), "'", "'\\''") + "'\n"
	if err := os.WriteFile(fake, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLAUDE_BIN", fake)
	t.Setenv("RUNNER_HOME", runnerHome)
	t.Setenv("FIRST_STARTED", firstStarted)
	t.Setenv("FIRST_COMPLETE", firstComplete)
	t.Setenv("SECOND_STARTED", secondStarted)
	t.Setenv("RELEASE_FIRST", releaseFirst)
	t.Setenv("FIRST_RESERVATION", reservation)
	turn := brainTurnWire{
		OrgID: "org-1", Agent: brainAgentWire{ID: "agent-12345678", Handle: "helper", Name: "Helper"},
		SessionKey: "agent-12345678:channel-1", CWD: "orgs/org-1/agents/agent-12345678",
	}
	results := make(chan turnResult, 2)
	go func() {
		results <- runTurnWithTimeout(context.Background(), turn, func(brainEvent) error { return nil }, 5*time.Second)
	}()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		if _, err := os.Stat(firstStarted); err == nil {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if _, err := os.Stat(firstStarted); err != nil {
		t.Fatalf("first same-session turn did not start: %v", err)
	}
	go func() {
		results <- runTurnWithTimeout(context.Background(), turn, func(brainEvent) error { return nil }, 5*time.Second)
	}()
	time.Sleep(100 * time.Millisecond)
	if _, err := os.Stat(secondStarted); err == nil {
		t.Fatal("second same-session turn started before the first turn finished")
	}
	if err := os.WriteFile(releaseFirst, nil, 0600); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		select {
		case result := <-results:
			if !result.OK {
				t.Fatalf("same-session turn failed: %+v", result.Error)
			}
		case <-time.After(6 * time.Second):
			t.Fatal("same-session turn did not finish")
		}
	}
	if _, err := os.Stat(secondStarted); err != nil {
		t.Fatalf("second turn did not run after the first finished: %v", err)
	}
}

func TestTurnsUsingEachOthersWorkdirsDoNotDeadlockSkillCleanup(t *testing.T) {
	fixture, err := os.ReadFile(filepath.Join("testdata", "claude-2.1.323-success.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	base := t.TempDir()
	runnerHome := filepath.Join(base, "runner-home")
	fake := filepath.Join(base, "claude")
	markerA := filepath.Join(base, "agent-a-entered-cli")
	markerB := filepath.Join(base, "agent-b-entered-cli")
	script := "#!/bin/sh\n" +
		"case \"$PWD\" in */agent-11111111) : > \"$MARKER_A\" ;; */agent-22222222) : > \"$MARKER_B\" ;; *) exit 3 ;; esac\n" +
		"while [ ! -e \"$MARKER_A\" ] || [ ! -e \"$MARKER_B\" ]; do sleep 0.01; done\n" +
		"cat >/dev/null\n" +
		"printf '%s' '" + strings.ReplaceAll(string(fixture), "'", "'\\''") + "'\n"
	if err := os.WriteFile(fake, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLAUDE_BIN", fake)
	t.Setenv("RUNNER_HOME", runnerHome)
	t.Setenv("MARKER_A", markerA)
	t.Setenv("MARKER_B", markerB)
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
	defer cancel()
	results := make(chan turnResult, 2)
	for _, turn := range []brainTurnWire{
		{OrgID: "org-1", RunID: "run-a", Agent: brainAgentWire{ID: "agent-11111111", Handle: "agent_a"}, CWD: "orgs/org-1/agents/agent-22222222"},
		{OrgID: "org-1", RunID: "run-b", Agent: brainAgentWire{ID: "agent-22222222", Handle: "agent_b"}, CWD: "orgs/org-1/agents/agent-11111111"},
	} {
		turn := turn
		go func() { results <- runTurnWithTimeout(ctx, turn, func(brainEvent) error { return nil }, 4*time.Second) }()
	}
	for i := 0; i < 2; i++ {
		select {
		case result := <-results:
			if !result.OK {
				t.Fatalf("opposing workdir turn failed instead of acquiring cleanup locks safely: %+v", result.Error)
			}
		case <-ctx.Done():
			t.Fatal("turns deadlocked while cleaning each other's workdir skill trees")
		}
	}
}
