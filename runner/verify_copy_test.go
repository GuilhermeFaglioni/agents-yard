package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestCopyVerifyRootsCreatesDisposableWritableCopy(t *testing.T) {
	source := t.TempDir()
	if err := os.WriteFile(filepath.Join(source, "main.go"), []byte("package main"), 0o600); err != nil {
		t.Fatal(err)
	}
	copyRoot, cleanup, err := copyVerifyRoots([]string{source})
	if err != nil {
		t.Fatal(err)
	}
	defer cleanup()
	if _, err := os.Stat(filepath.Join(copyRoot, filepath.Base(source), "main.go")); err != nil {
		t.Fatalf("expected copied file: %v", err)
	}
	if err := os.WriteFile(filepath.Join(copyRoot, filepath.Base(source), "generated.txt"), []byte("ok"), 0o600); err != nil {
		t.Fatalf("copy should be writable: %v", err)
	}
	if _, err := os.Stat(filepath.Join(source, "generated.txt")); !os.IsNotExist(err) {
		t.Fatalf("source root was modified: %v", err)
	}
	if err := cleanup(); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(copyRoot); !os.IsNotExist(err) {
		t.Fatalf("scratch copy was not removed: %v", err)
	}
}
