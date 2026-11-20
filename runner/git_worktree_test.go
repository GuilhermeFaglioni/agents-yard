package main

import (
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestGitWorktreeCreateAndRemoveAreIdempotent(t *testing.T) {
	t.Setenv("YARD_ALLOW_FILE_GIT_URL", "1")
	root := t.TempDir()
	source := filepath.Join(root, "source")
	bare := filepath.Join(root, "origin.git")
	for _, args := range [][]string{{"init", source}, {"-C", source, "config", "user.email", "yard@example.test"}, {"-C", source, "config", "user.name", "Yard"}, {"-C", source, "checkout", "-b", "main"}} {
		if output, err := exec.Command("git", args...).CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v: %s", args, err, output)
		}
	}
	if err := os.WriteFile(filepath.Join(source, "README.md"), []byte("seed"), 0600); err != nil {
		t.Fatal(err)
	}
	for _, args := range [][]string{{"-C", source, "add", "README.md"}, {"-C", source, "commit", "-m", "seed"}, {"clone", "--bare", source, bare}} {
		if output, err := exec.Command("git", args...).CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v: %s", args, err, output)
		}
	}
	req := gitWorktreeCreateFrame{ID: "req-1", TeamID: "team-123", RepoURL: (&url.URL{Scheme: "file", Path: bare}).String(), BaseBranch: "main", RootTaskID: "0123456789abcdef"}
	first, err := createGitWorktree(root, "org-1", req)
	if err != nil {
		t.Fatal(err)
	}
	second, err := createGitWorktree(root, "org-1", req)
	if err != nil {
		t.Fatal(err)
	}
	if first != second {
		t.Fatalf("retry path changed: %q != %q", first, second)
	}
	if !strings.HasSuffix(first, filepath.Join("teams", req.TeamID, "worktrees", "0123456789ab")) {
		t.Fatalf("unexpected worktree path %q", first)
	}
	branch, err := exec.Command("git", "-C", first, "branch", "--show-current").Output()
	if err != nil || strings.TrimSpace(string(branch)) != "yard/0123456789ab" {
		t.Fatalf("branch = %q, err=%v", branch, err)
	}
	if err := removeGitWorktree(root, "org-1", gitWorktreeRemoveFrame{ID: "req-2", TeamID: req.TeamID, RootTaskID: req.RootTaskID}); err != nil {
		t.Fatal(err)
	}
	if err := removeGitWorktree(root, "org-1", gitWorktreeRemoveFrame{ID: "req-3", TeamID: req.TeamID, RootTaskID: req.RootTaskID}); err != nil {
		t.Fatal(err)
	}
	recreated, err := createGitWorktree(root, "org-1", req)
	if err != nil {
		t.Fatal(err)
	}
	if recreated != first {
		t.Fatalf("recreate path changed: %q != %q", recreated, first)
	}
	if err := removeGitWorktree(root, "org-1", gitWorktreeRemoveFrame{ID: "req-4", TeamID: req.TeamID, RootTaskID: req.RootTaskID}); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(first); !os.IsNotExist(err) {
		t.Fatalf("worktree still exists: %v", err)
	}
	if _, err := exec.Command("git", "--git-dir", filepath.Join(root, "orgs", "org-1", "teams", req.TeamID, "repo", ".git"), "show-ref", "--verify", "refs/heads/yard/0123456789ab").Output(); err != nil {
		t.Fatalf("branch should be retained: %v", err)
	}
}

func TestGitBranchRefRejectsOptionAndRevisionInjection(t *testing.T) {
	for _, ref := range []string{"--upload-pack=evil", "main..evil", "main~1", "main^", "main:other", "main\\evil", "main @{x}", "main\n--help"} {
		if validGitBranchRef(ref) {
			t.Errorf("accepted unsafe branch %q", ref)
		}
	}
	for _, ref := range []string{"main", "release/v1.2", "feature_fix"} {
		if !validGitBranchRef(ref) {
			t.Errorf("rejected valid branch %q", ref)
		}
	}
}

func TestGitRepoURLRejectsDangerousSchemesAndLeadingDashHost(t *testing.T) {
	for _, raw := range []string{"ext::sh -c evil", "fd::7", "file:///tmp/repo.git", "https://-host/repo.git", "ssh://-host/repo.git"} {
		if _, err := validateRepoURL(raw); err == nil {
			t.Errorf("accepted unsafe repository URL %q", raw)
		}
	}
	for _, raw := range []string{"https://example.test/repo.git", "ssh://git@example.test/repo.git", "git://example.test/repo.git"} {
		if _, err := validateRepoURL(raw); err != nil {
			t.Errorf("rejected valid repository URL %q: %v", raw, err)
		}
	}
}

func TestGitPrivateCreateRequiresCredentialBeforeCreatingWorktree(t *testing.T) {
	root := t.TempDir()
	t.Setenv("GH_CONFIG_DIR", filepath.Join(root, "empty-gh-config"))
	req := gitWorktreeCreateFrame{ID: "req", TeamID: "team-123", RepoURL: "https://example.invalid/private.git", BaseBranch: "main", RootTaskID: "0123456789abcdef", CredentialCLIID: "cli-123"}
	_, err := createGitWorktree(root, "org-1", req)
	if err == nil || err.Error() != "git_credentials_required" {
		t.Fatalf("expected git_credentials_required, got %v", err)
	}
	teamPath := filepath.Join(root, "orgs", "org-1", "teams", req.TeamID)
	if _, statErr := os.Stat(teamPath); !os.IsNotExist(statErr) {
		t.Fatalf("created partial team repository directory: %v", statErr)
	}
}

func TestGitLabCredentialHelperUsesAuthGitCredential(t *testing.T) {
	bin := t.TempDir()
	glab := filepath.Join(bin, "glab")
	if err := os.WriteFile(glab, []byte("#!/bin/sh\nexit 0\n"), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	helper, err := gitCredentialHelper("glab")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasSuffix(helper, " auth git-credential") {
		t.Fatalf("glab credential helper = %q", helper)
	}
}

func TestGitWorktreeRejectsSymlinkedTeamDirectory(t *testing.T) {
	root := t.TempDir()
	escape := t.TempDir()
	teamParent := filepath.Join(root, "orgs", "org-1", "teams")
	if err := os.MkdirAll(teamParent, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(escape, filepath.Join(teamParent, "team-123")); err != nil {
		t.Fatal(err)
	}
	_, err := createGitWorktree(root, "org-1", gitWorktreeCreateFrame{
		TeamID:     "team-123",
		RepoURL:    "file:///tmp/not-used.git",
		BaseBranch: "main",
		RootTaskID: "0123456789abcdef",
	})
	if err == nil || err.Error() != "unsafe_git_path" {
		t.Fatalf("expected unsafe_git_path, got %v", err)
	}
	entries, err := os.ReadDir(escape)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 0 {
		t.Fatalf("created files outside runner home: %v", entries)
	}
}
