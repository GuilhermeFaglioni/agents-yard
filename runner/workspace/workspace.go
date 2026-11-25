package workspace

import (
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

const MaxFileBytes = 10 * 1024 * 1024

var safeID = regexp.MustCompile(`^[A-Za-z0-9_-]{1,128}$`)
var safeAgentHandle = regexp.MustCompile(`^[a-z0-9_]{2,32}$`)
var safeAgentID = regexp.MustCompile(`^[A-Za-z0-9_-]{8,128}$`)
var turnSkillWorkdirLocks = struct {
	sync.Mutex
	entries map[string]*turnSkillLock
}{entries: make(map[string]*turnSkillLock)}

type turnSkillLock struct {
	gate  chan struct{}
	users int
}

// LockTurnSkills serializes cleanup of the legacy .claude/skills trees at the
// given paths. Every path is resolved and keys are acquired in sorted order so
// overlapping cleanup windows cannot deadlock.
func LockTurnSkills(ctx context.Context, workDirs ...string) (func(), error) {
	if ctx == nil {
		ctx = context.Background()
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if len(workDirs) == 0 {
		return nil, fmt.Errorf("at least one skills cleanup path is required")
	}
	keys := make([]string, 0, len(workDirs))
	seen := make(map[string]struct{}, len(workDirs))
	for _, workDir := range workDirs {
		key, err := filepath.EvalSymlinks(workDir)
		if err != nil {
			return nil, fmt.Errorf("resolve skills cleanup path: %w", err)
		}
		key, err = filepath.Abs(key)
		if err != nil {
			return nil, err
		}
		key = filepath.Clean(key)
		if _, ok := seen[key]; ok {
			continue
		}
		seen[key] = struct{}{}
		keys = append(keys, key)
	}
	slices.Sort(keys)

	var unlocks []func()
	for _, key := range keys {
		unlock, err := lockTurnSkillPath(ctx, key)
		if err != nil {
			for index := len(unlocks) - 1; index >= 0; index-- {
				unlocks[index]()
			}
			return nil, err
		}
		unlocks = append(unlocks, unlock)
	}
	var once sync.Once
	return func() {
		once.Do(func() {
			for index := len(unlocks) - 1; index >= 0; index-- {
				unlocks[index]()
			}
		})
	}, nil
}

func lockTurnSkillPath(ctx context.Context, key string) (func(), error) {
	turnSkillWorkdirLocks.Lock()
	lock := turnSkillWorkdirLocks.entries[key]
	if lock == nil {
		lock = &turnSkillLock{gate: make(chan struct{}, 1)}
		turnSkillWorkdirLocks.entries[key] = lock
	}
	lock.users++
	turnSkillWorkdirLocks.Unlock()

	select {
	case lock.gate <- struct{}{}:
		if err := ctx.Err(); err != nil {
			<-lock.gate
			releaseTurnSkillLockRef(key, lock)
			return nil, err
		}
		var once sync.Once
		return func() {
			once.Do(func() {
				<-lock.gate
				releaseTurnSkillLockRef(key, lock)
			})
		}, nil
	case <-ctx.Done():
		releaseTurnSkillLockRef(key, lock)
		return nil, ctx.Err()
	}
}

func releaseTurnSkillLockRef(key string, lock *turnSkillLock) {
	turnSkillWorkdirLocks.Lock()
	lock.users--
	if lock.users == 0 && turnSkillWorkdirLocks.entries[key] == lock {
		delete(turnSkillWorkdirLocks.entries, key)
	}
	turnSkillWorkdirLocks.Unlock()
}

type Root struct {
	Kind string
	ID   string
}

type Entry struct {
	Name       string
	Kind       string
	Size       int64
	ModifiedAt string
}

type Error struct {
	Code    string
	Message string
}

func (err *Error) Error() string { return err.Message }

type MigrationWarning struct {
	LegacyPath string
	ActivePath string
}

type SkillFile struct {
	Name     string
	Contents []byte
}

// PrepareExecution creates and validates the organization-scoped cwd and addDirs.
// The separate tasks/<id> root remains supported for task drafts.
func PrepareExecution(home, orgID, agentID, handle, cwd string, addDirs []string) (string, []string, []string, *MigrationWarning, error) {
	if err := EnsureOrg(home, orgID); err != nil {
		return "", nil, nil, nil, err
	}
	_, warning, err := PrepareAgent(home, orgID, agentID, handle)
	if err != nil {
		return "", nil, nil, nil, err
	}
	base, err := runnerHome(home)
	if err != nil {
		return "", nil, nil, warning, err
	}
	workDir, err := ensureAllowedDirectory(base, orgID, cwd)
	if err != nil {
		return "", nil, nil, warning, err
	}
	resolved := make([]string, 0, len(addDirs))
	taskDirs := make([]string, 0, len(addDirs))
	seen := make(map[string]struct{}, len(addDirs))
	for _, relative := range addDirs {
		var path string
		if strings.HasPrefix(relative, "tasks/") {
			path, err = ensureTaskDirectory(base, relative)
			if err == nil {
				taskDirs = append(taskDirs, path)
			}
		} else {
			path, err = ensureAllowedDirectory(base, orgID, relative)
		}
		if err != nil {
			return "", nil, nil, warning, err
		}
		if _, exists := seen[path]; exists {
			continue
		}
		seen[path] = struct{}{}
		resolved = append(resolved, path)
	}
	return workDir, resolved, taskDirs, warning, nil
}

func ensureAllowedDirectory(base, orgID, relative string) (string, error) {
	if strings.Contains(relative, "\\") || filepath.IsAbs(relative) {
		return "", fileError("invalid_path", "runner path must be relative")
	}
	parts := strings.Split(relative, "/")
	if len(parts) < 3 || parts[0] != "orgs" || parts[1] != orgID {
		return "", fileError("invalid_path", "runner path is outside the organization")
	}
	if len(parts) == 4 {
		return ensureScopedDirectory(base, orgID, parts)
	}
	if len(parts) == 6 && parts[2] == "teams" && parts[4] == "worktrees" && safeID.MatchString(parts[3]) && safeID.MatchString(parts[5]) {
		// Worktrees are created only by git.worktree.create. Validate every
		// existing component without creating directories here.
		path := filepath.Join(base, filepath.FromSlash(relative))
		current := base
		for _, part := range parts {
			current = filepath.Join(current, part)
			info, err := os.Lstat(current)
			if err != nil {
				return "", fileError("invalid_path", "dev worktree does not exist")
			}
			if info.Mode()&os.ModeSymlink != 0 || !info.IsDir() {
				return "", fileError("invalid_path", "dev worktree path is unsafe")
			}
		}
		return path, nil
	}
	if len(parts) != 3 {
		return "", fileError("invalid_path", "runner path is not an allowed root")
	}
	var directory string
	switch parts[2] {
	case "workspace":
		directory = filepath.Join(base, "orgs", orgID, "workspace")
	default:
		return "", fileError("invalid_path", "runner path is not an allowed root")
	}
	if err := ensurePrivateDirectory(directory); err != nil {
		return "", err
	}
	return directory, nil
}

func ensureScopedDirectory(base, orgID string, parts []string) (string, error) {
	if len(parts) != 4 || parts[0] != "orgs" || parts[1] != orgID {
		return "", fileError("invalid_path", "runner path is outside the organization")
	}
	var parent string
	switch parts[2] {
	case "teams":
		if !safeID.MatchString(parts[3]) {
			return "", fileError("invalid_path", "invalid team path")
		}
		parent = filepath.Join(base, "orgs", orgID, "teams")
	case "agents":
		if !safeAgentID.MatchString(parts[3]) {
			return "", fileError("invalid_path", "invalid agent path")
		}
		parent = filepath.Join(base, "orgs", orgID, "agents")
	default:
		return "", fileError("invalid_path", "runner path is not an allowed root")
	}
	if err := ensurePrivateDirectory(parent); err != nil {
		return "", err
	}
	directory := filepath.Join(parent, parts[3])
	if err := ensurePrivateDirectory(directory); err != nil {
		return "", err
	}
	return directory, nil
}

func ensureTaskDirectory(base, relative string) (string, error) {
	parts := strings.Split(relative, "/")
	if len(parts) != 2 || parts[0] != "tasks" || !safeID.MatchString(parts[1]) {
		return "", fileError("invalid_path", "task path must be tasks/<id>")
	}
	tasksRoot := filepath.Join(base, "tasks")
	if err := ensurePrivateDirectory(tasksRoot); err != nil {
		return "", err
	}
	directory := filepath.Join(tasksRoot, parts[1])
	if err := ensurePrivateDirectory(directory); err != nil {
		return "", err
	}
	return directory, nil
}

func fileError(code, message string) error {
	return &Error{Code: code, Message: message}
}

func EnsureOrg(home, orgID string) error {
	if !safeID.MatchString(orgID) {
		return fileError("invalid_path", "invalid organization id")
	}
	base, err := runnerHome(home)
	if err != nil {
		return err
	}
	orgs := filepath.Join(base, "orgs")
	orgRoot := filepath.Join(orgs, orgID)
	for _, directory := range []string{
		orgs, orgRoot,
		filepath.Join(orgRoot, "workspace"),
		filepath.Join(orgRoot, "teams"),
		filepath.Join(orgRoot, "agents"),
		filepath.Join(orgRoot, "skills"),
	} {
		if err := ensurePrivateDirectory(directory); err != nil {
			return err
		}
	}
	return nil
}

func PrepareAgent(home, orgID, agentID, handle string) (string, *MigrationWarning, error) {
	if !safeAgentID.MatchString(agentID) || !safeAgentHandle.MatchString(handle) {
		return "", nil, fileError("invalid_path", "invalid agent identity")
	}
	if err := EnsureOrg(home, orgID); err != nil {
		return "", nil, err
	}
	base, err := runnerHome(home)
	if err != nil {
		return "", nil, err
	}
	destination := filepath.Join(base, "orgs", orgID, "agents", agentID)
	legacyRoot := filepath.Join(base, "agents")
	if err := ensurePrivateDirectory(legacyRoot); err != nil {
		return "", nil, err
	}
	legacy := filepath.Join(legacyRoot, handle+"-"+agentID[:8])
	legacyInfo, legacyErr := os.Lstat(legacy)
	destinationInfo, destinationErr := os.Lstat(destination)
	if legacyErr != nil && !errors.Is(legacyErr, os.ErrNotExist) {
		return "", nil, mapFileError(legacyErr)
	}
	if destinationErr != nil && !errors.Is(destinationErr, os.ErrNotExist) {
		return "", nil, mapFileError(destinationErr)
	}
	legacyExists := legacyErr == nil
	destinationExists := destinationErr == nil
	if legacyExists && (legacyInfo.Mode()&os.ModeSymlink != 0 || !legacyInfo.IsDir()) {
		return "", nil, fileError("invalid_path", "legacy agent path must be a real directory")
	}
	if destinationExists && (destinationInfo.Mode()&os.ModeSymlink != 0 || !destinationInfo.IsDir()) {
		return "", nil, fileError("invalid_path", "agent path must be a real directory")
	}
	if legacyExists && !destinationExists {
		if err := os.Rename(legacy, destination); err != nil {
			return "", nil, mapFileError(err)
		}
		if err := os.Chmod(destination, 0700); err != nil {
			return "", nil, err
		}
		return destination, nil, nil
	}
	if legacyExists && destinationExists {
		legacyCopy, err := unusedLegacyPath(legacy)
		if err != nil {
			return "", nil, err
		}
		if err := os.Rename(legacy, legacyCopy); err != nil {
			return "", nil, mapFileError(err)
		}
		if err := os.Chmod(legacyCopy, 0700); err != nil {
			return "", nil, err
		}
		return destination, &MigrationWarning{LegacyPath: legacyCopy, ActivePath: destination}, nil
	}
	if !destinationExists {
		if err := ensurePrivateDirectory(destination); err != nil {
			return "", nil, err
		}
	}
	if err := os.Chmod(destination, 0700); err != nil {
		return "", nil, err
	}
	return destination, nil, nil
}

// MaterializeTurnSkill writes one eligible skill at the path listed in the
// system prompt. The caller must remove the returned directory when the turn ends.
func MaterializeTurnSkill(workDir, skillID, instructions string, files []SkillFile) (string, error) {
	if !safeID.MatchString(skillID) {
		return "", fileError("invalid_path", "invalid skill id")
	}
	if len(instructions) == 0 || len(instructions) > 64*1024 {
		return "", fileError("too_large", "skill instructions must be between 1 byte and 64 KiB")
	}
	claudeDir := filepath.Join(workDir, ".claude")
	if err := ensurePrivateDirectory(claudeDir); err != nil {
		return "", err
	}
	skillsDir := filepath.Join(claudeDir, "skills")
	if err := ensurePrivateDirectory(skillsDir); err != nil {
		return "", err
	}
	root := filepath.Join(skillsDir, skillID)
	if _, err := os.Lstat(root); err == nil {
		return "", fileError("invalid_path", "turn skill path already exists")
	} else if !errors.Is(err, os.ErrNotExist) {
		return "", mapFileError(err)
	}
	if err := ensurePrivateDirectory(root); err != nil {
		return "", err
	}
	if err := atomicWrite(root, "SKILL.md", []byte(instructions)); err != nil {
		_ = os.RemoveAll(root)
		return "", err
	}
	seen := map[string]struct{}{"skill.md": {}}
	total := len(instructions)
	if len(files) > 100 {
		_ = os.RemoveAll(root)
		return "", fileError("too_large", "skill has too many files")
	}
	for _, file := range files {
		parts, err := skillPathParts(file.Name)
		if err != nil {
			_ = os.RemoveAll(root)
			return "", err
		}
		key := strings.ToLower(strings.Join(parts, "/"))
		if _, ok := seen[key]; ok {
			_ = os.RemoveAll(root)
			return "", fileError("invalid_path", "duplicate skill file name")
		}
		seen[key] = struct{}{}
		if len(file.Contents) > 256*1024 {
			_ = os.RemoveAll(root)
			return "", fileError("too_large", "skill file exceeds 256 KiB")
		}
		total += len(file.Contents)
		if total > 1024*1024 {
			_ = os.RemoveAll(root)
			return "", fileError("too_large", "skill files exceed 1 MiB")
		}
		if !utf8.Valid(file.Contents) || strings.IndexByte(string(file.Contents), 0) >= 0 {
			_ = os.RemoveAll(root)
			return "", fileError("invalid_path", "skill files must be UTF-8 text")
		}
		parent := root
		for _, part := range parts[:len(parts)-1] {
			parent = filepath.Join(parent, part)
			if err := ensurePrivateDirectory(parent); err != nil {
				_ = os.RemoveAll(root)
				return "", err
			}
		}
		if err := atomicWrite(parent, parts[len(parts)-1], file.Contents); err != nil {
			_ = os.RemoveAll(root)
			return "", err
		}
	}
	if err := makeTurnSkillReadOnly(root); err != nil {
		_ = removeTurnSkillEntry(root)
		return "", err
	}
	return root, nil
}

func makeTurnSkillReadOnly(root string) error {
	directories := []string{}
	err := filepath.WalkDir(root, func(path string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		info, err := os.Lstat(path)
		if err != nil {
			return err
		}
		if info.Mode()&os.ModeSymlink != 0 {
			return fileError("invalid_path", "materialized skill contains a symlink")
		}
		if info.IsDir() {
			directories = append(directories, path)
			return nil
		}
		if !info.Mode().IsRegular() {
			return fileError("invalid_path", "materialized skill contains a special file")
		}
		return os.Chmod(path, 0400)
	})
	if err != nil {
		return mapFileError(err)
	}
	for index := len(directories) - 1; index >= 0; index-- {
		if err := os.Chmod(directories[index], 0500); err != nil {
			return mapFileError(err)
		}
	}
	return nil
}

// CleanTurnSkills removes stale or agent-created children without following symlinks.
// A nil provided map removes all children, as needed before starting a new turn.
func CleanTurnSkills(workDir string, provided map[string]struct{}) error {
	claudeDir := filepath.Join(workDir, ".claude")
	claudeInfo, err := os.Lstat(claudeDir)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return mapFileError(err)
	}
	if claudeInfo.Mode()&os.ModeSymlink != 0 || !claudeInfo.IsDir() {
		return mapFileError(os.Remove(claudeDir))
	}
	if err := os.Chmod(claudeDir, 0700); err != nil {
		return mapFileError(err)
	}
	skillsDir := filepath.Join(claudeDir, "skills")
	skillsInfo, err := os.Lstat(skillsDir)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return mapFileError(err)
	}
	if skillsInfo.Mode()&os.ModeSymlink != 0 || !skillsInfo.IsDir() {
		return mapFileError(os.Remove(skillsDir))
	}
	if err := os.Chmod(skillsDir, 0700); err != nil {
		return mapFileError(err)
	}
	entries, err := os.ReadDir(skillsDir)
	if err != nil {
		return mapFileError(err)
	}
	for _, entry := range entries {
		child := filepath.Join(skillsDir, entry.Name())
		info, err := os.Lstat(child)
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return mapFileError(err)
		}
		if _, keep := provided[entry.Name()]; keep && info.Mode()&os.ModeSymlink == 0 && info.IsDir() {
			continue
		}
		if err := removeTurnSkillEntry(child); err != nil {
			return err
		}
	}
	return nil
}

func removeTurnSkillEntry(path string) error {
	info, err := os.Lstat(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return mapFileError(err)
	}
	if info.Mode()&os.ModeSymlink != 0 || !info.IsDir() {
		return mapFileError(os.Remove(path))
	}
	err = filepath.WalkDir(path, func(current string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		item, err := os.Lstat(current)
		if err != nil {
			return err
		}
		if item.Mode()&os.ModeSymlink != 0 {
			return nil
		}
		if item.IsDir() {
			return os.Chmod(current, 0700)
		}
		if item.Mode().IsRegular() {
			return os.Chmod(current, 0600)
		}
		return nil
	})
	if err != nil {
		return mapFileError(err)
	}
	return mapFileError(os.RemoveAll(path))
}

func RemoveTurnSkill(workDir, skillID string) error {
	if !safeID.MatchString(skillID) {
		return fileError("invalid_path", "invalid skill id")
	}
	root := filepath.Join(workDir, ".claude", "skills", skillID)
	if info, err := os.Lstat(root); err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		return mapFileError(err)
	} else if info.Mode()&os.ModeSymlink != 0 || !info.IsDir() {
		return fileError("invalid_path", "turn skill path is not a real directory")
	}
	return removeTurnSkillEntry(root)
}

func skillPathParts(name string) ([]string, error) {
	if name == "" || strings.Contains(name, "\\") || strings.ContainsRune(name, '\x00') || filepath.IsAbs(name) {
		return nil, fileError("invalid_path", "skill file name must be relative")
	}
	parts := strings.Split(name, "/")
	for _, part := range parts {
		if part == "" || part == "." || part == ".." || filepath.IsAbs(part) {
			return nil, fileError("invalid_path", "invalid skill file name")
		}
	}
	if strings.EqualFold(strings.Join(parts, "/"), "SKILL.md") {
		return nil, fileError("invalid_path", "SKILL.md is reserved for skill instructions")
	}
	return parts, nil
}

func atomicWrite(parent, name string, contents []byte) error {
	if err := requireDirectory(parent); err != nil {
		return err
	}
	target := filepath.Join(parent, name)
	if current, err := os.Lstat(target); err == nil {
		if current.Mode()&os.ModeSymlink != 0 || current.IsDir() || !current.Mode().IsRegular() {
			return fileError("invalid_path", "skill file path is not a regular file")
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return mapFileError(err)
	}
	file, err := os.CreateTemp(parent, ".yard-skill-write-*")
	if err != nil {
		return mapFileError(err)
	}
	temporary := file.Name()
	defer os.Remove(temporary)
	if err := file.Chmod(0600); err != nil {
		file.Close()
		return err
	}
	if _, err := file.Write(contents); err != nil {
		file.Close()
		return err
	}
	if err := file.Sync(); err != nil {
		file.Close()
		return err
	}
	if err := file.Close(); err != nil {
		return err
	}
	if err := os.Rename(temporary, target); err != nil {
		return mapFileError(err)
	}
	return syncDirectory(parent)
}

func unusedLegacyPath(source string) (string, error) {
	base := source + "-legado"
	for suffix := 1; ; suffix++ {
		candidate := base
		if suffix > 1 {
			candidate = fmt.Sprintf("%s-%d", base, suffix)
		}
		if _, err := os.Lstat(candidate); errors.Is(err, os.ErrNotExist) {
			return candidate, nil
		} else if err != nil {
			return "", mapFileError(err)
		}
	}
}

func List(home, orgID string, root Root, path string) ([]Entry, error) {
	rootDir, err := rootPath(home, orgID, root)
	if err != nil {
		return nil, err
	}
	target, parts, err := resolve(rootDir, path, true)
	if err != nil {
		return nil, err
	}
	if err := rejectSymlinkComponents(rootDir, parts, true); err != nil {
		return nil, err
	}
	info, err := os.Stat(target)
	if errors.Is(err, os.ErrNotExist) {
		return nil, fileError("not_found", "path not found")
	}
	if err != nil {
		return nil, mapFileError(err)
	}
	if !info.IsDir() {
		return nil, fileError("invalid_path", "path is not a directory")
	}
	children, err := os.ReadDir(target)
	if err != nil {
		return nil, mapFileError(err)
	}
	entries := make([]Entry, 0, len(children))
	for _, child := range children {
		childInfo, err := os.Lstat(filepath.Join(target, child.Name()))
		if err != nil {
			return nil, mapFileError(err)
		}
		kind := "file"
		switch {
		case childInfo.Mode()&os.ModeSymlink != 0:
			kind = "symlink"
		case childInfo.IsDir():
			kind = "directory"
		case !childInfo.Mode().IsRegular():
			return nil, fileError("permission_denied", "unsupported filesystem entry")
		}
		entries = append(entries, Entry{
			Name:       child.Name(),
			Kind:       kind,
			Size:       childInfo.Size(),
			ModifiedAt: childInfo.ModTime().UTC().Format(time.RFC3339Nano),
		})
	}
	return entries, nil
}

func Read(home, orgID string, root Root, path string) ([]byte, error) {
	rootDir, err := rootPath(home, orgID, root)
	if err != nil {
		return nil, err
	}
	target, parts, err := resolve(rootDir, path, false)
	if err != nil {
		return nil, err
	}
	if err := rejectSymlinkComponents(rootDir, parts, false); err != nil {
		return nil, err
	}
	info, err := os.Stat(target)
	if errors.Is(err, os.ErrNotExist) {
		return nil, fileError("not_found", "file not found")
	}
	if err != nil {
		return nil, mapFileError(err)
	}
	if !info.Mode().IsRegular() {
		return nil, fileError("invalid_path", "path is not a regular file")
	}
	if info.Size() > MaxFileBytes {
		return nil, fileError("too_large", "file exceeds 10 MiB")
	}
	file, err := os.Open(target)
	if err != nil {
		return nil, mapFileError(err)
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, MaxFileBytes+1))
	if err != nil {
		return nil, mapFileError(err)
	}
	if len(data) > MaxFileBytes {
		return nil, fileError("too_large", "file exceeds 10 MiB")
	}
	return data, nil
}

func Write(home, orgID string, root Root, path string, contents []byte) (Entry, error) {
	if len(contents) > MaxFileBytes {
		return Entry{}, fileError("too_large", "file exceeds 10 MiB")
	}
	rootDir, err := rootPath(home, orgID, root)
	if err != nil {
		return Entry{}, err
	}
	target, parts, err := resolve(rootDir, path, false)
	if err != nil {
		return Entry{}, err
	}
	if isReadOnly(parts) {
		return Entry{}, fileError("read_only", "path is read-only")
	}
	if err := rejectSymlinkComponents(rootDir, parts[:len(parts)-1], false); err != nil {
		return Entry{}, err
	}
	parent := filepath.Dir(target)
	if err := requireDirectory(parent); err != nil {
		return Entry{}, err
	}
	if current, err := os.Lstat(target); err == nil {
		if current.Mode()&os.ModeSymlink != 0 {
			return Entry{}, fileError("invalid_path", "symlink path is not allowed")
		}
		if current.IsDir() {
			return Entry{}, fileError("invalid_path", "path is a directory")
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return Entry{}, mapFileError(err)
	}
	file, err := os.CreateTemp(parent, ".yard-write-*")
	if err != nil {
		return Entry{}, mapFileError(err)
	}
	tempPath := file.Name()
	defer os.Remove(tempPath)
	if err := file.Chmod(0600); err != nil {
		file.Close()
		return Entry{}, err
	}
	if _, err := file.Write(contents); err != nil {
		file.Close()
		return Entry{}, err
	}
	if err := file.Sync(); err != nil {
		file.Close()
		return Entry{}, err
	}
	if err := file.Close(); err != nil {
		return Entry{}, err
	}
	if err := os.Rename(tempPath, target); err != nil {
		return Entry{}, mapFileError(err)
	}
	if err := syncDirectory(parent); err != nil {
		return Entry{}, err
	}
	return entryFor(target)
}

func Delete(home, orgID string, root Root, path string) error {
	rootDir, err := rootPath(home, orgID, root)
	if err != nil {
		return err
	}
	target, parts, err := resolve(rootDir, path, false)
	if err != nil {
		return err
	}
	if len(parts) == 0 {
		return fileError("invalid_path", "root cannot be deleted")
	}
	if isReadOnly(parts) {
		return fileError("read_only", "path is read-only")
	}
	if err := rejectSymlinkComponents(rootDir, parts, false); err != nil {
		return err
	}
	info, err := os.Lstat(target)
	if errors.Is(err, os.ErrNotExist) {
		return fileError("not_found", "path not found")
	}
	if err != nil {
		return mapFileError(err)
	}
	if info.IsDir() {
		protected, err := containsReadOnlyDirectory(target)
		if err != nil {
			return err
		}
		if protected {
			return fileError("read_only", "directory contains read-only data")
		}
	}
	return mapFileError(os.RemoveAll(target))
}

func Mkdir(home, orgID string, root Root, path string) (Entry, error) {
	rootDir, err := rootPath(home, orgID, root)
	if err != nil {
		return Entry{}, err
	}
	target, parts, err := resolve(rootDir, path, false)
	if err != nil {
		return Entry{}, err
	}
	if len(parts) == 0 {
		return Entry{}, fileError("already_exists", "directory already exists")
	}
	if isReadOnly(parts) {
		return Entry{}, fileError("read_only", "path is read-only")
	}
	if err := rejectSymlinkComponents(rootDir, parts[:len(parts)-1], false); err != nil {
		return Entry{}, err
	}
	if err := requireDirectory(filepath.Dir(target)); err != nil {
		return Entry{}, err
	}
	if err := os.Mkdir(target, 0700); err != nil {
		if errors.Is(err, os.ErrExist) {
			return Entry{}, fileError("already_exists", "path already exists")
		}
		return Entry{}, mapFileError(err)
	}
	return entryFor(target)
}

func Move(home, orgID string, root Root, from, to string) error {
	rootDir, err := rootPath(home, orgID, root)
	if err != nil {
		return err
	}
	source, sourceParts, err := resolve(rootDir, from, false)
	if err != nil {
		return err
	}
	destination, destinationParts, err := resolve(rootDir, to, false)
	if err != nil {
		return err
	}
	if len(sourceParts) == 0 || len(destinationParts) == 0 {
		return fileError("invalid_path", "root cannot be moved")
	}
	if isReadOnly(sourceParts) || isReadOnly(destinationParts) {
		return fileError("read_only", "path is read-only")
	}
	if err := rejectSymlinkComponents(rootDir, sourceParts, false); err != nil {
		return err
	}
	sourceInfo, err := os.Lstat(source)
	if errors.Is(err, os.ErrNotExist) {
		return fileError("not_found", "source path not found")
	}
	if err != nil {
		return mapFileError(err)
	}
	if sourceInfo.Mode()&os.ModeSymlink != 0 {
		return fileError("invalid_path", "symlink path is not allowed")
	}
	if sourceInfo.IsDir() {
		relative, relErr := filepath.Rel(source, destination)
		if relErr == nil && relative != ".." && !strings.HasPrefix(relative, ".."+string(filepath.Separator)) && !filepath.IsAbs(relative) {
			return fileError("invalid_path", "directory cannot be moved into its descendant")
		}
	}
	if err := rejectSymlinkComponents(rootDir, destinationParts[:len(destinationParts)-1], false); err != nil {
		return err
	}
	if sourceInfo.IsDir() {
		protected, err := containsReadOnlyDirectory(source)
		if err != nil {
			return err
		}
		if protected {
			return fileError("read_only", "directory contains read-only data")
		}
	}
	if err := requireDirectory(filepath.Dir(destination)); err != nil {
		return err
	}
	if _, err := os.Lstat(destination); err == nil {
		return fileError("already_exists", "destination already exists")
	} else if !errors.Is(err, os.ErrNotExist) {
		return mapFileError(err)
	}
	return mapFileError(os.Rename(source, destination))
}

func rootPath(home, orgID string, root Root) (string, error) {
	if err := EnsureOrg(home, orgID); err != nil {
		return "", err
	}
	base, err := runnerHome(home)
	if err != nil {
		return "", err
	}
	orgRoot := filepath.Join(base, "orgs", orgID)
	var path string
	switch root.Kind {
	case "workspace":
		if root.ID != "" {
			return "", fileError("invalid_path", "workspace root has no id")
		}
		path = filepath.Join(orgRoot, "workspace")
	case "team":
		if !safeID.MatchString(root.ID) {
			return "", fileError("invalid_path", "invalid team id")
		}
		path = filepath.Join(orgRoot, "teams", root.ID)
	case "agent":
		if !safeAgentID.MatchString(root.ID) {
			return "", fileError("invalid_path", "invalid agent id")
		}
		path = filepath.Join(orgRoot, "agents", root.ID)
	default:
		return "", fileError("invalid_path", "unknown file root")
	}
	if err := ensurePrivateDirectory(path); err != nil {
		return "", err
	}
	return path, nil
}

func resolve(root, path string, allowEmpty bool) (string, []string, error) {
	if strings.Contains(path, "\\") || filepath.IsAbs(path) || strings.ContainsRune(path, '\x00') {
		return "", nil, fileError("invalid_path", "path must be relative")
	}
	if path == "" {
		if !allowEmpty {
			return "", nil, fileError("invalid_path", "path is required")
		}
		return root, nil, nil
	}
	parts := strings.Split(path, "/")
	for _, part := range parts {
		if part == "" || part == "." || part == ".." || filepath.IsAbs(part) {
			return "", nil, fileError("invalid_path", "invalid path segment")
		}
	}
	return filepath.Join(root, filepath.FromSlash(path)), parts, nil
}

func rejectSymlinkComponents(root string, parts []string, allowMissingLeaf bool) error {
	current := root
	for i, part := range parts {
		current = filepath.Join(current, part)
		info, err := os.Lstat(current)
		if errors.Is(err, os.ErrNotExist) && allowMissingLeaf && i == len(parts)-1 {
			return nil
		}
		if errors.Is(err, os.ErrNotExist) {
			return fileError("not_found", "path not found")
		}
		if err != nil {
			return mapFileError(err)
		}
		if info.Mode()&os.ModeSymlink != 0 {
			return fileError("invalid_path", "symlink path is not allowed")
		}
	}
	return nil
}

func isReadOnly(parts []string) bool {
	for _, part := range parts {
		switch part {
		case ".git", "node_modules", ".cache":
			return true
		}
	}
	return false
}

func containsReadOnlyDirectory(root string) (bool, error) {
	found := false
	err := filepath.WalkDir(root, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if path == root || entry.Type()&os.ModeSymlink != 0 {
			return nil
		}
		if entry.IsDir() && isReadOnly([]string{entry.Name()}) {
			found = true
			return filepath.SkipDir
		}
		return nil
	})
	if err != nil {
		return false, mapFileError(err)
	}
	return found, nil
}

func ensurePrivateDirectory(path string) error {
	if err := os.Mkdir(path, 0700); err != nil && !errors.Is(err, os.ErrExist) {
		if errors.Is(err, os.ErrNotExist) {
			if err := os.MkdirAll(path, 0700); err != nil {
				return err
			}
		} else {
			return mapFileError(err)
		}
	}
	info, err := os.Lstat(path)
	if err != nil {
		return mapFileError(err)
	}
	if info.Mode()&os.ModeSymlink != 0 || !info.IsDir() {
		return fileError("invalid_path", "filesystem root must be a real directory")
	}
	if err := os.Chmod(path, 0700); err != nil {
		return err
	}
	return nil
}

func runnerHome(home string) (string, error) {
	if home == "" {
		return "", fileError("internal", "runner home is unavailable")
	}
	abs, err := filepath.Abs(home)
	if err != nil {
		return "", err
	}
	if err := os.MkdirAll(abs, 0700); err != nil {
		return "", err
	}
	info, err := os.Lstat(abs)
	if err != nil {
		return "", mapFileError(err)
	}
	if info.Mode()&os.ModeSymlink != 0 || !info.IsDir() {
		return "", fileError("invalid_path", "runner home must be a real directory")
	}
	return abs, nil
}

func entryFor(path string) (Entry, error) {
	info, err := os.Lstat(path)
	if err != nil {
		return Entry{}, mapFileError(err)
	}
	kind := "file"
	if info.IsDir() {
		kind = "directory"
	}
	return Entry{Name: info.Name(), Kind: kind, Size: info.Size(), ModifiedAt: info.ModTime().UTC().Format(time.RFC3339Nano)}, nil
}

func requireDirectory(path string) error {
	info, err := os.Lstat(path)
	if errors.Is(err, os.ErrNotExist) {
		return fileError("not_found", "parent directory not found")
	}
	if err != nil {
		return mapFileError(err)
	}
	if info.Mode()&os.ModeSymlink != 0 {
		return fileError("invalid_path", "symlink parent is not allowed")
	}
	if !info.IsDir() {
		return fileError("invalid_path", "parent is not a directory")
	}
	return nil
}

func syncDirectory(path string) error {
	dir, err := os.Open(path)
	if err != nil {
		return err
	}
	defer dir.Close()
	return dir.Sync()
}

func mapFileError(err error) error {
	if err == nil {
		return nil
	}
	switch {
	case errors.Is(err, os.ErrPermission):
		return fileError("permission_denied", "permission denied")
	case errors.Is(err, os.ErrNotExist):
		return fileError("not_found", "path not found")
	case errors.Is(err, os.ErrExist):
		return fileError("already_exists", "path already exists")
	default:
		return err
	}
}
