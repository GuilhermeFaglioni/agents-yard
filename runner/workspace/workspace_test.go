package workspace

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestPrepareAgentMovesLegacyFolderAndIsIdempotent(t *testing.T) {
	home := t.TempDir()
	legacy := filepath.Join(home, "agents", "helper-12345678")
	if err := os.MkdirAll(legacy, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(legacy, "notes.md"), []byte("keep me"), 0600); err != nil {
		t.Fatal(err)
	}

	got, warning, err := PrepareAgent(home, "org-1", "12345678-abcd", "helper")
	if err != nil {
		t.Fatal(err)
	}
	if warning != nil {
		t.Fatalf("unexpected migration warning: %+v", warning)
	}
	if got != filepath.Join(home, "orgs", "org-1", "agents", "12345678-abcd") {
		t.Fatalf("unexpected agent directory: %s", got)
	}
	if _, err := os.Stat(legacy); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("legacy folder should have moved, stat error: %v", err)
	}
	contents, err := os.ReadFile(filepath.Join(got, "notes.md"))
	if err != nil || string(contents) != "keep me" {
		t.Fatalf("legacy file was not preserved: %q, %v", contents, err)
	}
	if info, err := os.Stat(got); err != nil || info.Mode().Perm() != 0700 {
		t.Fatalf("agent folder should remain private, info=%v err=%v", info, err)
	}

	second, warning, err := PrepareAgent(home, "org-1", "12345678-abcd", "renamed")
	if err != nil || warning != nil || second != got {
		t.Fatalf("repeat migration changed active folder: %q warning=%+v err=%v", second, warning, err)
	}
}

func TestMoveRejectsDirectoryIntoOwnDescendant(t *testing.T) {
	home := t.TempDir()
	root := filepath.Join(home, "orgs", "org-1", "workspace")
	if err := os.MkdirAll(filepath.Join(root, "parent"), 0700); err != nil {
		t.Fatal(err)
	}
	err := Move(home, "org-1", Root{Kind: "workspace"}, "parent", "parent/child/moved")
	var fileErr *Error
	if !errors.As(err, &fileErr) || fileErr.Code != "invalid_path" {
		t.Fatalf("expected invalid_path, got %v", err)
	}
}

func TestPrepareAgentConflictPreservesBothAndChoosesUnusedLegacyName(t *testing.T) {
	home := t.TempDir()
	legacy := filepath.Join(home, "agents", "helper-12345678")
	destination := filepath.Join(home, "orgs", "org-1", "agents", "12345678-abcd")
	if err := os.MkdirAll(legacy, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(destination, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(legacy, "old.txt"), []byte("legacy"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(destination, "new.txt"), []byte("active"), 0600); err != nil {
		t.Fatal(err)
	}
	occupiedLegacyCopy := legacy + "-legado"
	if err := os.Mkdir(occupiedLegacyCopy, 0700); err != nil {
		t.Fatal(err)
	}
	legacyCopy := legacy + "-legado-2"

	got, warning, err := PrepareAgent(home, "org-1", "12345678-abcd", "helper")
	if err != nil {
		t.Fatal(err)
	}
	if got != destination || warning == nil || warning.LegacyPath != legacyCopy {
		t.Fatalf("conflict should retain the destination and report the moved legacy path: got=%q warning=%+v", got, warning)
	}
	oldContents, err := os.ReadFile(filepath.Join(legacyCopy, "old.txt"))
	if err != nil || string(oldContents) != "legacy" {
		t.Fatalf("legacy source was not preserved: %q, %v", oldContents, err)
	}
	newContents, err := os.ReadFile(filepath.Join(destination, "new.txt"))
	if err != nil || string(newContents) != "active" {
		t.Fatalf("active destination was overwritten: %q, %v", newContents, err)
	}
	if _, err := os.Stat(legacy); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("legacy source should be renamed, stat error: %v", err)
	}
}

func TestFileOperationsAreScopedAndRejectTraversalAndSymlinks(t *testing.T) {
	home := t.TempDir()
	root := Root{Kind: "workspace"}
	if err := EnsureOrg(home, "org-1"); err != nil {
		t.Fatal(err)
	}
	if _, err := Mkdir(home, "org-1", root, "docs"); err != nil {
		t.Fatal(err)
	}
	if _, err := Write(home, "org-1", root, "docs/readme.md", []byte("hello")); err != nil {
		t.Fatal(err)
	}
	contents, err := Read(home, "org-1", root, "docs/readme.md")
	if err != nil || string(contents) != "hello" {
		t.Fatalf("read did not return written file: %q, %v", contents, err)
	}
	if _, err := Read(home, "org-1", root, "../org-2/workspace/secret"); errorCode(err) != "invalid_path" {
		t.Fatalf("traversal should be rejected, got %v", err)
	}
	if _, err := Read(home, "org-1", root, filepath.Join(string(filepath.Separator), "etc", "passwd")); errorCode(err) != "invalid_path" {
		t.Fatalf("absolute path should be rejected, got %v", err)
	}

	outside := filepath.Join(home, "outside")
	if err := os.Mkdir(outside, 0700); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(home, "orgs", "org-1", "workspace", "shortcut")
	if err := os.Symlink(outside, link); err != nil {
		t.Fatal(err)
	}
	entries, err := List(home, "org-1", root, "")
	if err != nil {
		t.Fatal(err)
	}
	foundSymlink := false
	for _, entry := range entries {
		if entry.Name == "shortcut" && entry.Kind == "symlink" {
			foundSymlink = true
		}
	}
	if !foundSymlink {
		t.Fatalf("symlink should be visible as a list entry: %+v", entries)
	}
	if _, err := Read(home, "org-1", root, "shortcut/secret"); errorCode(err) != "invalid_path" {
		t.Fatalf("symlink traversal should be rejected, got %v", err)
	}
	if _, err := Write(home, "org-1", root, "shortcut/secret", []byte("no")); errorCode(err) != "invalid_path" {
		t.Fatalf("write through symlink should be rejected, got %v", err)
	}
}

func TestFileMutationReadOnlyRootsAndContentLimit(t *testing.T) {
	home := t.TempDir()
	root := Root{Kind: "workspace"}
	if err := EnsureOrg(home, "org-1"); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{".git/config", "node_modules/pkg/index.js", ".cache/data"} {
		if _, err := Write(home, "org-1", root, path, []byte("x")); errorCode(err) != "read_only" {
			t.Fatalf("write to protected path %q should be read_only, got %v", path, err)
		}
	}
	tooLarge := make([]byte, MaxFileBytes+1)
	if _, err := Write(home, "org-1", root, "large.bin", tooLarge); errorCode(err) != "too_large" {
		t.Fatalf("oversized write should be rejected, got %v", err)
	}
	if _, err := os.Stat(filepath.Join(home, "orgs", "org-1", "workspace", "large.bin")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("oversized write left a partial file, stat error: %v", err)
	}
	if _, err := Write(home, "org-1", root, "readme.txt", []byte("safe")); err != nil {
		t.Fatal(err)
	}
	if err := Move(home, "org-1", root, "readme.txt", "node_modules/readme.txt"); errorCode(err) != "read_only" {
		t.Fatalf("move into protected path should be rejected, got %v", err)
	}
	if err := Delete(home, "org-1", root, "readme.txt"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(home, "orgs", "org-1", "workspace", "readme.txt")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("delete did not remove file, stat error: %v", err)
	}
}

func TestDirectoryOperationsAndOrganizationIsolation(t *testing.T) {
	home := t.TempDir()
	if err := EnsureOrg(home, "org-1"); err != nil {
		t.Fatal(err)
	}
	if err := EnsureOrg(home, "org-2"); err != nil {
		t.Fatal(err)
	}
	workspaceRoot := Root{Kind: "workspace"}
	if _, err := Mkdir(home, "org-1", workspaceRoot, "docs"); err != nil {
		t.Fatal(err)
	}
	if _, err := Write(home, "org-1", workspaceRoot, "docs/a.txt", []byte("a")); err != nil {
		t.Fatal(err)
	}
	if err := Move(home, "org-1", workspaceRoot, "docs/a.txt", "docs/b.txt"); err != nil {
		t.Fatal(err)
	}
	if data, err := Read(home, "org-1", workspaceRoot, "docs/b.txt"); err != nil || string(data) != "a" {
		t.Fatalf("moved file is unreadable: %q, %v", data, err)
	}
	if err := Delete(home, "org-1", workspaceRoot, "docs"); err != nil {
		t.Fatal(err)
	}
	if _, err := List(home, "org-1", workspaceRoot, "docs"); errorCode(err) != "not_found" {
		t.Fatalf("deleted folder should be gone, got %v", err)
	}
	if _, err := Read(home, "org-2", workspaceRoot, "docs/b.txt"); errorCode(err) != "not_found" {
		t.Fatalf("organization two must not read organization one's files, got %v", err)
	}
}

func TestReadRejectsLegacyLargeFiles(t *testing.T) {
	home := t.TempDir()
	if err := EnsureOrg(home, "org-1"); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(home, "orgs", "org-1", "workspace", "large.bin")
	if err := os.WriteFile(path, make([]byte, MaxFileBytes+1), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := Read(home, "org-1", Root{Kind: "workspace"}, "large.bin"); errorCode(err) != "too_large" {
		t.Fatalf("oversized existing file should be rejected, got %v", err)
	}
}

func TestMaterializeTurnSkillUsesClaudeProjectLocationAndCanBeRemoved(t *testing.T) {
	workDir := t.TempDir()
	root, err := MaterializeTurnSkill(workDir, "skill-1", "# Instructions\n", []SkillFile{{Name: "refs/guide.md", Contents: []byte("guide")}})
	if err != nil {
		t.Fatal(err)
	}
	want := filepath.Join(workDir, ".claude", "skills", "skill-1")
	if root != want {
		t.Fatalf("root = %q, want %q", root, want)
	}
	if got, err := os.ReadFile(filepath.Join(root, "SKILL.md")); err != nil || string(got) != "# Instructions\n" {
		t.Fatalf("skill content = %q, err = %v", got, err)
	}
	if err := RemoveTurnSkill(workDir, "skill-1"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(root); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("mounted skill still exists: %v", err)
	}
}

func TestPasso9TurnSkillWorkdirSerializesConcurrentTurns(t *testing.T) {
	workDir := t.TempDir()
	unlockFirst, err := LockTurnSkills(context.Background(), workDir)
	if err != nil {
		t.Fatal(err)
	}
	started := make(chan struct{})
	acquired := make(chan struct{})
	secondErr := make(chan error, 1)
	var once sync.Once
	go func() {
		once.Do(func() { close(started) })
		unlockSecond, err := LockTurnSkills(context.Background(), workDir)
		if err != nil {
			secondErr <- err
			return
		}
		close(acquired)
		unlockSecond()
	}()
	<-started
	select {
	case <-acquired:
		t.Fatal("second turn acquired the skill workdir while the first turn held it")
	case <-time.After(30 * time.Millisecond):
	}
	unlockFirst()
	select {
	case <-acquired:
	case <-time.After(time.Second):
		t.Fatal("second turn did not acquire the skill workdir after release")
	}
	select {
	case err := <-secondErr:
		t.Fatalf("second turn lock failed: %v", err)
	default:
	}
}

func TestPasso9TurnSkillLockHonorsCanceledWaitingContext(t *testing.T) {
	for _, tc := range []struct {
		name string
		ctx  func() (context.Context, context.CancelFunc)
		want error
	}{
		{
			name: "cancel",
			ctx: func() (context.Context, context.CancelFunc) {
				ctx, cancel := context.WithCancel(context.Background())
				cancel()
				return ctx, cancel
			},
			want: context.Canceled,
		},
		{
			name: "timeout",
			ctx: func() (context.Context, context.CancelFunc) {
				ctx, cancel := context.WithTimeout(context.Background(), 20*time.Millisecond)
				return ctx, cancel
			},
			want: context.DeadlineExceeded,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			workDir := t.TempDir()
			unlockFirst, err := LockTurnSkills(context.Background(), workDir)
			if err != nil {
				t.Fatal(err)
			}
			defer unlockFirst()

			ctx, cancel := tc.ctx()
			defer cancel()
			queued := make(chan error, 1)
			go func() {
				unlock, err := LockTurnSkills(ctx, workDir)
				if unlock != nil {
					unlock()
				}
				queued <- err
			}()

			select {
			case err := <-queued:
				if !errors.Is(err, tc.want) {
					t.Fatalf("queued lock error = %v, want %v", err, tc.want)
				}
			case <-time.After(time.Second):
				t.Fatal("queued turn did not honor cancellation or timeout")
			}
		})
	}
}

func TestPasso9TurnSkillLockResolvesSymlinkAliases(t *testing.T) {
	realDir := t.TempDir()
	alias := filepath.Join(t.TempDir(), "alias")
	if err := os.Symlink(realDir, alias); err != nil {
		t.Fatal(err)
	}
	unlock, err := LockTurnSkills(context.Background(), realDir)
	if err != nil {
		t.Fatal(err)
	}
	defer unlock()

	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	queued := make(chan error, 1)
	go func() {
		unlockAlias, err := LockTurnSkills(ctx, alias)
		if unlockAlias != nil {
			unlockAlias()
		}
		queued <- err
	}()
	select {
	case err := <-queued:
		if !errors.Is(err, context.DeadlineExceeded) {
			t.Fatalf("symlink alias acquired a second lock instead of sharing the real path lock: %v", err)
		}
	case <-time.After(time.Second):
		t.Fatal("symlink alias lock did not honor cancellation")
	}
}

func TestPasso9TurnSkillCleanupRemovesStaleAndUnprovidedChildrenSafely(t *testing.T) {
	workDir := t.TempDir()
	skillsDir := filepath.Join(workDir, ".claude", "skills")
	stale := filepath.Join(skillsDir, "stale")
	provided := filepath.Join(skillsDir, "provided")
	agentCreated := filepath.Join(skillsDir, "agent-created")
	target := t.TempDir()
	if err := os.MkdirAll(stale, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(provided, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(agentCreated, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(target, "sentinel"), []byte("keep"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(target, filepath.Join(skillsDir, "linked")); err != nil {
		t.Fatal(err)
	}
	if err := CleanTurnSkills(workDir, map[string]struct{}{"provided": {}}); err != nil {
		t.Fatal(err)
	}
	for _, removed := range []string{stale, agentCreated, filepath.Join(skillsDir, "linked")} {
		if _, err := os.Lstat(removed); !errors.Is(err, os.ErrNotExist) {
			t.Errorf("unprovided child %q remains: %v", removed, err)
		}
	}
	if _, err := os.Stat(filepath.Join(target, "sentinel")); err != nil {
		t.Fatalf("cleanup followed symlink: %v", err)
	}
	if _, err := os.Stat(provided); err != nil {
		t.Fatalf("server-provided child was removed: %v", err)
	}
	if err := CleanTurnSkills(workDir, nil); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Lstat(provided); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("stale server skill survived next turn cleanup: %v", err)
	}
}

func TestPasso9MaterializedTurnSkillsAreReadOnly(t *testing.T) {
	workDir := t.TempDir()
	root, err := MaterializeTurnSkill(workDir, "skill-readonly", "# Instructions\n", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = RemoveTurnSkill(workDir, "skill-readonly") }()
	for _, path := range []string{root, filepath.Join(root, "SKILL.md")} {
		info, statErr := os.Stat(path)
		if statErr != nil {
			t.Fatal(statErr)
		}
		if info.Mode().Perm()&0222 != 0 {
			t.Errorf("materialized skill path %q is writable: %o", path, info.Mode().Perm())
		}
	}
}

func errorCode(err error) string {
	var target *Error
	if errors.As(err, &target) {
		return target.Code
	}
	return ""
}

func TestFileErrorHasSafeMessage(t *testing.T) {
	err := &Error{Code: "invalid_path", Message: "invalid path"}
	if !strings.Contains(err.Error(), "invalid path") {
		t.Fatalf("unexpected error string: %q", err.Error())
	}
}

func TestPrepareExecutionAcceptsExistingDevWorktreeWithoutCreatingIt(t *testing.T) {
	home := t.TempDir()
	team := filepath.Join(home, "orgs", "org-1", "teams", "team-1")
	worktree := filepath.Join(team, "worktrees", "012345abcdef")
	if err := os.MkdirAll(worktree, 0700); err != nil {
		t.Fatal(err)
	}
	cwd, addDirs, _, _, err := PrepareExecution(home, "org-1", "12345678-agent", "worker", "orgs/org-1/teams/team-1/worktrees/012345abcdef", []string{"orgs/org-1/teams/team-1/worktrees/012345abcdef"})
	if err != nil {
		t.Fatalf("dev worktree should be accepted: %v", err)
	}
	if cwd != worktree || len(addDirs) != 1 || addDirs[0] != worktree {
		t.Fatalf("unexpected prepared paths: cwd=%q addDirs=%q", cwd, addDirs)
	}
}

func TestPrepareExecutionDoesNotCreateMissingDevWorktree(t *testing.T) {
	home := t.TempDir()
	_, _, _, _, err := PrepareExecution(home, "org-1", "12345678-agent", "worker", "orgs/org-1/teams/team-1/worktrees/012345abcdef", nil)
	if err == nil {
		t.Fatal("missing worktree must not be created by workspace preparation")
	}
	if _, statErr := os.Stat(filepath.Join(home, "orgs", "org-1", "teams", "team-1", "worktrees")); !os.IsNotExist(statErr) {
		t.Fatalf("workspace preparation created the worktrees directory: %v", statErr)
	}
}
