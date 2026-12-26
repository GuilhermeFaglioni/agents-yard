//go:build linux

package main

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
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

func TestA6ExecutorRunsClaudeAsTheAgentUser(t *testing.T) {
	requireRoot(t)
	fixture, err := os.ReadFile(filepath.Join("testdata", "claude-2.1.323-success.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	base := t.TempDir()
	openTraversal(t, base)
	reportDir := filepath.Join(base, "report")
	if err := os.Mkdir(reportDir, 0777); err != nil {
		t.Fatal(err)
	}
	_ = os.Chmod(reportDir, 0777)
	report := filepath.Join(reportDir, "out")
	fake := filepath.Join(base, "claude")
	script := "#!/bin/sh\nsettings=''; system=''\nwhile [ $# -gt 0 ]; do case \"$1\" in --settings) settings=\"$2\";; --append-system-prompt-file) system=\"$2\";; esac; shift; done\n" +
		"{ echo \"uid=$(id -u)\"; echo \"groups=$(id -G)\"; echo \"home=$HOME\"; echo \"tmp=$TMPDIR\"; cat \"$system\" >/dev/null && echo system=ok; cat \"$settings\" >/dev/null && echo settings=ok; touch ./escrito && echo write=ok; } > " + report + " 2>&1\n" +
		"cat >/dev/null\nprintf '%s' '" + strings.ReplaceAll(string(fixture), "'", "'\\''") + "'\n"
	if err := os.WriteFile(fake, []byte(script), 0755); err != nil {
		t.Fatal(err)
	}
	home := filepath.Join(base, "home")
	t.Setenv("CLAUDE_BIN", fake)
	t.Setenv("RUNNER_HOME", home)
	t.Setenv("RUNNER_ISOLATION", "linux")
	t.Setenv("RUNNER_ISOLATION_CGROUPS", "off")
	t.Setenv("RUNNER_ISOLATION_ID_BASE", "320000")
	result := runTurn(context.Background(), brainTurnWire{OrgID: "org-1", RunID: "run-a6", Agent: brainAgentWire{ID: "agent-12345678", Handle: "helper"}, CWD: "orgs/org-1/agents/agent-12345678", SystemPrompt: "system", Prompt: "hello", Tools: []string{"Read", "Write"}}, func(brainEvent) error { return nil })
	if !result.OK {
		t.Fatalf("A6: turno falhou: %+v", result.Error)
	}
	out := readFileString(t, report)
	store, err := openIdentityStore(filepath.Join(home, "isolation", "ids.json"), 320000)
	if err != nil {
		t.Fatal(err)
	}
	uid, _ := store.agentUID("org-1", "agent-12345678")
	gid, _ := store.orgGID("org-1")
	for _, want := range []string{
		"uid=" + strconv.Itoa(uid) + "\n",
		strconv.Itoa(gid),
		"home=" + filepath.Join(home, "isolation", "homes", strconv.Itoa(uid)) + "\n",
		"tmp=" + filepath.Join(home, "isolation", "homes", strconv.Itoa(uid), "tmp") + "\n",
		"system=ok", "settings=ok", "write=ok",
	} {
		if !strings.Contains(out, want) {
			t.Fatalf("A6: relatório sem %q:\n%s", want, out)
		}
	}
}

func TestA7ExecutorFailsClosedWithoutStartingClaude(t *testing.T) {
	base := t.TempDir()
	marker := filepath.Join(base, "rodou")
	fake := filepath.Join(base, "claude")
	if err := os.WriteFile(fake, []byte("#!/bin/sh\ntouch "+marker+"\n"), 0755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLAUDE_BIN", fake)
	t.Setenv("RUNNER_HOME", filepath.Join(base, "home"))
	t.Setenv("RUNNER_ISOLATION", "linux")
	t.Setenv("RUNNER_ISOLATION_CGROUPS", "off")
	t.Setenv("RUNNER_ISOLATION_ID_BASE", "330000")
	result := runTurn(context.Background(), brainTurnWire{RunID: "run-a7", Agent: brainAgentWire{ID: "agent-12345678", Handle: "helper"}, Prompt: "hello"}, func(brainEvent) error { return nil })
	if result.OK || result.Error == nil {
		t.Fatalf("A7: turno sem organização deveria falhar com isolamento ligado")
	}
	t.Setenv("RUNNER_ISOLATION", "invalido")
	result = runTurn(context.Background(), brainTurnWire{OrgID: "org-1", RunID: "run-a7b", Agent: brainAgentWire{ID: "agent-12345678", Handle: "helper"}, CWD: "orgs/org-1/agents/agent-12345678", Prompt: "hello"}, func(brainEvent) error { return nil })
	if result.OK || result.Error == nil {
		t.Fatalf("A7: config inválida deveria falhar o turno")
	}
	if _, err := os.Stat(marker); err == nil {
		t.Fatalf("A7: o Claude iniciou mesmo com o isolamento falhando")
	}
}

func TestA8AttachmentsBelongToTheIsolatedAgent(t *testing.T) {
	requireRoot(t)
	home := filepath.Join(t.TempDir(), "home")
	openTraversal(t, home)
	agent := filepath.Join(home, "orgs", "o1", "agents", "agentA")
	if err := os.MkdirAll(filepath.Join(agent, attachmentsFolder), 0700); err != nil {
		t.Fatal(err)
	}
	shared := filepath.Join(home, "compartilhado")
	if err := os.WriteFile(shared, []byte("de outro"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Link(shared, filepath.Join(agent, attachmentsFolder, "link")); err != nil {
		t.Fatal(err)
	}
	iso, err := newIsolator(isolationConfig{Enabled: true, IDBase: 310000}, home)
	if err != nil {
		t.Fatal(err)
	}
	turn, err := iso.prepareTurn("o1", "agentA", []string{agent}, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer turn.finish()
	file := attachment("0193-aaaa-11112222", "a.png", "image/png", "png", true)
	if note := prepareAttachments(home, "o1", "agentA", []attachmentWire{file}, turn); !strings.Contains(note, "a.png") {
		t.Fatalf("não gravou: %s", note)
	}
	if out, err := catAs(t, turn, filepath.Join(agent, attachmentsFolder, attachmentFileName(file))); err != nil || out != "png" {
		t.Fatalf("o agente não lê o anexo: %v %s", err, out)
	}
	if out, err := catAs(t, turn, shared); err == nil {
		t.Fatalf("o link deu ao agente um arquivo alheio: %s", out)
	}
}
