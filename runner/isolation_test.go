package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func envMap(values map[string]string) func(string) string {
	return func(key string) string { return values[key] }
}

func TestA1IsolationConfigDefaultsAndValidation(t *testing.T) {
	cfg, err := loadIsolationConfig(envMap(nil))
	if err != nil || cfg.Enabled {
		t.Fatalf("A1: padrão deve ser desligado, got %+v err=%v", cfg, err)
	}
	cfg, err = loadIsolationConfig(envMap(map[string]string{"RUNNER_ISOLATION": "linux"}))
	if err != nil {
		t.Fatalf("A1: linux deve ligar: %v", err)
	}
	if !cfg.Enabled || !cfg.Cgroups || cfg.MemoryMax != "2G" || cfg.PidsMax != "512" || cfg.CPUMax != "200000 100000" || cfg.IDBase != 200000 {
		t.Fatalf("A1: limites padrão errados: %+v", cfg)
	}
	cfg, err = loadIsolationConfig(envMap(map[string]string{"RUNNER_ISOLATION": "linux", "RUNNER_ISOLATION_CGROUPS": "off", "RUNNER_AGENT_MEMORY_MAX": "512M", "RUNNER_AGENT_PIDS_MAX": "64", "RUNNER_AGENT_CPU_MAX": "50000 100000"}))
	if err != nil || cfg.Cgroups || cfg.MemoryMax != "512M" || cfg.PidsMax != "64" || cfg.CPUMax != "50000 100000" {
		t.Fatalf("A1: overrides não aplicados: %+v err=%v", cfg, err)
	}
	for _, bad := range []map[string]string{
		{"RUNNER_ISOLATION": "docker"},
		{"RUNNER_ISOLATION": "linux", "RUNNER_AGENT_MEMORY_MAX": "muito"},
		{"RUNNER_ISOLATION": "linux", "RUNNER_AGENT_PIDS_MAX": "-1"},
		{"RUNNER_ISOLATION": "linux", "RUNNER_AGENT_CPU_MAX": "100000"},
		{"RUNNER_ISOLATION": "linux", "RUNNER_ISOLATION_ID_BASE": "10"},
		{"RUNNER_ISOLATION": "linux", "RUNNER_ISOLATION_CGROUPS": "talvez"},
		{"RUNNER_ISOLATION": "linux", "RUNNER_CGROUP_ROOT": "relativo/x"},
	} {
		if _, err := loadIsolationConfig(envMap(bad)); err == nil {
			t.Fatalf("A1: config inválida aceita: %v", bad)
		}
	}
}

func TestA2IdentitiesAreStableAndUnique(t *testing.T) {
	path := filepath.Join(t.TempDir(), "isolation", "ids.json")
	store, err := openIdentityStore(path, 300000)
	if err != nil {
		t.Fatal(err)
	}
	a1, _ := store.agentUID("org1", "agentA")
	b1, _ := store.agentUID("org1", "agentB")
	o1, _ := store.orgGID("org1")
	o2, _ := store.orgGID("org2")
	again, _ := store.agentUID("org1", "agentA")
	if again != a1 {
		t.Fatalf("A2: mesmo agente mudou de uid: %d vs %d", a1, again)
	}
	seen := map[int]bool{}
	for _, id := range []int{a1, b1, o1, o2} {
		if id < 300000 || seen[id] {
			t.Fatalf("A2: id repetido ou fora da faixa: %v", []int{a1, b1, o1, o2})
		}
		seen[id] = true
	}
	other, _ := store.agentUID("org2", "agentA")
	if seen[other] {
		t.Fatalf("A2: mesmo id de agente em outra org repetiu uid")
	}
	reloaded, err := openIdentityStore(path, 300000)
	if err != nil {
		t.Fatal(err)
	}
	if id, _ := reloaded.agentUID("org1", "agentA"); id != a1 {
		t.Fatalf("A2: uid não persistiu: %d vs %d", id, a1)
	}
	if id, _ := reloaded.orgGID("org2"); id != o2 {
		t.Fatalf("A2: gid da org não persistiu")
	}
	if id, _ := reloaded.agentUID("org3", "novo"); seen[id] || id == other {
		t.Fatalf("A2: alocação após recarregar repetiu id %d", id)
	}
	if info, err := os.Stat(path); err != nil || info.Mode().Perm() != 0600 {
		t.Fatalf("A2: arquivo de ids deve ser 0600: %v %v", info, err)
	}
}

func readFileString(t *testing.T, path string) string {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("ler %s: %v", path, err)
	}
	return string(data)
}

func TestA3CgroupTurnCreatesAgentLimitsAndLeaf(t *testing.T) {
	root := t.TempDir()
	if err := os.WriteFile(filepath.Join(root, "cgroup.procs"), []byte("4242\n"), 0644); err != nil {
		t.Fatal(err)
	}
	manager := newCgroupManager(root, isolationConfig{MemoryMax: "1G", PidsMax: "128", CPUMax: "100000 100000"})
	leaf, err := manager.prepareTurn(200001)
	if err != nil {
		t.Fatalf("A3: %v", err)
	}
	if got := readFileString(t, filepath.Join(root, "runner", "cgroup.procs")); strings.TrimSpace(got) != "4242" {
		t.Fatalf("A3: runner não foi movido para runner/: %q", got)
	}
	for _, dir := range []string{root, filepath.Join(root, "agents")} {
		if got := readFileString(t, filepath.Join(dir, "cgroup.subtree_control")); !strings.Contains(got, "+cpu") || !strings.Contains(got, "+memory") || !strings.Contains(got, "+pids") {
			t.Fatalf("A3: controladores não ligados em %s: %q", dir, got)
		}
	}
	agent := filepath.Join(root, "agents", "a-200001")
	if got := readFileString(t, filepath.Join(agent, "memory.max")); strings.TrimSpace(got) != "1G" {
		t.Fatalf("A3: memory.max = %q", got)
	}
	if got := readFileString(t, filepath.Join(agent, "pids.max")); strings.TrimSpace(got) != "128" {
		t.Fatalf("A3: pids.max = %q", got)
	}
	if got := readFileString(t, filepath.Join(agent, "cpu.max")); strings.TrimSpace(got) != "100000 100000" {
		t.Fatalf("A3: cpu.max = %q", got)
	}
	if filepath.Dir(leaf) != agent {
		t.Fatalf("A3: folha fora do cgroup do agente: %s", leaf)
	}
	if info, err := os.Stat(leaf); err != nil || !info.IsDir() {
		t.Fatalf("A3: folha não criada: %v", err)
	}
	second, err := manager.prepareTurn(200001)
	if err != nil || second == leaf {
		t.Fatalf("A3: cada turno precisa de folha própria: %s %s %v", leaf, second, err)
	}
}

func TestA4CgroupFinishKillsOnlyItsLeaf(t *testing.T) {
	root := t.TempDir()
	manager := newCgroupManager(root, isolationConfig{MemoryMax: "1G", PidsMax: "128", CPUMax: "max 100000"})
	var killed []string
	manager.rmdir = os.RemoveAll
	manager.afterWrite = func(path, data string) {
		if filepath.Base(path) == "cgroup.kill" {
			killed = append(killed, filepath.Dir(path)+"="+data)
		}
	}
	first, err := manager.prepareTurn(200001)
	if err != nil {
		t.Fatal(err)
	}
	second, err := manager.prepareTurn(200001)
	if err != nil {
		t.Fatal(err)
	}
	// Em cgroupfs o arquivo existe; na raiz falsa ele é criado para simular um kernel com cgroup.kill.
	if err := os.WriteFile(filepath.Join(first, "cgroup.kill"), nil, 0644); err != nil {
		t.Fatal(err)
	}
	manager.finishTurn(first)
	if len(killed) != 1 || killed[0] != first+"=1" {
		t.Fatalf("A4: cgroup.kill não escrito só na folha do turno: %v", killed)
	}
	if _, err := os.Stat(first); !os.IsNotExist(err) {
		t.Fatalf("A4: folha do turno não foi removida: %v", err)
	}
	if _, err := os.Stat(second); err != nil {
		t.Fatalf("A4: folha de outro turno do mesmo agente sumiu: %v", err)
	}
}

func TestA6ClassifiesPrivateAndSharedTurnFolders(t *testing.T) {
	home := "/h"
	own := "/h/orgs/o1/agents/ag1"
	private, shared, err := classifyIsolationDirs(home, "o1", "ag1", own+"/sub", []string{"/h/orgs/o1/teams/t1/worktrees/w1", "/h/tasks/abc", "/h/orgs/o1/workspace", "/tmp/skills"}, "/tmp/skills", false)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Join(private, ",") != own+","+own+"/sub" {
		t.Fatalf("A6: privadas erradas: %v", private)
	}
	want := "/h/orgs/o1/teams/t1,/h/orgs/o1/teams/t1/worktrees,/h/orgs/o1/teams/t1/worktrees/w1,/h/tasks/abc,/h/orgs/o1/workspace"
	if strings.Join(shared, ",") != want {
		t.Fatalf("A6: compartilhadas erradas:\n%v\nwant %v", shared, want)
	}
	if _, _, err := classifyIsolationDirs(home, "o1", "ag1", own, []string{"/h/orgs/o1/agents/ag2"}, "", false); err == nil {
		t.Fatalf("A6: pasta de outro agente não pode virar compartilhada")
	}
}
