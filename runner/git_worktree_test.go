package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestGitWorktreeCreateAndRemoveAreIdempotent(t *testing.T) {
	root := t.TempDir()
	source := filepath.Join(root, "source")
	bare := filepath.Join(root, "origin.git")
	for _, args := range [][]string{{"init", source}, {"-C", source, "config", "user.email", "yard@example.test"}, {"-C", source, "config", "user.name", "Yard"}, {"-C", source, "checkout", "-b", "main"}} {
		if output, err := exec.Command("git", args...).CombinedOutput(); err != nil { t.Fatalf("git %v: %v: %s", args, err, output) }
	}
	if err := os.WriteFile(filepath.Join(source, "README.md"), []byte("seed"), 0600); err != nil { t.Fatal(err) }
	for _, args := range [][]string{{"-C", source, "add", "README.md"}, {"-C", source, "commit", "-m", "seed"}, {"clone", "--bare", source, bare}} {
		if output, err := exec.Command("git", args...).CombinedOutput(); err != nil { t.Fatalf("git %v: %v: %s", args, err, output) }
	}
	req := gitWorktreeCreateFrame{ID: "req-1", TeamID: "team-123", RepoURL: bare, BaseBranch: "main", RootTaskID: "0123456789abcdef"}
	first, err := createGitWorktree(root, "org-1", req)
	if err != nil { t.Fatal(err) }
	second, err := createGitWorktree(root, "org-1", req)
	if err != nil { t.Fatal(err) }
	if first != second { t.Fatalf("retry path changed: %q != %q", first, second) }
	if !strings.HasSuffix(first, filepath.Join("teams", req.TeamID, "worktrees", "0123456789ab")) { t.Fatalf("unexpected worktree path %q", first) }
	branch, err := exec.Command("git", "-C", first, "branch", "--show-current").Output()
	if err != nil || strings.TrimSpace(string(branch)) != "yard/0123456789ab" { t.Fatalf("branch = %q, err=%v", branch, err) }
	if err := removeGitWorktree(root, "org-1", gitWorktreeRemoveFrame{ID: "req-2", TeamID: req.TeamID, RootTaskID: req.RootTaskID}); err != nil { t.Fatal(err) }
	if err := removeGitWorktree(root, "org-1", gitWorktreeRemoveFrame{ID: "req-3", TeamID: req.TeamID, RootTaskID: req.RootTaskID}); err != nil { t.Fatal(err) }
	if _, err := os.Stat(first); !os.IsNotExist(err) { t.Fatalf("worktree still exists: %v", err) }
	if _, err := exec.Command("git", "--git-dir", filepath.Join(root, "orgs", "org-1", "teams", req.TeamID, "repo", ".git"), "show-ref", "--verify", "refs/heads/yard/0123456789ab").Output(); err != nil { t.Fatalf("branch should be retained: %v", err) }
}

func TestGitPrivateCreateRequiresCredentialBeforeCreatingWorktree(t *testing.T) {
	root := t.TempDir()
	req := gitWorktreeCreateFrame{ID: "req", TeamID: "team-123", RepoURL: "https://example.invalid/private.git", BaseBranch: "main", RootTaskID: "0123456789abcdef", CredentialCLIID: "cli-123"}
	_, err := createGitWorktree(root, "org-1", req)
	if err == nil || err.Error() != "git_credentials_required" { t.Fatalf("expected git_credentials_required, got %v", err) }
	teamPath := filepath.Join(root, "orgs", "org-1", "teams", req.TeamID)
	if _, statErr := os.Stat(filepath.Join(teamPath, "worktrees")); !os.IsNotExist(statErr) { t.Fatalf("created partial worktrees directory: %v", statErr) }
}
