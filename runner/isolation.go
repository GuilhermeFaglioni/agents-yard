package main

// Isolamento no Linux (passo 14 · 01, GUI-15): uid/gid por agente, gid por organização e cgroup v2
// por agente com uma folha por turno. Desligado por padrão; ligado por RUNNER_ISOLATION=linux.

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
)

type isolationConfig struct {
	Enabled    bool
	Cgroups    bool
	IDBase     int
	MemoryMax  string
	PidsMax    string
	CPUMax     string
	CgroupRoot string // vazio: cgroup atual do runner em /sys/fs/cgroup
}

var (
	memoryLimitPattern = regexp.MustCompile(`^(max|[0-9]+[KMGT]?)$`)
	cpuLimitPattern    = regexp.MustCompile(`^(max|[0-9]+) [0-9]+$`)
)

func loadIsolationConfig(getenv func(string) string) (isolationConfig, error) {
	cfg := isolationConfig{IDBase: 200000, MemoryMax: "2G", PidsMax: "512", CPUMax: "200000 100000", Cgroups: true}
	switch mode := strings.TrimSpace(getenv("RUNNER_ISOLATION")); mode {
	case "", "off":
		return isolationConfig{}, nil
	case "linux":
		cfg.Enabled = true
	default:
		return cfg, fmt.Errorf("RUNNER_ISOLATION inválido: %q (use off ou linux)", mode)
	}
	switch value := strings.TrimSpace(getenv("RUNNER_ISOLATION_CGROUPS")); value {
	case "", "on":
	case "off":
		cfg.Cgroups = false
	default:
		return cfg, fmt.Errorf("RUNNER_ISOLATION_CGROUPS inválido: %q (use on ou off)", value)
	}
	if value := strings.TrimSpace(getenv("RUNNER_ISOLATION_ID_BASE")); value != "" {
		base, err := strconv.Atoi(value)
		if err != nil || base < 65536 || base > 1<<30 {
			return cfg, fmt.Errorf("RUNNER_ISOLATION_ID_BASE inválido: %q (entre 65536 e 2^30)", value)
		}
		cfg.IDBase = base
	}
	if value := strings.TrimSpace(getenv("RUNNER_AGENT_MEMORY_MAX")); value != "" {
		if !memoryLimitPattern.MatchString(value) {
			return cfg, fmt.Errorf("RUNNER_AGENT_MEMORY_MAX inválido: %q", value)
		}
		cfg.MemoryMax = value
	}
	if value := strings.TrimSpace(getenv("RUNNER_AGENT_PIDS_MAX")); value != "" {
		if n, err := strconv.Atoi(value); value != "max" && (err != nil || n < 1) {
			return cfg, fmt.Errorf("RUNNER_AGENT_PIDS_MAX inválido: %q", value)
		}
		cfg.PidsMax = value
	}
	if value := strings.TrimSpace(getenv("RUNNER_AGENT_CPU_MAX")); value != "" {
		if !cpuLimitPattern.MatchString(value) {
			return cfg, fmt.Errorf("RUNNER_AGENT_CPU_MAX inválido: %q (formato \"<cota> <período>\")", value)
		}
		cfg.CPUMax = value
	}
	if value := strings.TrimSpace(getenv("RUNNER_CGROUP_ROOT")); value != "" {
		if !filepath.IsAbs(value) {
			return cfg, fmt.Errorf("RUNNER_CGROUP_ROOT precisa ser absoluto")
		}
		cfg.CgroupRoot = filepath.Clean(value)
	}
	return cfg, nil
}

// identityStore guarda os ids alocados em <RUNNER_HOME>/isolation/ids.json.
type identityStore struct {
	mu   sync.Mutex
	path string
	data identityFile
}

type identityFile struct {
	Next   int            `json:"next"`
	Agents map[string]int `json:"agents"`
	Orgs   map[string]int `json:"orgs"`
}

func openIdentityStore(path string, base int) (*identityStore, error) {
	store := &identityStore{path: path, data: identityFile{Next: base, Agents: map[string]int{}, Orgs: map[string]int{}}}
	contents, err := os.ReadFile(path)
	if err != nil && !os.IsNotExist(err) {
		return nil, fmt.Errorf("isolamento: ler ids: %w", err)
	}
	if err == nil {
		if err := json.Unmarshal(contents, &store.data); err != nil {
			return nil, fmt.Errorf("isolamento: ids.json corrompido: %w", err)
		}
		if store.data.Agents == nil {
			store.data.Agents = map[string]int{}
		}
		if store.data.Orgs == nil {
			store.data.Orgs = map[string]int{}
		}
		if store.data.Next < base {
			store.data.Next = base
		}
	}
	return store, nil
}

func (s *identityStore) agentUID(orgID, agentID string) (int, error) {
	return s.allocate(s.data.Agents, orgID+"/"+agentID)
}

func (s *identityStore) orgGID(orgID string) (int, error) {
	return s.allocate(s.data.Orgs, orgID)
}

func (s *identityStore) allocate(table map[string]int, key string) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if id, ok := table[key]; ok {
		return id, nil
	}
	id := s.data.Next
	table[key] = id
	s.data.Next++
	if err := s.save(); err != nil {
		delete(table, key)
		s.data.Next--
		return 0, err
	}
	return id, nil
}

func (s *identityStore) save() error {
	if err := os.MkdirAll(filepath.Dir(s.path), 0700); err != nil {
		return fmt.Errorf("isolamento: criar pasta de ids: %w", err)
	}
	contents, err := json.MarshalIndent(s.data, "", "  ")
	if err != nil {
		return err
	}
	temp, err := os.CreateTemp(filepath.Dir(s.path), ".ids-*.json")
	if err != nil {
		return fmt.Errorf("isolamento: gravar ids: %w", err)
	}
	name := temp.Name()
	defer os.Remove(name)
	if err := temp.Chmod(0600); err != nil {
		temp.Close()
		return err
	}
	if _, err := temp.Write(contents); err != nil {
		temp.Close()
		return err
	}
	if err := temp.Sync(); err != nil {
		temp.Close()
		return err
	}
	if err := temp.Close(); err != nil {
		return err
	}
	return os.Rename(name, s.path)
}

// cgroupManager cria agents/a-<uid> com os limites e uma folha t-<n> por turno.
type cgroupManager struct {
	root       string
	cfg        isolationConfig
	mu         sync.Mutex
	ready      bool
	seq        atomic.Uint64
	rmdir      func(string) error
	afterWrite func(path, data string)
}

const cgroupControllers = "+cpu +memory +pids"

func newCgroupManager(root string, cfg isolationConfig) *cgroupManager {
	return &cgroupManager{root: root, cfg: cfg, rmdir: os.Remove}
}

func (m *cgroupManager) write(path, data string, appendMode bool) error {
	flags := os.O_WRONLY | os.O_CREATE | os.O_TRUNC
	if appendMode {
		flags = os.O_WRONLY | os.O_CREATE | os.O_APPEND
	}
	file, err := os.OpenFile(path, flags, 0644)
	if err != nil {
		return err
	}
	_, writeErr := file.WriteString(data)
	closeErr := file.Close()
	if writeErr != nil {
		return fmt.Errorf("escrever %s: %w", path, writeErr)
	}
	if closeErr != nil {
		return closeErr
	}
	if m.afterWrite != nil {
		m.afterWrite(path, data)
	}
	return nil
}

func readPids(path string) []int {
	contents, err := os.ReadFile(path)
	if err != nil {
		return nil
	}
	var pids []int
	for _, field := range strings.Fields(string(contents)) {
		if pid, err := strconv.Atoi(field); err == nil && pid > 0 {
			pids = append(pids, pid)
		}
	}
	return pids
}

// setup respeita a regra do v2 de "sem processos internos": quem estiver na raiz vai para runner/.
func (m *cgroupManager) setup() error {
	if m.ready {
		return nil
	}
	if pids := readPids(filepath.Join(m.root, "cgroup.procs")); len(pids) > 0 {
		runnerGroup := filepath.Join(m.root, "runner")
		if err := os.Mkdir(runnerGroup, 0755); err != nil && !os.IsExist(err) {
			return fmt.Errorf("cgroup: criar runner/: %w", err)
		}
		for _, pid := range pids {
			if err := m.write(filepath.Join(runnerGroup, "cgroup.procs"), strconv.Itoa(pid)+"\n", true); err != nil {
				return fmt.Errorf("cgroup: mover pid %d para runner/: %w", pid, err)
			}
		}
	}
	if err := m.write(filepath.Join(m.root, "cgroup.subtree_control"), cgroupControllers, false); err != nil {
		return fmt.Errorf("cgroup: ligar controladores na raiz: %w", err)
	}
	agents := filepath.Join(m.root, "agents")
	if err := os.Mkdir(agents, 0755); err != nil && !os.IsExist(err) {
		return fmt.Errorf("cgroup: criar agents/: %w", err)
	}
	if err := m.write(filepath.Join(agents, "cgroup.subtree_control"), cgroupControllers, false); err != nil {
		return fmt.Errorf("cgroup: ligar controladores em agents/: %w", err)
	}
	m.ready = true
	return nil
}

func (m *cgroupManager) prepareTurn(uid int) (string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if err := m.setup(); err != nil {
		return "", err
	}
	agent := filepath.Join(m.root, "agents", fmt.Sprintf("a-%d", uid))
	if err := os.Mkdir(agent, 0755); err != nil && !os.IsExist(err) {
		return "", fmt.Errorf("cgroup: criar cgroup do agente: %w", err)
	}
	for file, value := range map[string]string{"memory.max": m.cfg.MemoryMax, "pids.max": m.cfg.PidsMax, "cpu.max": m.cfg.CPUMax} {
		if err := m.write(filepath.Join(agent, file), value, false); err != nil {
			return "", fmt.Errorf("cgroup: limite %s: %w", file, err)
		}
	}
	leaf := filepath.Join(agent, fmt.Sprintf("t-%d-%d", os.Getpid(), m.seq.Add(1)))
	if err := os.Mkdir(leaf, 0755); err != nil {
		return "", fmt.Errorf("cgroup: criar folha do turno: %w", err)
	}
	return leaf, nil
}

// finishTurn mata tudo o que restou na folha (inclusive processos fora do grupo) e a remove.
func (m *cgroupManager) finishTurn(leaf string) {
	if leaf == "" {
		return
	}
	killFile := filepath.Join(leaf, "cgroup.kill")
	if _, err := os.Stat(killFile); err == nil {
		_ = m.write(killFile, "1", false)
	} else {
		for _, pid := range readPids(filepath.Join(leaf, "cgroup.procs")) {
			_ = syscall.Kill(pid, syscall.SIGKILL)
		}
	}
	deadline := time.Now().Add(2 * time.Second)
	for len(readPids(filepath.Join(leaf, "cgroup.procs"))) > 0 && time.Now().Before(deadline) {
		time.Sleep(20 * time.Millisecond)
	}
	_ = m.rmdir(leaf)
}
