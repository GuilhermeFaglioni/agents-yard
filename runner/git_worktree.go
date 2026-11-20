package main

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
)

var gitTeamLocks sync.Map
var safeGitRef = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._/-]*$`)
var safeGitID = regexp.MustCompile(`^[A-Za-z0-9_-]{1,128}$`)

func validGitBranchRef(ref string) bool {
	if !safeGitRef.MatchString(ref) || strings.HasPrefix(ref, "-") || strings.HasSuffix(ref, ".") || strings.HasSuffix(ref, ".lock") || strings.Contains(ref, "..") || strings.Contains(ref, "//") || strings.Contains(ref, "@{") || strings.ContainsAny(ref, "~^:?\\[\x00\r\n\t ") || ref == "@" {
		return false
	}
	for _, part := range strings.Split(ref, "/") {
		if part == "" || strings.HasPrefix(part, ".") || strings.HasSuffix(part, ".lock") {
			return false
		}
	}
	return true
}

func validateRepoURL(raw string) (*url.URL, error) {
	u, err := url.Parse(raw)
	if err != nil || u == nil {
		return nil, fmt.Errorf("invalid_repo_url")
	}
	switch u.Scheme {
	case "http", "https", "ssh", "git":
	case "file":
		if os.Getenv("YARD_ALLOW_FILE_GIT_URL") != "1" {
			return nil, fmt.Errorf("invalid_repo_url")
		}
	default:
		return nil, fmt.Errorf("invalid_repo_url")
	}
	if u.Host != "" && strings.HasPrefix(u.Host, "-") || strings.HasPrefix(u.Opaque, "-") || strings.HasPrefix(u.Hostname(), "-") {
		return nil, fmt.Errorf("invalid_repo_url")
	}
	if u.Scheme != "file" && u.Host == "" {
		return nil, fmt.Errorf("invalid_repo_url")
	}
	if u.User != nil {
		username := u.User.Username()
		_, hasPassword := u.User.Password()
		if hasPassword || (u.Scheme != "ssh" || username != "git") {
			return nil, fmt.Errorf("invalid_repo_url")
		}
	}
	return u, nil
}

func lockGitTeam(ctx context.Context, key string) (func(), bool) {
	created := make(chan struct{}, 1)
	created <- struct{}{}
	value, _ := gitTeamLocks.LoadOrStore(key, created)
	lock := value.(chan struct{})
	select {
	case <-ctx.Done():
		return nil, false
	case <-lock:
		return func() { lock <- struct{}{} }, true
	}
}

type gitWorktreeCreateFrame struct {
	ID                   string            `json:"id"`
	OrgID                string            `json:"orgId"`
	TeamID               string            `json:"teamId"`
	RepoURL              string            `json:"repoUrl"`
	BaseBranch           string            `json:"baseBranch"`
	RootTaskID           string            `json:"rootTaskId"`
	CredentialCLIID      string            `json:"credentialCliId,omitempty"`
	CredentialCLICommand string            `json:"credentialCliCommand,omitempty"`
	CredentialEnv        map[string]string `json:"credentialEnv,omitempty"`
}
type gitWorktreeRemoveFrame struct {
	ID         string `json:"id"`
	OrgID      string `json:"orgId"`
	TeamID     string `json:"teamId"`
	RootTaskID string `json:"rootTaskId"`
}

func safeGitPart(s string) bool {
	return safeGitID.MatchString(s) && s != "." && s != ".."
}
func checkGitTeamPaths(home, orgID, teamID, root string) error {
	paths := []string{
		filepath.Join(home, "orgs"),
		filepath.Join(home, "orgs", orgID),
		filepath.Join(home, "orgs", orgID, "teams"),
		filepath.Join(home, "orgs", orgID, "teams", teamID),
		filepath.Join(home, "orgs", orgID, "teams", teamID, "repo"),
		filepath.Join(home, "orgs", orgID, "teams", teamID, "worktrees"),
	}
	if root != "" {
		paths = append(paths, filepath.Join(home, "orgs", orgID, "teams", teamID, "worktrees", root))
	}
	for _, path := range paths {
		info, err := os.Lstat(path)
		if os.IsNotExist(err) {
			continue
		}
		if err != nil {
			return err
		}
		if info.Mode()&os.ModeSymlink != 0 {
			return fmt.Errorf("unsafe_git_path")
		}
	}
	return nil
}
func gitWorktreeError(err error) error {
	if err == nil {
		return nil
	}
	for _, code := range []string{"invalid_repo_url", "invalid_git_request", "unsafe_git_path", "git_credentials_required"} {
		if err.Error() == code {
			return err
		}
	}
	return errors.New("git_operation_failed: retryable")
}

func gitWorktreeErrorResponse(err error) *gitWorktreeErrorFrame {
	code, retryable := "git_operation_failed", true
	switch err.Error() {
	case "git_credentials_required":
		code, retryable = "git_credentials_required", false
	case "invalid_repo_url":
		code, retryable = "invalid_repo_url", false
	case "invalid_git_request":
		code, retryable = "invalid_git_request", false
	case "unsafe_git_path":
		code, retryable = "unsafe_git_path", false
	}
	return &gitWorktreeErrorFrame{Code: code, Message: "Git operation failed", Retryable: retryable}
}
func gitCommand(dir string, args ...string) error {
	return gitCommandContext(context.Background(), dir, args...)
}
func gitCommandContext(ctx context.Context, dir string, args ...string) error {
	cmd := exec.CommandContext(ctx, "git", args...)
	if dir != "" {
		cmd.Dir = dir
	}
	if output, err := cmd.CombinedOutput(); err != nil {
		_ = output
		return gitWorktreeError(err)
	}
	return nil
}
func mergeGitEnv(values map[string]string) []string {
	env := os.Environ()
	if len(values) == 0 {
		return env
	}
	for key := range values {
		prefix := key + "="
		filtered := env[:0]
		for _, item := range env {
			if !strings.HasPrefix(item, prefix) {
				filtered = append(filtered, item)
			}
		}
		env = filtered
	}
	for key, value := range values {
		env = append(env, key+"="+value)
	}
	return env
}
func gitCredentialHelper(command string) (string, error) {
	if command == "" {
		command = "gh"
	}
	if _, err := exec.LookPath(command); err != nil {
		return "", fmt.Errorf("git_credentials_required")
	}
	safeCommand := "'" + strings.ReplaceAll(command, "'", "'\\''") + "'"
	if filepath.Base(command) == "gh" || filepath.Base(command) == "glab" {
		return "!" + safeCommand + " auth git-credential", nil
	}
	return "!" + safeCommand + " git-credential", nil
}
func gitCommandWithCredential(dir, helper string, env map[string]string, args ...string) error {
	return gitCommandWithCredentialContext(context.Background(), dir, helper, env, args...)
}
func gitCommandWithCredentialContext(ctx context.Context, dir, helper string, env map[string]string, args ...string) error {
	if helper != "" {
		args = append([]string{"-c", "credential.helper=" + helper}, args...)
	}
	cmd := exec.CommandContext(ctx, "git", args...)
	cmd.Env = mergeGitEnv(env)
	if dir != "" {
		cmd.Dir = dir
	}
	if output, err := cmd.CombinedOutput(); err != nil {
		_ = output
		return gitWorktreeError(err)
	}
	return nil
}
func preflightGitCredential(req gitWorktreeCreateFrame, helper string) error {
	return preflightGitCredentialContext(context.Background(), req, helper)
}
func preflightGitCredentialContext(ctx context.Context, req gitWorktreeCreateFrame, helper string) error {
	if req.CredentialCLIID == "" {
		return nil
	}
	args := []string{"-c", "credential.helper=" + helper, "ls-remote", "--", req.RepoURL, "refs/heads/" + req.BaseBranch}
	cmd := exec.CommandContext(ctx, "git", args...)
	cmd.Env = mergeGitEnv(req.CredentialEnv)
	if _, err := cmd.Output(); err != nil {
		return fmt.Errorf("git_credentials_required")
	}
	return nil
}
func createGitWorktree(home, orgID string, req gitWorktreeCreateFrame) (string, error) {
	return createGitWorktreeContext(context.Background(), home, orgID, req)
}
func createGitWorktreeContext(ctx context.Context, home, orgID string, req gitWorktreeCreateFrame) (string, error) {
	unlock, locked := lockGitTeam(ctx, orgID+"/"+req.TeamID)
	if !locked {
		return "", ctx.Err()
	}
	defer unlock()
	if !safeGitPart(orgID) || !safeGitPart(req.TeamID) || !safeGitPart(req.RootTaskID) || !validGitBranchRef(req.BaseBranch) || req.RepoURL == "" {
		return "", fmt.Errorf("invalid_git_request")
	}
	teamDir := filepath.Join(home, "orgs", orgID, "teams", req.TeamID)
	repo := filepath.Join(teamDir, "repo")
	worktrees := filepath.Join(teamDir, "worktrees")
	root := req.RootTaskID
	if len(root) > 12 {
		root = root[:12]
	}
	path := filepath.Join(worktrees, root)
	if err := checkGitTeamPaths(home, orgID, req.TeamID, root); err != nil {
		return "", err
	}
	if info, statErr := os.Stat(path); statErr == nil {
		if !info.IsDir() {
			return "", fmt.Errorf("unsafe_git_path")
		}
		if _, gitErr := os.Stat(filepath.Join(path, ".git")); gitErr != nil {
			return "", fmt.Errorf("unsafe_git_path")
		}
		return path, nil
	} else if !os.IsNotExist(statErr) {
		return "", statErr
	}
	_, err := validateRepoURL(req.RepoURL)
	if err != nil {
		return "", err
	}
	credentialHelper := ""
	if req.CredentialCLIID != "" {
		credentialHelper, err = gitCredentialHelper(req.CredentialCLICommand)
		if err != nil {
			return "", err
		}
		if err := preflightGitCredentialContext(ctx, req, credentialHelper); err != nil {
			return "", err
		}
	}
	if err := os.MkdirAll(teamDir, 0700); err != nil {
		return "", err
	}
	if _, err := os.Stat(filepath.Join(repo, ".git")); os.IsNotExist(err) {
		tmp, err := os.MkdirTemp(teamDir, ".repo-clone-")
		if err != nil {
			return "", err
		}
		if err := os.Remove(tmp); err != nil {
			return "", err
		}
		args := []string{"clone", "--no-checkout", "--", req.RepoURL, tmp}
		if err := gitCommandWithCredentialContext(ctx, "", credentialHelper, req.CredentialEnv, args...); err != nil {
			_ = os.RemoveAll(tmp)
			return "", err
		}
		if err := os.Rename(tmp, repo); err != nil {
			_ = os.RemoveAll(tmp)
			return "", err
		}
	} else if err != nil {
		return "", err
	}
	if err := os.MkdirAll(worktrees, 0700); err != nil {
		return "", err
	}
	if err := gitCommandWithCredentialContext(ctx, repo, credentialHelper, req.CredentialEnv, "fetch", "--", req.RepoURL, req.BaseBranch); err != nil {
		return "", err
	}
	branch := "yard/" + root
	if err := gitCommandContext(ctx, repo, "branch", branch, "FETCH_HEAD"); err != nil {
		// A retry after branch creation can safely reuse the captured branch.
		if _, statErr := exec.CommandContext(ctx, "git", "-C", repo, "show-ref", "--verify", "refs/heads/"+branch).Output(); statErr != nil {
			return "", err
		}
	}
	if err := gitCommandContext(ctx, repo, "worktree", "add", path, branch); err != nil {
		if _, statErr := os.Stat(filepath.Join(path, ".git")); statErr != nil {
			return "", err
		}
	}
	return path, nil
}
func removeGitWorktree(home, orgID string, req gitWorktreeRemoveFrame) error {
	return removeGitWorktreeContext(context.Background(), home, orgID, req)
}
func removeGitWorktreeContext(ctx context.Context, home, orgID string, req gitWorktreeRemoveFrame) error {
	unlock, locked := lockGitTeam(ctx, orgID+"/"+req.TeamID)
	if !locked {
		return ctx.Err()
	}
	defer unlock()
	if !safeGitPart(orgID) || !safeGitPart(req.TeamID) || !safeGitPart(req.RootTaskID) {
		return fmt.Errorf("invalid_git_request")
	}
	root := req.RootTaskID
	if len(root) > 12 {
		root = root[:12]
	}
	repo := filepath.Join(home, "orgs", orgID, "teams", req.TeamID, "repo")
	path := filepath.Join(home, "orgs", orgID, "teams", req.TeamID, "worktrees", root)
	if err := checkGitTeamPaths(home, orgID, req.TeamID, root); err != nil {
		return err
	}
	if _, err := os.Stat(repo); os.IsNotExist(err) {
		return nil
	} else if err != nil {
		return err
	}
	if err := gitCommandContext(ctx, repo, "worktree", "remove", "--force", path); err != nil {
		if _, statErr := os.Stat(path); !os.IsNotExist(statErr) {
			return err
		}
	}
	return gitCommandContext(ctx, repo, "worktree", "prune")
}
