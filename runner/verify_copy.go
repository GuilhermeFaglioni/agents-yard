package main

import (
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
)

// copyVerifyRoots mirrors selected runner roots beneath a private temporary
// directory. The mirror keeps each root's runner-relative path so rewritten
// paths in the verifier prompt keep their layout. Symlinks are skipped so
// versioned links cannot escape the source roots.
func copyVerifyRoots(runnerHome string, relatives []string) (string, func() error, error) {
	dest, err := os.MkdirTemp("", "agents-yard-verify-*")
	if err != nil {
		return "", nil, err
	}
	cleanup := func() error {
		permissionsErr := makeVerifyDirectoriesRemovable(dest)
		removeErr := os.RemoveAll(dest)
		if permissionsErr != nil {
			return permissionsErr
		}
		return removeErr
	}
	runnerHome, err = filepath.Abs(runnerHome)
	if err != nil {
		_ = cleanup()
		return "", nil, err
	}
	if resolved, resolveErr := filepath.EvalSymlinks(runnerHome); resolveErr == nil {
		runnerHome = resolved
	}
	seen := make(map[string]struct{}, len(relatives))
	for _, relative := range relatives {
		clean := filepath.Clean(filepath.FromSlash(relative))
		if !filepath.IsLocal(clean) || clean == "." || strings.Contains(relative, "\\") {
			_ = cleanup()
			return "", nil, fmt.Errorf("invalid verify root")
		}
		if _, ok := seen[clean]; ok {
			continue
		}
		seen[clean] = struct{}{}
		source := filepath.Join(runnerHome, clean)
		target := filepath.Join(dest, clean)
		isTaskRoot := strings.HasPrefix(clean, "tasks"+string(filepath.Separator))
		if isTaskRoot {
			if err := rejectSymlinkPathAllowMissing(runnerHome, clean); err != nil {
				_ = cleanup()
				return "", nil, err
			}
		} else if err := rejectSymlinkPath(runnerHome, clean); err != nil {
			_ = cleanup()
			return "", nil, err
		}
		info, err := os.Lstat(source)
		if isTaskRoot && os.IsNotExist(err) {
			if err := os.MkdirAll(target, 0700); err != nil {
				_ = cleanup()
				return "", nil, err
			}
			continue
		}
		if err != nil {
			_ = cleanup()
			return "", nil, err
		}
		if !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
			_ = cleanup()
			return "", nil, fmt.Errorf("verify root is not a real directory")
		}
		err = filepath.WalkDir(source, func(path string, entry os.DirEntry, walkErr error) error {
			if walkErr != nil {
				return walkErr
			}
			rel, err := filepath.Rel(source, path)
			if err != nil {
				return err
			}
			to := filepath.Join(target, rel)
			if entry.Type()&os.ModeSymlink != 0 {
				return nil
			}
			if entry.IsDir() {
				return os.MkdirAll(to, 0700)
			}
			fileInfo, err := entry.Info()
			if err != nil {
				return err
			}
			if !fileInfo.Mode().IsRegular() {
				return fmt.Errorf("unsupported file in verify root: %s", rel)
			}
			if err := os.MkdirAll(filepath.Dir(to), 0700); err != nil {
				return err
			}
			in, err := os.Open(path)
			if err != nil {
				return err
			}
			// Keep the copy owner-readable and writable, and preserve executable
			// bits so verifiers can run scripts in the copy.
			mode := os.FileMode(0600) | (fileInfo.Mode().Perm() & 0111)
			out, err := os.OpenFile(to, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, mode)
			if err != nil {
				_ = in.Close()
				return err
			}
			_, copyErr := io.Copy(out, in)
			inCloseErr := in.Close()
			closeErr := out.Close()
			if copyErr != nil {
				return copyErr
			}
			if inCloseErr != nil {
				return inCloseErr
			}
			return closeErr
		})
		if err != nil {
			_ = cleanup()
			return "", nil, err
		}
	}
	return dest, cleanup, nil
}

func makeVerifyDirectoriesRemovable(root string) error {
	info, err := os.Lstat(root)
	if err != nil {
		return err
	}
	if !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
		return nil
	}
	if err := os.Chmod(root, 0700); err != nil {
		return err
	}
	entries, err := os.ReadDir(root)
	if err != nil {
		return err
	}
	for _, entry := range entries {
		if entry.IsDir() && entry.Type()&os.ModeSymlink == 0 {
			if err := makeVerifyDirectoriesRemovable(filepath.Join(root, entry.Name())); err != nil {
				return err
			}
		}
	}
	return nil
}

func rejectSymlinkPathAllowMissing(root, relative string) error {
	current := root
	parts := strings.Split(filepath.ToSlash(relative), "/")
	for index, component := range parts {
		current = filepath.Join(current, component)
		info, err := os.Lstat(current)
		if os.IsNotExist(err) {
			return nil
		}
		if err != nil {
			return err
		}
		if info.Mode()&os.ModeSymlink != 0 {
			return fmt.Errorf("symlink in verify root path")
		}
		if index < len(parts)-1 && !info.IsDir() {
			return fmt.Errorf("verify root path contains a non-directory")
		}
	}
	return nil
}

func rejectSymlinkPath(root, relative string) error {
	current := root
	for _, component := range strings.Split(filepath.ToSlash(relative), "/") {
		current = filepath.Join(current, component)
		info, err := os.Lstat(current)
		if err != nil {
			return err
		}
		if info.Mode()&os.ModeSymlink != 0 {
			return fmt.Errorf("symlink in verify root path")
		}
		if current != filepath.Join(root, relative) && !info.IsDir() {
			return fmt.Errorf("verify root path contains a non-directory")
		}
	}
	return nil
}

func validateVerifyRoot(orgID, relative string) error {
	if strings.Contains(relative, "\\") || strings.ContainsRune(relative, '\x00') || filepath.IsAbs(relative) {
		return fmt.Errorf("invalid verify root")
	}
	parts := strings.Split(relative, "/")
	if len(parts) == 2 && parts[0] == "tasks" && len(parts[1]) == 12 {
		for _, r := range parts[1] {
			if !(r >= '0' && r <= '9' || r >= 'a' && r <= 'f' || r == '-') {
				return fmt.Errorf("invalid verify task root")
			}
		}
		return nil
	}
	if len(parts) == 4 && parts[0] == "orgs" && parts[1] == orgID {
		if parts[2] == "teams" && safeVerifyID(parts[3], 1) {
			return nil
		}
		if parts[2] == "agents" && safeVerifyID(parts[3], 8) {
			return nil
		}
	}
	if len(parts) == 6 && parts[0] == "orgs" && parts[1] == orgID && parts[2] == "teams" && safeVerifyID(parts[3], 1) && parts[4] == "worktrees" && safeVerifyID(parts[5], 12) {
		return nil
	}
	return fmt.Errorf("verify root is outside the organization workspace")
}

func safeVerifyID(value string, minLength int) bool {
	if len(value) < minLength || len(value) > 128 {
		return false
	}
	for _, r := range value {
		if !(r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '_' || r == '-') {
			return false
		}
	}
	return true
}

func rewriteVerifyPaths(prompt, runnerHome, copyRoot string, roots []string) string {
	runnerHomes := []string{runnerHome}
	if absolute, err := filepath.Abs(runnerHome); err == nil && absolute != runnerHome {
		runnerHomes = append(runnerHomes, absolute)
	}
	if resolved, err := filepath.EvalSymlinks(runnerHome); err == nil {
		if !containsString(runnerHomes, resolved) {
			runnerHomes = append(runnerHomes, resolved)
		}
	}
	placeholders := make([]string, len(roots))
	for index, relative := range roots {
		placeholders[index] = fmt.Sprintf("__AGENTS_YARD_VERIFY_ROOT_%d__", index)
		for _, home := range runnerHomes {
			real := filepath.Join(home, filepath.FromSlash(relative))
			prompt = strings.ReplaceAll(prompt, real, placeholders[index])
		}
	}
	for _, relative := range roots {
		copy := filepath.Join(copyRoot, filepath.FromSlash(relative))
		prompt = strings.ReplaceAll(prompt, relative, copy)
	}
	for index, relative := range roots {
		copy := filepath.Join(copyRoot, filepath.FromSlash(relative))
		prompt = strings.ReplaceAll(prompt, placeholders[index], copy)
	}
	return prompt
}

func containsString(values []string, target string) bool {
	for _, value := range values {
		if value == target {
			return true
		}
	}
	return false
}
