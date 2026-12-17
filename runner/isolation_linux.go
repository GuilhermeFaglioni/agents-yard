//go:build linux

package main

import (
	"fmt"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
)

var (
	isolationGeteuid = os.Geteuid
	cgroupFSRoot     = "/sys/fs/cgroup"
	procSelfCgroup   = "/proc/self/cgroup"
)

type isolator struct {
	cfg     isolationConfig
	home    string
	ids     *identityStore
	cgroups *cgroupManager
}

type turnIsolation struct {
	UID, GID, OrgGID int
	Home, TmpDir     string
	Leaf             string
	iso              *isolator
}

func newIsolator(cfg isolationConfig, runnerHome string) (*isolator, error) {
	if isolationGeteuid() != 0 {
		return nil, fmt.Errorf("isolamento Linux exige que o runner rode como root (RUNNER_ISOLATION=linux)")
	}
	home, err := filepath.Abs(runnerHome)
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(filepath.Join(home, "isolation"), 0700); err != nil {
		return nil, fmt.Errorf("isolamento: criar pasta: %w", err)
	}
	ids, err := openIdentityStore(filepath.Join(home, "isolation", "ids.json"), cfg.IDBase)
	if err != nil {
		return nil, err
	}
	iso := &isolator{cfg: cfg, home: home, ids: ids}
	if cfg.Cgroups {
		root, err := resolveCgroupRoot(cfg)
		if err != nil {
			return nil, err
		}
		iso.cgroups = newCgroupManager(root, cfg)
	}
	return iso, nil
}

func resolveCgroupRoot(cfg isolationConfig) (string, error) {
	unavailable := fmt.Errorf("cgroup v2 indisponível em %s; para manter só o usuário por agente, use RUNNER_ISOLATION_CGROUPS=off", cgroupFSRoot)
	if _, err := os.Stat(filepath.Join(cgroupFSRoot, "cgroup.controllers")); err != nil {
		return "", unavailable
	}
	if cfg.CgroupRoot != "" {
		return cfg.CgroupRoot, nil
	}
	contents, err := os.ReadFile(procSelfCgroup)
	if err != nil {
		return "", unavailable
	}
	for _, line := range strings.Split(string(contents), "\n") {
		if path, ok := strings.CutPrefix(line, "0::"); ok {
			return filepath.Join(cgroupFSRoot, filepath.Clean("/"+path)), nil
		}
	}
	return "", unavailable
}

// fixDir troca dono e modo de uma pasta sem seguir symlink. uid ou gid -1 mantêm o atual.
func fixDir(path string, uid, gid int, mode uint32) error {
	fd, err := syscall.Open(path, syscall.O_RDONLY|syscall.O_DIRECTORY|syscall.O_NOFOLLOW|syscall.O_CLOEXEC, 0)
	if err != nil {
		return fmt.Errorf("isolamento: abrir %s: %w", path, err)
	}
	defer syscall.Close(fd)
	if uid != -1 || gid != -1 {
		if err := syscall.Fchown(fd, uid, gid); err != nil {
			return fmt.Errorf("isolamento: dono de %s: %w", path, err)
		}
	}
	if err := syscall.Fchmod(fd, mode); err != nil {
		return fmt.Errorf("isolamento: modo de %s: %w", path, err)
	}
	return nil
}

// walkNoFollow visita pastas e arquivos comuns por descritor (openat + O_NOFOLLOW), então um
// symlink plantado pelo agente nunca leva o root a mexer em arquivo de fora.
func walkNoFollow(path string, visit func(fd int, st *syscall.Stat_t) error) error {
	fd, err := syscall.Open(path, syscall.O_RDONLY|syscall.O_DIRECTORY|syscall.O_NOFOLLOW|syscall.O_CLOEXEC, 0)
	if err != nil {
		return fmt.Errorf("isolamento: abrir %s: %w", path, err)
	}
	return walkFD(fd, visit)
}

func walkFD(fd int, visit func(fd int, st *syscall.Stat_t) error) error {
	dir := os.NewFile(uintptr(fd), "")
	defer dir.Close()
	var st syscall.Stat_t
	if err := syscall.Fstat(fd, &st); err != nil {
		return err
	}
	if err := visit(fd, &st); err != nil {
		return err
	}
	names, err := dir.Readdirnames(-1)
	if err != nil {
		return err
	}
	for _, name := range names {
		child, err := syscall.Openat(fd, name, syscall.O_RDONLY|syscall.O_NOFOLLOW|syscall.O_NONBLOCK|syscall.O_CLOEXEC, 0)
		if err != nil {
			continue // symlink (ELOOP), socket, sumiu no meio: ignora
		}
		var childStat syscall.Stat_t
		if err := syscall.Fstat(child, &childStat); err != nil {
			syscall.Close(child)
			continue
		}
		switch childStat.Mode & syscall.S_IFMT {
		case syscall.S_IFDIR:
			if err := walkFD(child, visit); err != nil {
				return err
			}
		case syscall.S_IFREG:
			err := visit(child, &childStat)
			syscall.Close(child)
			if err != nil {
				return err
			}
		default:
			syscall.Close(child)
		}
	}
	return nil
}

func ownTree(path string, uid, gid int) error {
	return walkNoFollow(path, func(fd int, st *syscall.Stat_t) error {
		if int(st.Uid) == uid && int(st.Gid) == gid {
			return nil
		}
		return syscall.Fchown(fd, uid, gid)
	})
}

// shareTree põe a árvore no grupo da organização: pastas 2770, arquivos com leitura e escrita do grupo.
func shareTree(path string, gid int) error {
	return walkNoFollow(path, func(fd int, st *syscall.Stat_t) error {
		if int(st.Gid) != gid {
			if err := syscall.Fchown(fd, -1, gid); err != nil {
				return err
			}
		}
		mode := st.Mode & 0o7777
		if st.Mode&syscall.S_IFMT == syscall.S_IFDIR {
			mode = 0o2770
		} else {
			mode = (mode | 0o060) &^ 0o007
		}
		if mode == st.Mode&0o7777 {
			return nil
		}
		return syscall.Fchmod(fd, mode)
	})
}

func (iso *isolator) traversalDirs(orgID string) []string {
	dirs := []string{iso.home, filepath.Join(iso.home, "orgs"), filepath.Join(iso.home, "tasks"), filepath.Join(iso.home, "run"),
		filepath.Join(iso.home, "isolation"), filepath.Join(iso.home, "isolation", "homes")}
	if orgID != "" {
		org := filepath.Join(iso.home, "orgs", orgID)
		dirs = append(dirs, org, filepath.Join(org, "agents"), filepath.Join(org, "teams"))
	}
	return dirs
}

func (iso *isolator) prepareTurn(orgID, agentID string, private, shared []string) (*turnIsolation, error) {
	if orgID == "" || agentID == "" {
		return nil, fmt.Errorf("isolamento exige organização e agente")
	}
	uid, err := iso.ids.agentUID(orgID, agentID)
	if err != nil {
		return nil, err
	}
	orgGID, err := iso.ids.orgGID(orgID)
	if err != nil {
		return nil, err
	}
	turn := &turnIsolation{UID: uid, GID: uid, OrgGID: orgGID, iso: iso}
	if err := os.MkdirAll(filepath.Join(iso.home, "isolation", "homes"), 0711); err != nil {
		return nil, fmt.Errorf("isolamento: criar homes: %w", err)
	}
	for _, dir := range iso.traversalDirs(orgID) {
		if _, err := os.Lstat(dir); os.IsNotExist(err) {
			continue
		}
		if err := fixDir(dir, -1, -1, 0o711); err != nil {
			return nil, err
		}
	}
	turn.Home = filepath.Join(iso.home, "isolation", "homes", strconv.Itoa(uid))
	turn.TmpDir = filepath.Join(turn.Home, "tmp")
	for _, dir := range []string{turn.Home, turn.TmpDir} {
		if err := os.Mkdir(dir, 0700); err != nil && !os.IsExist(err) {
			return nil, fmt.Errorf("isolamento: criar home do agente: %w", err)
		}
		if err := fixDir(dir, uid, uid, 0o700); err != nil {
			return nil, err
		}
	}
	for _, dir := range private {
		if err := fixDir(dir, uid, uid, 0o700); err != nil {
			return nil, err
		}
	}
	for _, dir := range shared {
		if err := fixDir(dir, -1, orgGID, 0o2770); err != nil {
			return nil, err
		}
	}
	if iso.cgroups != nil {
		leaf, err := iso.cgroups.prepareTurn(uid)
		if err != nil {
			return nil, err
		}
		turn.Leaf = leaf
	}
	return turn, nil
}

// grant passa arquivos do turno (temporários criados pelo runner) para o agente, sem seguir symlink.
func (t *turnIsolation) grant(paths ...string) error {
	for _, path := range paths {
		if path == "" {
			continue
		}
		if err := os.Lchown(path, t.UID, t.GID); err != nil {
			return fmt.Errorf("isolamento: entregar %s ao agente: %w", path, err)
		}
	}
	return nil
}

// grantTree entrega uma árvore recém-criada pelo runner (cópia do verify, skills do turno, broker).
func (t *turnIsolation) grantTree(path string) error {
	if path == "" {
		return nil
	}
	return ownTree(path, t.UID, t.GID)
}

func (t *turnIsolation) apply(cmd *exec.Cmd) (func(), error) {
	if cmd.SysProcAttr == nil {
		cmd.SysProcAttr = &syscall.SysProcAttr{}
	}
	cmd.SysProcAttr.Credential = &syscall.Credential{Uid: uint32(t.UID), Gid: uint32(t.GID), Groups: []uint32{uint32(t.OrgGID)}}
	if cmd.Env == nil {
		cmd.Env = os.Environ()
	}
	name := "agent-" + strconv.Itoa(t.UID)
	cmd.Env = append(cmd.Env, "HOME="+t.Home, "TMPDIR="+t.TmpDir, "USER="+name, "LOGNAME="+name)
	if t.Leaf == "" {
		return func() {}, nil
	}
	leaf, err := os.Open(t.Leaf)
	if err != nil {
		return nil, fmt.Errorf("isolamento: abrir cgroup do turno: %w", err)
	}
	cmd.SysProcAttr.UseCgroupFD = true
	cmd.SysProcAttr.CgroupFD = int(leaf.Fd())
	return func() { _ = leaf.Close() }, nil
}

func (t *turnIsolation) finish() {
	if t == nil || t.iso == nil || t.iso.cgroups == nil {
		return
	}
	t.iso.cgroups.finishTurn(t.Leaf)
}

// migrate acerta donos e grupos das pastas existentes na partida, antes de qualquer turno rodar.
func (iso *isolator) migrate() error {
	orgs, err := os.ReadDir(filepath.Join(iso.home, "orgs"))
	if err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return err
	}
	for _, org := range orgs {
		if !org.IsDir() || !safeIsolationName(org.Name()) {
			continue
		}
		orgRoot := filepath.Join(iso.home, "orgs", org.Name())
		gid, err := iso.ids.orgGID(org.Name())
		if err != nil {
			return err
		}
		agents, _ := os.ReadDir(filepath.Join(orgRoot, "agents"))
		for _, agent := range agents {
			if !agent.IsDir() || !safeIsolationName(agent.Name()) {
				continue
			}
			uid, err := iso.ids.agentUID(org.Name(), agent.Name())
			if err != nil {
				return err
			}
			if err := ownTree(filepath.Join(orgRoot, "agents", agent.Name()), uid, uid); err != nil {
				return err
			}
		}
		teams, _ := os.ReadDir(filepath.Join(orgRoot, "teams"))
		for _, team := range teams {
			if !team.IsDir() {
				continue
			}
			if err := shareTree(filepath.Join(orgRoot, "teams", team.Name()), gid); err != nil {
				return err
			}
		}
	}
	dirs := iso.traversalDirs("")
	for _, org := range orgs {
		if org.IsDir() && safeIsolationName(org.Name()) {
			dirs = append(dirs, iso.traversalDirs(org.Name())...)
		}
	}
	for _, dir := range dirs {
		if _, err := os.Lstat(dir); err == nil {
			if err := fixDir(dir, -1, -1, 0o711); err != nil {
				return err
			}
		}
	}
	for _, private := range []string{"config.json"} {
		path := filepath.Join(iso.home, private)
		if info, err := os.Lstat(path); err == nil && info.Mode().IsRegular() && info.Mode().Perm()&0o077 != 0 {
			if err := os.Chmod(path, 0600); err != nil {
				return err
			}
		}
	}
	log.Printf("isolamento Linux: pastas existentes ajustadas em %s", iso.home)
	return nil
}

func safeIsolationName(name string) bool {
	return name != "" && name != "." && name != ".." && !strings.ContainsAny(name, "/\\")
}
