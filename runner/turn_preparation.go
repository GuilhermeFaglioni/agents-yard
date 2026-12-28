package main

import (
	"context"
	"errors"
	"os"
	"path/filepath"

	"github.com/agents-yard/runner/workspace"
)

// preparedTurnWorkspace is shared by the Claude Code and Codex executors so
// both consume the same validated workspace, skills and verification copy.
type preparedTurnWorkspace struct {
	Turn              brainTurnWire
	WorkDir           string
	AddDirs           []string
	TaskDirs          []string
	PrivateSkillsRoot string
	cleanupFns        []func()
}

func (prepared *preparedTurnWorkspace) cleanup() {
	if prepared == nil {
		return
	}
	for index := len(prepared.cleanupFns) - 1; index >= 0; index-- {
		prepared.cleanupFns[index]()
	}
}

func prepareTurnWorkspace(ctx context.Context, turn brainTurnWire, migration func(workspace.MigrationWarning) error) (*preparedTurnWorkspace, turnResult) {
	prepared := &preparedTurnWorkspace{Turn: turn}
	complete := false
	defer func() {
		if !complete {
			prepared.cleanup()
		}
	}()
	if turn.Verify && turn.OrgID == "" {
		return nil, failTurn("protocol", "verify requires an organization workspace", false)
	}
	if turn.OrgID != "" {
		runnerHome := os.Getenv("RUNNER_HOME")
		if runnerHome == "" {
			runnerHome = filepath.Join(userHome(), ".agents-yard-runner")
		}
		if turn.Verify && len(turn.Skills) > 0 {
			return nil, failTurn("protocol", "verify cannot mount persistent skills", false)
		}
		if turn.Verify {
			if len(turn.VerifyRoots) == 0 {
				return nil, failTurn("protocol", "verify requires at least one source root", false)
			}
			for _, relative := range turn.VerifyRoots {
				if err := validateVerifyRoot(turn.OrgID, relative); err != nil {
					return nil, failTurn("protocol", err.Error(), false)
				}
			}
			runnerHomeAbs, absErr := filepath.Abs(runnerHome)
			if absErr != nil {
				return nil, failTurn("protocol", "invalid runner home", false)
			}
			verifyDir, cleanup, copyErr := copyVerifyRoots(runnerHomeAbs, turn.VerifyRoots)
			if copyErr != nil {
				return nil, failTurn("protocol", copyErr.Error(), false)
			}
			prepared.cleanupFns = append(prepared.cleanupFns, func() { _ = cleanup() })
			prepared.WorkDir = verifyDir
			prepared.AddDirs = []string{verifyDir}
			if err := os.Mkdir(filepath.Join(verifyDir, ".tmp"), 0700); err != nil {
				return nil, failTurn("unknown", "could not prepare verifier temporary directory", false)
			}
			prepared.Turn.Prompt = rewriteVerifyPaths(turn.Prompt, runnerHomeAbs, verifyDir, turn.VerifyRoots)
		} else {
			var totalSkillBytes int
			for _, skill := range turn.Skills {
				for _, file := range skill.Files {
					totalSkillBytes += len(file.Content)
					if totalSkillBytes > 1024*1024 {
						return nil, failTurn("protocol", "turn skills exceed 1 MiB", false)
					}
				}
			}
			workDir, addDirs, taskDirs, warning, err := workspace.PrepareExecution(
				runnerHome, turn.OrgID, turn.Agent.ID, turn.Agent.Handle, turn.CWD, turn.AddDirs,
			)
			if err != nil {
				return nil, failTurn("protocol", err.Error(), false)
			}
			if warning != nil && migration != nil {
				if err := migration(*warning); err != nil {
					return nil, failTurn("unknown", "could not report agent folder migration conflict", true)
				}
			}
			prepared.WorkDir, prepared.AddDirs, prepared.TaskDirs = workDir, addDirs, taskDirs
			if len(turn.Skills) > 0 {
				privateSkillsRoot, err := createPrivateSessionSkillsDirectory(
					runnerHome, turn.OrgID, turn.Agent.ID, turn.SessionKey,
				)
				if err != nil {
					return nil, failTurn("protocol", err.Error(), false)
				}
				prepared.PrivateSkillsRoot = privateSkillsRoot
				prepared.cleanupFns = append(prepared.cleanupFns, func() { _ = cleanupPrivateSessionSkills(privateSkillsRoot) })
				if err := rebuildPrivateSessionSkills(ctx, privateSkillsRoot, turn.Skills); err != nil {
					if errors.Is(err, context.DeadlineExceeded) {
						return nil, failTurn("timeout", "turn timed out while waiting for skills", true)
					}
					if errors.Is(err, context.Canceled) {
						return nil, failTurn("canceled", "turn canceled while waiting for skills", false)
					}
					return nil, failTurn("protocol", err.Error(), false)
				}
				prepared.AddDirs = append(prepared.AddDirs, privateSkillsRoot)
			}
			prepared.Turn.Prompt = rewriteTurnSkillPaths(turn.Prompt, prepared.PrivateSkillsRoot, turn.Skills)
			prepared.Turn.SystemPrompt = rewriteTurnSkillPaths(turn.SystemPrompt, prepared.PrivateSkillsRoot, turn.Skills)
		}
	} else {
		if len(turn.Skills) > 0 {
			return nil, failTurn("protocol", "skills require an organization workspace", false)
		}
		workDir, err := agentWorkDir(turn.Agent)
		if err != nil {
			return nil, failTurn("protocol", err.Error(), false)
		}
		if err := os.MkdirAll(workDir, 0700); err != nil {
			return nil, failTurn("unknown", "could not create agent working directory", false)
		}
		if err := os.Chmod(workDir, 0700); err != nil {
			return nil, failTurn("unknown", "could not protect agent working directory", false)
		}
		addDirs, err := prepareTaskDirs(turn.AddDirs)
		if err != nil {
			return nil, failTurn("protocol", err.Error(), false)
		}
		prepared.WorkDir, prepared.AddDirs, prepared.TaskDirs = workDir, addDirs, addDirs
	}
	complete = true
	return prepared, turnResult{}
}
