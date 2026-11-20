package main

import (
	"errors"
	"fmt"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
)

var gitTeamLocks sync.Map

func lockGitTeam(key string) func() {
	value, _ := gitTeamLocks.LoadOrStore(key, &sync.Mutex{})
	lock := value.(*sync.Mutex)
	lock.Lock()
	return lock.Unlock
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
	return s != "" && s != "." && s != ".." && !strings.ContainsAny(s, "/\\\x00")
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
	return errors.New("git_operation_failed: retryable")
}
func gitCommand(dir string, args ...string) error {
	cmd := exec.Command("git", args...)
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
	if filepath.Base(command) == "gh" {
		return "!" + safeCommand + " auth git-credential", nil
	}
	return "!" + safeCommand + " git-credential", nil
}
func gitCommandWithCredential(dir, helper string, env map[string]string, args ...string) error {
	if helper != "" {
		args = append([]string{"-c", "credential.helper=" + helper}, args...)
	}
	cmd := exec.Command("git", args...)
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
	if req.CredentialCLIID == "" {
		return nil
	}
	args := []string{"-c", "credential.helper=" + helper, "ls-remote", req.RepoURL, "refs/heads/" + req.BaseBranch}
	cmd := exec.Command("git", args...)
	cmd.Env = mergeGitEnv(req.CredentialEnv)
	if _, err := cmd.Output(); err != nil {
		return fmt.Errorf("git_credentials_required")
	}
	return nil
}
func createGitWorktree(home, orgID string, req gitWorktreeCreateFrame) (string, error) {
	unlock := lockGitTeam(orgID + "/" + req.TeamID)
	defer unlock()
	if !safeGitPart(orgID) || !safeGitPart(req.TeamID) || !safeGitPart(req.RootTaskID) || req.BaseBranch == "" || req.RepoURL == "" {
		return "", fmt.Errorf("invalid_git_request")
	}
	u, err := url.Parse(req.RepoURL)
	if err != nil {
		return "", fmt.Errorf("invalid_repo_url")
	}
	if u.Scheme == "" {
		return "", fmt.Errorf("invalid_repo_url")
	}
	if u.User != nil {
		username := u.User.Username()
		_, hasPassword := u.User.Password()
		if hasPassword || (u.Scheme != "ssh" || username != "git") {
			return "", fmt.Errorf("invalid_repo_url")
		}
	}
	credentialHelper := ""
	if req.CredentialCLIID != "" {
		credentialHelper, err = gitCredentialHelper(req.CredentialCLICommand)
		if err != nil {
			return "", err
		}
		if err := preflightGitCredential(req, credentialHelper); err != nil {
			return "", err
		}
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
	if _, err := os.Stat(filepath.Join(repo, ".git")); os.IsNotExist(err) {
		if err := os.MkdirAll(teamDir, 0700); err != nil {
			return "", err
		}
		args := []string{"clone", "--no-checkout", req.RepoURL, repo}
		if err := gitCommandWithCredential("", credentialHelper, req.CredentialEnv, args...); err != nil {
			return "", err
		}
	} else if err != nil {
		return "", err
	}
	if err := os.MkdirAll(worktrees, 0700); err != nil {
		return "", err
	}
	if _, err := os.Stat(path); err == nil {
		return path, nil
	} else if !os.IsNotExist(err) {
		return "", err
	}
	if err := gitCommandWithCredential(repo, credentialHelper, req.CredentialEnv, "fetch", req.RepoURL, req.BaseBranch); err != nil {
		return "", err
	}
	branch := "yard/" + root
	if err := gitCommand(repo, "branch", branch, "FETCH_HEAD"); err != nil {
		// A retry after branch creation can safely reuse the captured branch.
		if _, statErr := exec.Command("git", "-C", repo, "show-ref", "--verify", "refs/heads/"+branch).Output(); statErr != nil {
			return "", err
		}
	}
	if err := gitCommand(repo, "worktree", "add", path, branch); err != nil {
		if _, statErr := os.Stat(filepath.Join(path, ".git")); statErr != nil {
			return "", err
		}
	}
	return path, nil
}
func removeGitWorktree(home, orgID string, req gitWorktreeRemoveFrame) error {
	unlock := lockGitTeam(orgID + "/" + req.TeamID)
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
	if err := gitCommand(repo, "worktree", "remove", "--force", path); err != nil {
		if _, statErr := os.Stat(path); !os.IsNotExist(statErr) {
			return err
		}
	}
	return gitCommand(repo, "worktree", "prune")
}
