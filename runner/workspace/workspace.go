package workspace

import (
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

const MaxFileBytes = 10 * 1024 * 1024

var safeID = regexp.MustCompile(`^[A-Za-z0-9_-]{1,128}$`)
var safeAgentHandle = regexp.MustCompile(`^[a-z0-9_]{2,32}$`)
var safeAgentID = regexp.MustCompile(`^[A-Za-z0-9_-]{8,128}$`)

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
	if err := rejectSymlinkComponents(rootDir, destinationParts[:len(destinationParts)-1], false); err != nil {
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
