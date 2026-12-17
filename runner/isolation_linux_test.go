//go:build linux

package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func requireRoot(t *testing.T) {
	t.Helper()
	if os.Geteuid() != 0 {
		t.Skip("precisa de root para trocar de uid")
	}
}

// openTraversal libera a travessia até a pasta de teste (t.TempDir cria pastas 0700).
func openTraversal(t *testing.T, dir string) {
	t.Helper()
	for current := dir; current != "/" && current != "."; current = filepath.Dir(current) {
		if strings.HasPrefix(current, os.TempDir()) && current != os.TempDir() {
			_ = os.Chmod(current, 0711)
		}
	}
}

func catAs(t *testing.T, turn *turnIsolation, path string) (string, error) {
	t.Helper()
	cmd := exec.Command("/bin/cat", path)
	cleanup, err := turn.apply(cmd)
	if err != nil {
		t.Fatalf("apply: %v", err)
	}
	defer cleanup()
	out, err := cmd.CombinedOutput()
	return string(out), err
}

func TestA5AgentCannotReadAnotherAgentsPrivateFolder(t *testing.T) {
	requireRoot(t)
	home := filepath.Join(t.TempDir(), "home")
	openTraversal(t, home)
	agentA := filepath.Join(home, "orgs", "o1", "agents", "agentA")
	agentB := filepath.Join(home, "orgs", "o1", "agents", "agentB")
	agentC := filepath.Join(home, "orgs", "o2", "agents", "agentC")
	team := filepath.Join(home, "orgs", "o1", "teams", "t1")
	for _, dir := range []string{agentA, agentB, agentC, team} {
		if err := os.MkdirAll(dir, 0700); err != nil {
			t.Fatal(err)
		}
	}
	secret := filepath.Join(agentA, "segredo.txt")
	shared := filepath.Join(team, "compartilhado.txt")
	_ = os.WriteFile(secret, []byte("só do A"), 0644)
	_ = os.WriteFile(shared, []byte("do time"), 0644)
	iso, err := newIsolator(isolationConfig{Enabled: true, IDBase: 310000}, home)
	if err != nil {
		t.Fatalf("A5: %v", err)
	}
	turnA, err := iso.prepareTurn("o1", "agentA", []string{agentA}, []string{team})
	if err != nil {
		t.Fatalf("A5: %v", err)
	}
	defer turnA.finish()
	turnB, err := iso.prepareTurn("o1", "agentB", []string{agentB}, []string{team})
	if err != nil {
		t.Fatalf("A5: %v", err)
	}
	defer turnB.finish()
	turnC, err := iso.prepareTurn("o2", "agentC", []string{agentC}, nil)
	if err != nil {
		t.Fatalf("A5: %v", err)
	}
	defer turnC.finish()
	if turnA.UID == turnB.UID || turnA.OrgGID != turnB.OrgGID || turnA.OrgGID == turnC.OrgGID {
		t.Fatalf("A5: identidades erradas: %+v %+v %+v", turnA, turnB, turnC)
	}
	if out, err := catAs(t, turnA, secret); err != nil || out != "só do A" {
		t.Fatalf("A5: o dono não lê a própria pasta: %q %v", out, err)
	}
	if out, err := catAs(t, turnB, secret); err == nil {
		t.Fatalf("A5: agente B leu a pasta privada do A: %q", out)
	}
	if out, err := catAs(t, turnB, shared); err != nil || out != "do time" {
		t.Fatalf("A5: colega da org não lê a pasta do time: %q %v", out, err)
	}
	if out, err := catAs(t, turnC, shared); err == nil {
		t.Fatalf("A5: agente de outra org leu a pasta do time: %q", out)
	}
	if out, err := catAs(t, turnC, secret); err == nil {
		t.Fatalf("A5: agente de outra org leu a pasta privada: %q", out)
	}
}

func TestA7IsolationFailsClosedWithoutRootOrCgroupV2(t *testing.T) {
	home := t.TempDir()
	restore := isolationGeteuid
	defer func() { isolationGeteuid = restore }()
	isolationGeteuid = func() int { return 1000 }
	if _, err := newIsolator(isolationConfig{Enabled: true, IDBase: 310000}, home); err == nil || !strings.Contains(err.Error(), "root") {
		t.Fatalf("A7: sem root deveria falhar: %v", err)
	}
	isolationGeteuid = func() int { return 0 }
	fakeFS := t.TempDir()
	restoreFS, restoreProc := cgroupFSRoot, procSelfCgroup
	defer func() { cgroupFSRoot, procSelfCgroup = restoreFS, restoreProc }()
	cgroupFSRoot = fakeFS
	procSelfCgroup = filepath.Join(fakeFS, "proc-self-cgroup")
	_ = os.WriteFile(procSelfCgroup, []byte("12:memory:/x\n"), 0644)
	if _, err := newIsolator(isolationConfig{Enabled: true, Cgroups: true, IDBase: 310000}, home); err == nil || !strings.Contains(err.Error(), "cgroup v2") {
		t.Fatalf("A7: sem cgroup v2 deveria falhar: %v", err)
	}
	if _, err := newIsolator(isolationConfig{Enabled: true, Cgroups: false, IDBase: 310000}, home); err != nil {
		t.Fatalf("A7: escape RUNNER_ISOLATION_CGROUPS=off deveria iniciar: %v", err)
	}
	_ = os.WriteFile(filepath.Join(fakeFS, "cgroup.controllers"), []byte("cpu memory pids"), 0644)
	_ = os.WriteFile(procSelfCgroup, []byte("0::/system.slice/runner.service\n"), 0644)
	iso, err := newIsolator(isolationConfig{Enabled: true, Cgroups: true, IDBase: 310000}, home)
	if err != nil {
		t.Fatalf("A7: com cgroup v2 deveria iniciar: %v", err)
	}
	if want := filepath.Join(fakeFS, "system.slice", "runner.service"); iso.cgroups == nil || iso.cgroups.root != want {
		t.Fatalf("A7: raiz do cgroup deveria ser o cgroup do runner %s", want)
	}
}
