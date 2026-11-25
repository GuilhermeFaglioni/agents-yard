package main

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"golang.org/x/sys/unix"
)

func acquireRunnerHomeLockAndSweep(runnerHome string) (func(), error) {
	runnerHome, err := filepath.Abs(runnerHome)
	if err != nil || hasGlobMeta(runnerHome) {
		return nil, fmt.Errorf("invalid RUNNER_HOME")
	}
	if err := os.MkdirAll(runnerHome, 0700); err != nil {
		return nil, err
	}
	runnerHome, err = filepath.EvalSymlinks(runnerHome)
	if err != nil {
		return nil, err
	}
	runRoot := filepath.Join(runnerHome, "run")
	if err := os.MkdirAll(runRoot, 0700); err != nil {
		return nil, err
	}
	info, err := os.Lstat(runRoot)
	if err != nil || !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
		return nil, fmt.Errorf("unsafe runner run directory")
	}
	if err := os.Chmod(runRoot, 0700); err != nil {
		return nil, err
	}
	lockFile, err := os.OpenFile(filepath.Join(runRoot, ".runner.lock"), os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return nil, err
	}
	if err := unix.Flock(int(lockFile.Fd()), unix.LOCK_EX|unix.LOCK_NB); err != nil {
		_ = lockFile.Close()
		return nil, fmt.Errorf("RUNNER_HOME is already in use")
	}
	if err := lockFile.Truncate(0); err != nil {
		_ = unix.Flock(int(lockFile.Fd()), unix.LOCK_UN)
		_ = lockFile.Close()
		return nil, err
	}
	if _, err := lockFile.Seek(0, 0); err != nil {
		_ = unix.Flock(int(lockFile.Fd()), unix.LOCK_UN)
		_ = lockFile.Close()
		return nil, err
	}
	if _, err := fmt.Fprintf(lockFile, "%d\n", os.Getpid()); err != nil {
		_ = unix.Flock(int(lockFile.Fd()), unix.LOCK_UN)
		_ = lockFile.Close()
		return nil, err
	}
	if err := lockFile.Sync(); err != nil {
		_ = unix.Flock(int(lockFile.Fd()), unix.LOCK_UN)
		_ = lockFile.Close()
		return nil, err
	}
	if err := sweepCrashTurnDirectories(runRoot); err != nil {
		_ = unix.Flock(int(lockFile.Fd()), unix.LOCK_UN)
		_ = lockFile.Close()
		return nil, err
	}
	var once sync.Once
	return func() {
		once.Do(func() {
			_ = unix.Flock(int(lockFile.Fd()), unix.LOCK_UN)
			_ = lockFile.Close()
		})
	}, nil
}

func sweepCrashTurnDirectories(runRoot string) error {
	entries, err := os.ReadDir(runRoot)
	if err != nil {
		return err
	}
	for _, entry := range entries {
		if !strings.HasPrefix(entry.Name(), "t-") {
			continue
		}
		path := filepath.Join(runRoot, entry.Name())
		info, err := os.Lstat(path)
		if os.IsNotExist(err) {
			continue
		}
		if err != nil {
			return err
		}
		if !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
			continue
		}
		if err := makeCrashDirectoryRemovable(path); err != nil {
			return err
		}
		if err := os.RemoveAll(path); err != nil {
			return err
		}
	}
	return sweepCrashSessionSkills(filepath.Join(runRoot, "skills"))
}

func sweepCrashSessionSkills(skillsRoot string) error {
	rootInfo, err := os.Lstat(skillsRoot)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	if !rootInfo.IsDir() || rootInfo.Mode()&os.ModeSymlink != 0 {
		return fmt.Errorf("unsafe runner session skills directory")
	}
	orgs, err := os.ReadDir(skillsRoot)
	if err != nil {
		return err
	}
	for _, org := range orgs {
		orgPath := filepath.Join(skillsRoot, org.Name())
		orgInfo, err := os.Lstat(orgPath)
		if os.IsNotExist(err) {
			continue
		}
		if err != nil {
			return err
		}
		if !orgInfo.IsDir() || orgInfo.Mode()&os.ModeSymlink != 0 {
			continue
		}
		agents, err := os.ReadDir(orgPath)
		if err != nil {
			return err
		}
		for _, agent := range agents {
			agentPath := filepath.Join(orgPath, agent.Name())
			agentInfo, err := os.Lstat(agentPath)
			if os.IsNotExist(err) {
				continue
			}
			if err != nil {
				return err
			}
			if !agentInfo.IsDir() || agentInfo.Mode()&os.ModeSymlink != 0 {
				continue
			}
			sessions, err := os.ReadDir(agentPath)
			if err != nil {
				return err
			}
			for _, session := range sessions {
				if !isPrivateSessionSkillsName(session.Name()) {
					continue
				}
				sessionPath := filepath.Join(agentPath, session.Name())
				sessionInfo, err := os.Lstat(sessionPath)
				if os.IsNotExist(err) {
					continue
				}
				if err != nil {
					return err
				}
				if !sessionInfo.IsDir() || sessionInfo.Mode()&os.ModeSymlink != 0 {
					continue
				}
				if err := makeCrashDirectoryRemovable(sessionPath); err != nil {
					return err
				}
				if err := os.RemoveAll(sessionPath); err != nil {
					return err
				}
			}
		}
	}
	return nil
}

func isPrivateSessionSkillsName(name string) bool {
	const prefix = "session-"
	if len(name) != len(prefix)+64 || name[:len(prefix)] != prefix {
		return false
	}
	for _, char := range name[len(prefix):] {
		if !(char >= '0' && char <= '9' || char >= 'a' && char <= 'f') {
			return false
		}
	}
	return true
}

func makeCrashDirectoryRemovable(path string) error {
	return filepath.WalkDir(path, func(current string, entry os.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		info, err := os.Lstat(current)
		if err != nil {
			return err
		}
		if info.Mode()&os.ModeSymlink != 0 {
			return nil
		}
		if info.IsDir() {
			return os.Chmod(current, 0700)
		}
		if info.Mode().IsRegular() {
			return os.Chmod(current, 0600)
		}
		return nil
	})
}
