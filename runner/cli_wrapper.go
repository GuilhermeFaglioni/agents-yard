package main

import (
	"bufio"
	"bytes"
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"golang.org/x/sys/unix"
	"io"
	"io/fs"
	"log"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
)

type cliProxyRequest struct {
	ID   string   `json:"id"`
	Argv []string `json:"argv"`
	CWD  string   `json:"cwd"`
}
type cliProxyResponse struct {
	Kind string `json:"kind"`
	Data string `json:"data,omitempty"`
	Code int    `json:"code,omitempty"`
}
type cliProxyExitError int

func (err cliProxyExitError) Error() string {
	return fmt.Sprintf("CLI exited with status %d", int(err))
}
func (err cliProxyExitError) ExitCode() int { return int(err) }

type cliWrapperInfo struct {
	Command   string
	Path      string
	Env       map[string]string
	Available bool
}
type cliAuthorize func(context.Context, string, []string, string) (bool, error)
type cliCredentialProvider func(string) (string, error)
type cliWrapperServer struct {
	listener           net.Listener
	dir, path, workdir string
	envFile            string
	mu                 sync.Mutex
	info               map[string]cliWrapperInfo
	authorize          cliAuthorize
	closed             chan struct{}
	started            bool
	turnCtx            context.Context
	turnCancel         context.CancelFunc
}

func setupCLIWrappers(turn brainTurnWire) (*cliWrapperServer, error) {
	return setupCLIWrappersWithCredentialProvider(turn, hostCLICredential)
}
func hostCLICredential(command string) (string, error) {
	if command != "gh" {
		return "", fmt.Errorf("host credentials unsupported")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "gh", "auth", "token")
	cmd.WaitDelay = 500 * time.Millisecond
	output, err := cmd.Output()
	if err != nil {
		return "", fmt.Errorf("host credentials unavailable")
	}
	value := strings.TrimSpace(string(output))
	if value == "" || strings.ContainsAny(value, "\r\n") {
		return "", fmt.Errorf("host credentials unavailable")
	}
	return value, nil
}
func setupCLIWrappersWithCredentialProvider(turn brainTurnWire, provider cliCredentialProvider) (*cliWrapperServer, error) {
	return setupCLIWrappersWithAuthorization(turn, provider, nil, turn.CWD)
}
func setupCLIWrappersWithAuthorization(turn brainTurnWire, provider cliCredentialProvider, authorize cliAuthorize, workdir string) (*cliWrapperServer, error) {
	bashEnabled := turn.Tools == nil || slices.Contains(turn.Tools, "Bash")
	if turn.Verify || !bashEnabled || len(turn.CliTools) == 0 {
		return nil, nil
	}
	if turn.Env == nil {
		turn.Env = map[string]map[string]string{}
	}
	if workdir == "" {
		return nil, nil
	}
	root, err := filepath.EvalSymlinks(workdir)
	if err != nil {
		return nil, fmt.Errorf("could not prepare CLI tools")
	}
	root, err = filepath.Abs(root)
	if err != nil {
		return nil, fmt.Errorf("could not prepare CLI tools")
	}
	trusted := map[string]bool{}
	if turn.TrustedTools != nil {
		for _, command := range turn.TrustedTools.CliCommands {
			trusted[command] = true
		}
	}
	values := map[string]string{}
	for id, env := range turn.Env {
		for key, value := range env {
			command, preset := "", ""
			for _, tool := range turn.CliTools {
				if tool.ID == id {
					command, preset = tool.Command, tool.PresetKey
					break
				}
			}
			if !validCLISecretNameForPreset(preset, command, key) {
				return nil, fmt.Errorf("invalid CLI environment")
			}
			if previous, ok := values[key]; ok && previous != value {
				return nil, fmt.Errorf("cli_env_conflict")
			}
			values[key] = value
		}
	}
	runnerHome := os.Getenv("RUNNER_HOME")
	if runnerHome == "" {
		runnerHome = filepath.Join(userHome(), ".agents-yard-runner")
	}
	runnerHome, err = filepath.Abs(runnerHome)
	if err != nil {
		return nil, fmt.Errorf("could not prepare CLI tools")
	}
	if hasGlobMeta(runnerHome) {
		log.Printf("CLI wrappers not mounted: reason=glob_metacharacters path=%q", runnerHome)
		return nil, fmt.Errorf("could not prepare CLI tools: RUNNER_HOME contains glob metacharacters")
	}
	if err := os.MkdirAll(runnerHome, 0700); err != nil {
		return nil, fmt.Errorf("could not prepare CLI tools")
	}
	runnerHome, err = filepath.EvalSymlinks(runnerHome)
	if err != nil {
		return nil, fmt.Errorf("could not prepare CLI tools")
	}
	runRoot := filepath.Join(runnerHome, "run")
	if err := os.MkdirAll(runRoot, 0700); err != nil {
		return nil, fmt.Errorf("could not prepare CLI tools: create run directory: %w", err)
	}
	info, err := os.Lstat(runRoot)
	if err != nil || !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
		return nil, fmt.Errorf("could not prepare CLI tools: unsafe run directory")
	}
	if err := os.Chmod(runRoot, 0700); err != nil {
		return nil, fmt.Errorf("could not prepare CLI tools")
	}
	dir, err := os.MkdirTemp(runRoot, "t-")
	if err != nil {
		return nil, fmt.Errorf("could not prepare CLI tools: create turn directory: %w", err)
	}
	_ = os.Chmod(dir, 0700)
	if hasGlobMeta(dir) {
		log.Printf("CLI wrappers not mounted: reason=glob_metacharacters path=%q", dir)
		_ = os.RemoveAll(dir)
		return nil, fmt.Errorf("could not prepare CLI tools: turn directory contains glob metacharacters")
	}
	socket := filepath.Join(dir, "s")
	listener, err := net.Listen("unix", socket)
	if err != nil {
		_ = os.RemoveAll(dir)
		return nil, fmt.Errorf("could not prepare CLI tools: listen on %q: %w", socket, err)
	}
	_ = os.Chmod(socket, 0600)
	turnCtx, turnCancel := context.WithCancel(context.Background())
	server := &cliWrapperServer{listener: listener, dir: dir, path: socket, info: map[string]cliWrapperInfo{}, workdir: root, authorize: authorize, closed: make(chan struct{}), turnCtx: turnCtx, turnCancel: turnCancel}
	seen := map[string]bool{}
	for _, tool := range turn.CliTools {
		secret := turn.Env[tool.ID]
		name := filepath.Base(tool.Command)
		if name == "" || name == "." || name == string(filepath.Separator) {
			server.close()
			return nil, fmt.Errorf("invalid CLI command")
		}
		binary, e := exec.LookPath(tool.Command)
		available := e == nil
		if e != nil {
			log.Printf("CLI wrapper binary unavailable: command=%q reason=not_found; installing fail-closed wrapper", tool.Command)
			binary = tool.Command
		}
		if available && tool.PresetKey == "gh" && tool.Command == "gh" && trusted[tool.Command] && len(secret) == 0 && provider != nil {
			token, credentialErr := provider("gh")
			if credentialErr != nil || token == "" {
				log.Printf("CLI wrapper credential unavailable: command=%q reason=host_credentials_unavailable; keeping proxy wrapper mounted", tool.Command)
			} else {
				secret = map[string]string{"GH_TOKEN": token}
			}
		}
		if seen[name] {
			server.close()
			return nil, fmt.Errorf("duplicate CLI command")
		}
		seen[name] = true
		if !available {
			secret = nil
		}
		server.info[tool.ID] = cliWrapperInfo{Command: name, Path: binary, Env: secret, Available: available}
		wrapper := "#!/bin/sh\nexec " + shellQuote(executablePath()) + " __cli-wrapper \"$YARD_CLI_SOCKET\" " + shellQuote(tool.ID) + " -- \"$@\"\n"
		if e = os.WriteFile(filepath.Join(dir, name), []byte(wrapper), 0500); e != nil {
			server.close()
			return nil, fmt.Errorf("could not prepare CLI tools")
		}
	}
	if len(server.info) == 0 {
		log.Printf("CLI wrappers not mounted: reason=no_available_commands")
		server.close()
		return nil, nil
	}
	server.envFile = filepath.Join(dir, "claude-env")
	envScript := "export PATH=" + shellQuote(dir) + "\"${PATH:+:$PATH}\"\n" +
		"export YARD_CLI_SOCKET=" + shellQuote(socket) + "\n"
	if err := os.WriteFile(server.envFile, []byte(envScript), 0600); err != nil {
		server.close()
		return nil, fmt.Errorf("could not prepare CLI tools: write Claude environment file: %w", err)
	}
	if err := os.Chmod(server.envFile, 0400); err != nil {
		server.close()
		return nil, fmt.Errorf("could not prepare CLI tools: protect Claude environment file: %w", err)
	}
	if err := os.Chmod(dir, 0500); err != nil {
		server.close()
		return nil, fmt.Errorf("could not prepare CLI tools: protect turn directory: %w", err)
	}
	server.started = true
	log.Printf("CLI wrappers mounted: count=%d", len(server.info))
	go server.serve()
	return server, nil
}
func validCLISecretName(key string) bool {
	if key == "" {
		return false
	}
	for index, char := range key {
		if !(char == '_' || char >= 'A' && char <= 'Z' || char >= 'a' && char <= 'z' || index > 0 && char >= '0' && char <= '9') {
			return false
		}
	}
	reserved := map[string]bool{"PATH": true, "HOME": true, "SHELL": true, "LANG": true, "TERM": true, "TMPDIR": true, "BROWSER": true, "PAGER": true, "EDITOR": true, "VISUAL": true, "GH_PAGER": true, "GLAB_PAGER": true, "GH_CONFIG_DIR": true, "GLAB_CONFIG_DIR": true, "NO_COLOR": true, "GH_PROMPT_DISABLED": true, "GH_NO_UPDATE_NOTIFIER": true, "GIT_TERMINAL_PROMPT": true, "BASH_ENV": true, "ENV": true, "IFS": true, "SHELLOPTS": true, "CDPATH": true, "RUBYOPT": true, "PERL5OPT": true, "NODE_OPTIONS": true}
	return !reserved[key] && !strings.HasSuffix(key, "_PAGER") && !strings.HasPrefix(key, "GIT_") && !strings.HasPrefix(key, "XDG_") && !strings.HasPrefix(key, "LD_") && !strings.HasPrefix(key, "DYLD_") && !strings.HasPrefix(key, "PYTHON")
}
func validCLISecretNameForPreset(preset, command, key string) bool {
	allow := map[string]map[string]bool{
		"gh":     {"GH_TOKEN": true, "GITHUB_TOKEN": true, "GH_HOST": true, "GH_ENTERPRISE_TOKEN": true},
		"glab":   {"GITLAB_TOKEN": true, "GITLAB_HOST": true},
		"vercel": {"VERCEL_TOKEN": true}, "supabase": {"SUPABASE_ACCESS_TOKEN": true},
		"stripe": {"STRIPE_API_KEY": true}, "fly": {"FLY_API_TOKEN": true},
	}
	if preset == "gh" || command == "gh" {
		return allow["gh"][key]
	}
	if preset == "glab" || command == "glab" {
		return allow["glab"][key]
	}
	if allowed, ok := allow[preset]; ok {
		return allowed[key]
	}
	return validCLISecretName(key)
}
func (server *cliWrapperServer) secretValues() []string {
	if server == nil {
		return nil
	}
	server.mu.Lock()
	defer server.mu.Unlock()
	values := []string{}
	for _, info := range server.info {
		for _, value := range info.Env {
			if value != "" {
				values = append(values, value)
			}
		}
	}
	slices.SortFunc(values, func(a, b string) int { return len(b) - len(a) })
	return values
}
func shellQuote(value string) string { return "'" + strings.ReplaceAll(value, "'", "'\\''") + "'" }
func executablePath() string {
	path, err := os.Executable()
	if err != nil {
		return "agents-yard-runner"
	}
	return path
}
func (server *cliWrapperServer) serve() {
	for {
		conn, err := server.listener.Accept()
		if err != nil {
			close(server.closed)
			return
		}
		go server.handle(conn)
	}
}
func (server *cliWrapperServer) handle(conn net.Conn) {
	defer conn.Close()
	reader := bufio.NewReader(conn)
	var req cliProxyRequest
	decoder := json.NewDecoder(reader)
	if decoder.Decode(&req) != nil {
		server.write(conn, cliProxyResponse{Kind: "deny", Data: "invalid CLI proxy request"})
		return
	}
	server.mu.Lock()
	info, ok := server.info[req.ID]
	server.mu.Unlock()
	cwd, err := filepath.EvalSymlinks(req.CWD)
	if err != nil {
		server.write(conn, cliProxyResponse{Kind: "deny", Data: "working directory must be inside the task workdir"})
		return
	}
	cwd, err = filepath.Abs(cwd)
	if err != nil || !withinPath(server.workdir, cwd) {
		server.write(conn, cliProxyResponse{Kind: "deny", Data: "working directory must be inside the task workdir"})
		return
	}
	if ok && !info.Available {
		server.write(conn, cliProxyResponse{Kind: "deny", Data: "CLI command is not installed on this machine"})
		return
	}
	if !ok || server.authorize == nil {
		server.write(conn, cliProxyResponse{Kind: "deny", Data: "CLI command requires approval; ask the user"})
		return
	}
	requestCtx, requestCancel := context.WithTimeout(server.turnCtx, 10*time.Minute)
	defer requestCancel()
	monitor := io.MultiReader(decoder.Buffered(), reader)
	go func() {
		var probe [1]byte
		for {
			n, readErr := monitor.Read(probe[:])
			if n > 0 && !strings.ContainsRune(" \r\n\t", rune(probe[0])) {
				requestCancel()
				return
			}
			if readErr != nil {
				requestCancel()
				return
			}
		}
	}()
	allow, e := server.authorize(requestCtx, req.ID, req.Argv, cwd)
	if e != nil || !allow {
		server.write(conn, cliProxyResponse{Kind: "deny", Data: "CLI command was denied or approval does not match this argv and cwd; ask the user to approve the exact command without shell expansion"})
		return
	}
	if len(req.Argv) == 0 {
		server.write(conn, cliProxyResponse{Kind: "exit", Code: 2})
		return
	}
	ctx, cancel := context.WithTimeout(requestCtx, 10*time.Minute)
	defer cancel()
	workTemp, err := os.MkdirTemp("", "yard-cli-cwd-")
	if err != nil {
		server.write(conn, cliProxyResponse{Kind: "exit", Code: 126})
		return
	}
	defer os.RemoveAll(workTemp)
	homeTemp, err := os.MkdirTemp("", "yard-cli-home-")
	if err != nil {
		server.write(conn, cliProxyResponse{Kind: "exit", Code: 126})
		return
	}
	defer os.RemoveAll(homeTemp)
	cmd := exec.CommandContext(ctx, info.Path, req.Argv...)
	cmd.Dir = workTemp
	cmd.Env = minimalCLIEnv(info.Env, homeTemp)
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error {
		if cmd.Process == nil {
			return nil
		}
		return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
	}
	stdout, _ := cmd.StdoutPipe()
	stderr, _ := cmd.StderrPipe()
	if err := cmd.Start(); err != nil {
		server.write(conn, cliProxyResponse{Kind: "exit", Code: 126})
		return
	}
	var wg sync.WaitGroup
	var writeMu sync.Mutex
	var streamed atomic.Int64
	const maxCLIOutput = int64(2 * 1024 * 1024)
	write := func(response cliProxyResponse) {
		writeMu.Lock()
		server.write(conn, response)
		writeMu.Unlock()
	}
	secrets := server.secretValues()
	stream := func(kind string, pipe io.Reader) {
		defer wg.Done()
		buf := make([]byte, 4096)
		pending := []byte{}
		maxSecret := 1
		for _, secret := range secrets {
			if len(secret) > maxSecret {
				maxSecret = len(secret)
			}
		}
		for {
			n, e := pipe.Read(buf)
			if n > 0 {
				pending = append(pending, buf[:n]...)
			}
			cut := len(pending)
			if e == nil && cut >= maxSecret {
				cut -= maxSecret - 1
			}
			if e == nil && cut > 0 {
				cut = safeStreamPrefix(pending, cut, secrets)
			}
			if cut > 0 {
				if streamed.Add(int64(cut)) > maxCLIOutput {
					cancel()
					return
				}
				safe := redactSecretBytes(pending[:cut], secrets)
				write(cliProxyResponse{Kind: kind, Data: base64.StdEncoding.EncodeToString(safe)})
				pending = append(pending[:0], pending[cut:]...)
			}
			if e != nil {
				if len(pending) > 0 {
					if streamed.Add(int64(len(pending))) > maxCLIOutput {
						cancel()
						return
					}
					safe := redactSecretBytes(pending, secrets)
					write(cliProxyResponse{Kind: kind, Data: base64.StdEncoding.EncodeToString(safe)})
				}
				return
			}
		}
	}
	wg.Add(2)
	go stream("stdout", stdout)
	go stream("stderr", stderr)
	wg.Wait()
	err = cmd.Wait()
	code := 0
	if err != nil {
		var ee *exec.ExitError
		if errors.As(err, &ee) {
			code = ee.ExitCode()
		} else {
			code = 126
		}
	}
	if code == 0 {
		if dest, ok := cliCloneDestination(req.Argv); ok {
			if moveErr := moveClonedRepository(workTemp, server.workdir, dest); moveErr != nil {
				code = 1
				write(cliProxyResponse{Kind: "stderr", Data: base64.StdEncoding.EncodeToString([]byte("clone destination rejected: " + moveErr.Error()))})
			}
		}
	}
	write(cliProxyResponse{Kind: "exit", Code: code})
}

func cliCloneDestination(argv []string) (string, bool) {
	if len(argv) < 2 || argv[0] != "repo" || argv[1] != "clone" {
		return "", false
	}
	if len(argv) != 3 && len(argv) != 4 {
		return "", true
	}
	for _, arg := range argv[2:] {
		if arg == "" || strings.HasPrefix(arg, "-") {
			return "", true
		}
	}
	if len(argv) == 4 {
		return argv[3], true
	}
	return strings.TrimSuffix(filepath.Base(strings.TrimSuffix(argv[2], ".git")), ".git"), true
}

func moveClonedRepository(sourceRoot, workdir, relativeDest string) error {
	if relativeDest == "" || filepath.IsAbs(relativeDest) {
		return fmt.Errorf("invalid destination")
	}
	parts := strings.FieldsFunc(relativeDest, func(r rune) bool { return r == '/' || r == '\\' })
	if len(parts) == 0 {
		return fmt.Errorf("invalid destination")
	}
	for _, part := range parts {
		if part == "" || part == "." || part == ".." || strings.EqualFold(part, ".claude") || strings.EqualFold(part, ".git") {
			return fmt.Errorf("protected destination")
		}
	}
	root, err := filepath.EvalSymlinks(workdir)
	if err != nil {
		return err
	}
	root, err = filepath.Abs(root)
	if err != nil {
		return err
	}
	parentFD, err := openOrCreateSafeDir(root, parts[:len(parts)-1])
	if err != nil {
		return err
	}
	defer unix.Close(parentFD)
	name := parts[len(parts)-1]
	if exists, err := dirHasCaseInsensitiveEntry(parentFD, name); err != nil {
		return err
	} else if exists {
		return fmt.Errorf("destination already exists")
	}
	sourceParts := append([]string{sourceRoot}, parts...)
	source := filepath.Join(sourceParts...)
	info, err := os.Lstat(source)
	if err != nil || !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
		return fmt.Errorf("cloned directory missing or unsafe")
	}
	if err := validateCloneTree(source); err != nil {
		return err
	}
	sourceFD, err := unix.Open(sourceRoot, unix.O_RDONLY|unix.O_DIRECTORY|unix.O_CLOEXEC, 0)
	if err != nil {
		return err
	}
	defer unix.Close(sourceFD)
	sourceName := strings.Join(parts, string(filepath.Separator))
	if exists, err := dirHasCaseInsensitiveEntry(parentFD, name); err != nil {
		return err
	} else if exists {
		return fmt.Errorf("destination already exists")
	}
	if err := renameatNoReplace(sourceFD, sourceName, parentFD, name); err == nil {
		return nil
	} else if !errors.Is(err, syscall.EXDEV) {
		return err
	}
	var stageName string
	for range 8 {
		var randomName [16]byte
		if _, err := rand.Read(randomName[:]); err != nil {
			return err
		}
		stageName = ".yard-clone-" + hex.EncodeToString(randomName[:])
		err := unix.Mkdirat(parentFD, stageName, 0700)
		if err == nil {
			break
		}
		if !errors.Is(err, syscall.EEXIST) {
			return err
		}
		stageName = ""
	}
	if stageName == "" {
		return fmt.Errorf("could not allocate clone staging directory")
	}
	stageFD, err := unix.Openat(parentFD, stageName, unix.O_RDONLY|unix.O_DIRECTORY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
	if err != nil {
		_ = unix.Unlinkat(parentFD, stageName, unix.AT_REMOVEDIR)
		return err
	}
	defer unix.Close(stageFD)
	stageMoved := false
	defer func() {
		if !stageMoved {
			_ = removeCloneTreeAt(parentFD, stageName)
		}
	}()
	srcTreeFD, err := unix.Openat(sourceFD, sourceName, unix.O_RDONLY|unix.O_DIRECTORY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
	if err != nil {
		return err
	}
	defer unix.Close(srcTreeFD)
	if err := copyCloneFD(srcTreeFD, stageFD); err != nil {
		return err
	}
	if exists, err := dirHasCaseInsensitiveEntry(parentFD, name); err != nil {
		return err
	} else if exists {
		return fmt.Errorf("destination already exists")
	}
	if err := renameatNoReplace(parentFD, stageName, parentFD, name); err != nil {
		return err
	}
	stageMoved = true
	return nil
}

func safeStreamPrefix(pending []byte, cut int, secrets []string) int {
	for {
		before := cut
		for _, secret := range secrets {
			limit := min(len(secret)-1, cut)
			for overlap := limit; overlap > 0; overlap-- {
				if bytes.Equal(pending[cut-overlap:cut], []byte(secret[:overlap])) {
					cut -= overlap
					break
				}
			}
		}
		if cut == before {
			return cut
		}
	}
}

func validateCloneTree(source string) error {
	return filepath.WalkDir(source, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		info, err := os.Lstat(path)
		if err != nil {
			return err
		}
		if !info.IsDir() && !info.Mode().IsRegular() {
			return fmt.Errorf("clone contains unsafe file")
		}
		return nil
	})
}

func openOrCreateSafeDir(root string, parts []string) (int, error) {
	fd, err := unix.Open(root, unix.O_RDONLY|unix.O_DIRECTORY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
	if err != nil {
		return -1, err
	}
	for _, part := range parts {
		hasPart, e := dirHasExactEntry(fd, part)
		if e != nil {
			unix.Close(fd)
			return -1, e
		}
		if !hasPart {
			hasSimilar, e := dirHasCaseInsensitiveEntry(fd, part)
			if e != nil {
				unix.Close(fd)
				return -1, e
			}
			if hasSimilar {
				unix.Close(fd)
				return -1, fmt.Errorf("case-insensitive path collision")
			}
			if e = unix.Mkdirat(fd, part, 0700); e != nil && !errors.Is(e, syscall.EEXIST) {
				unix.Close(fd)
				return -1, e
			}
		}
		next, e := unix.Openat(fd, part, unix.O_RDONLY|unix.O_DIRECTORY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
		if e != nil {
			unix.Close(fd)
			return -1, e
		}
		unix.Close(fd)
		fd = next
	}
	return fd, nil
}

func dirHasExactEntry(fd int, name string) (bool, error) {
	dup, err := unix.Openat(fd, ".", unix.O_RDONLY|unix.O_DIRECTORY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
	if err != nil {
		return false, err
	}
	dir := os.NewFile(uintptr(dup), "destination-parent")
	defer dir.Close()
	entries, err := dir.ReadDir(-1)
	if err != nil {
		return false, err
	}
	for _, entry := range entries {
		if entry.Name() == name {
			return true, nil
		}
	}
	return false, nil
}

func dirHasCaseInsensitiveEntry(fd int, name string) (bool, error) {
	dup, err := unix.Openat(fd, ".", unix.O_RDONLY|unix.O_DIRECTORY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
	if err != nil {
		return false, err
	}
	dir := os.NewFile(uintptr(dup), "destination-parent")
	defer dir.Close()
	entries, err := dir.ReadDir(-1)
	if err != nil {
		return false, err
	}
	for _, entry := range entries {
		if strings.EqualFold(entry.Name(), name) {
			return true, nil
		}
	}
	return false, nil
}

func copyCloneFD(source, destination int) error {
	dup, err := unix.Dup(source)
	if err != nil {
		return err
	}
	dir := os.NewFile(uintptr(dup), "clone-source")
	entries, err := dir.ReadDir(-1)
	_ = dir.Close()
	if err != nil {
		return err
	}
	for _, entry := range entries {
		name := entry.Name()
		info, err := entry.Info()
		if err != nil {
			return err
		}
		if info.IsDir() {
			if err := unix.Mkdirat(destination, name, uint32(info.Mode().Perm())); err != nil {
				return err
			}
			src, err := unix.Openat(source, name, unix.O_RDONLY|unix.O_DIRECTORY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
			if err != nil {
				return err
			}
			dst, err := unix.Openat(destination, name, unix.O_RDONLY|unix.O_DIRECTORY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
			if err != nil {
				unix.Close(src)
				return err
			}
			err = copyCloneFD(src, dst)
			unix.Close(src)
			unix.Close(dst)
			if err != nil {
				return err
			}
			continue
		}
		if !info.Mode().IsRegular() {
			return fmt.Errorf("clone contains special file")
		}
		src, err := unix.Openat(source, name, unix.O_RDONLY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
		if err != nil {
			return err
		}
		dst, err := unix.Openat(destination, name, unix.O_CREAT|unix.O_EXCL|unix.O_WRONLY|unix.O_NOFOLLOW|unix.O_CLOEXEC, uint32(info.Mode().Perm()))
		if err != nil {
			unix.Close(src)
			return err
		}
		in, out := os.NewFile(uintptr(src), name), os.NewFile(uintptr(dst), name)
		_, err = io.Copy(out, in)
		in.Close()
		closeErr := out.Close()
		if err != nil {
			return err
		}
		if closeErr != nil {
			return closeErr
		}
	}
	return nil
}

func removeCloneTreeAt(parentFD int, name string) error {
	dirFD, err := unix.Openat(parentFD, name, unix.O_RDONLY|unix.O_DIRECTORY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
	if err != nil {
		if errors.Is(err, syscall.ENOENT) {
			return nil
		}
		return err
	}
	defer unix.Close(dirFD)
	readerFD, err := unix.Openat(dirFD, ".", unix.O_RDONLY|unix.O_DIRECTORY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
	if err != nil {
		return err
	}
	dir := os.NewFile(uintptr(readerFD), "clone-stage-cleanup")
	entries, readErr := dir.ReadDir(-1)
	_ = dir.Close()
	if readErr != nil {
		return readErr
	}
	for _, entry := range entries {
		info, err := entry.Info()
		if err != nil {
			if errors.Is(err, syscall.ENOENT) {
				continue
			}
			return err
		}
		if info.IsDir() {
			if err := removeCloneTreeAt(dirFD, entry.Name()); err != nil {
				return err
			}
		} else if err := unix.Unlinkat(dirFD, entry.Name(), 0); err != nil {
			if errors.Is(err, syscall.ENOENT) {
				continue
			}
			return err
		}
	}
	return unix.Unlinkat(parentFD, name, unix.AT_REMOVEDIR)
}
func redactSecretBytes(value []byte, secrets []string) []byte {
	result := append([]byte(nil), value...)
	for _, secret := range secrets {
		if secret != "" {
			result = bytes.ReplaceAll(result, []byte(secret), []byte("[redacted]"))
		}
	}
	return result
}
func (server *cliWrapperServer) write(conn net.Conn, response cliProxyResponse) {
	_ = json.NewEncoder(conn).Encode(response)
}
func withinPath(root, path string) bool {
	rel, err := filepath.Rel(root, path)
	return err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}
func minimalCLIEnv(secret map[string]string, isolatedHome string) []string {
	keys := []string{"PATH", "HOME", "LANG", "TERM", "TMPDIR"}
	result := []string{}
	for _, key := range keys {
		if key == "HOME" {
			result = append(result, "HOME="+isolatedHome)
			continue
		}
		if value := os.Getenv(key); value != "" {
			result = append(result, key+"="+value)
		}
	}
	result = append(result, "GH_PAGER=cat", "PAGER=cat", "NO_COLOR=1", "GH_PROMPT_DISABLED=1", "GH_NO_UPDATE_NOTIFIER=1")
	gitConfig := []string{"core.fsmonitor=false", "core.hooksPath=/dev/null", "core.sshCommand=false", "core.askPass=", "core.pager=cat", "protocol.ext.allow=never", "protocol.file.allow=never", "credential.helper=", "filter.lfs.process=", "filter.lfs.smudge=", "filter.lfs.required=false"}
	result = append(result, "GIT_CONFIG_NOSYSTEM=1", "GIT_CONFIG_GLOBAL=/dev/null", "GIT_TERMINAL_PROMPT=0", "GIT_TEMPLATE_DIR=", "GIT_CONFIG_COUNT="+fmt.Sprint(len(gitConfig)))
	for i, item := range gitConfig {
		parts := strings.SplitN(item, "=", 2)
		result = append(result, fmt.Sprintf("GIT_CONFIG_KEY_%d=%s", i, parts[0]), fmt.Sprintf("GIT_CONFIG_VALUE_%d=%s", i, parts[1]))
	}
	for k, v := range secret {
		result = append(result, k+"="+v)
	}
	return result
}
func (server *cliWrapperServer) pathEnv() string {
	current := os.Getenv("PATH")
	if current == "" {
		return server.dir
	}
	return server.dir + string(os.PathListSeparator) + current
}
func hasGlobMeta(path string) bool { return strings.ContainsAny(path, "*?[]") }

func cliBinaryDenyReadPaths(info cliWrapperInfo) []string {
	paths := []string{}
	add := func(path string) {
		if path == "" {
			return
		}
		absolute, err := filepath.Abs(path)
		if err != nil {
			return
		}
		resolved, resolveErr := filepath.EvalSymlinks(absolute)
		if resolveErr == nil && hasSharedCLIShim(resolved, info.Command) || hasSharedCLIShim(absolute, info.Command) {
			log.Printf("CLI binary denyRead skipped dispatcher: command=%q path=%q", info.Command, absolute)
			return
		}
		paths = append(paths, absolute)
		if resolveErr == nil && resolved != absolute {
			paths = append(paths, resolved)
		}
	}
	add(info.Path)
	if info.Command != "" {
		for _, dir := range filepath.SplitList(os.Getenv("PATH")) {
			if dir == "" {
				continue
			}
			add(filepath.Join(dir, info.Command))
		}
		if runtime.GOOS == "darwin" {
			paths = append(paths, filepath.Join("/opt/homebrew/opt", info.Command), filepath.Join("/opt/homebrew/Cellar", info.Command))
		}
	}
	slices.Sort(paths)
	return slices.Compact(paths)
}

func hasSharedCLIShim(path, command string) bool {
	clean := filepath.Clean(path)
	for _, part := range strings.Split(clean, string(filepath.Separator)) {
		if part == "shims" {
			return true
		}
	}
	if filepath.Base(clean) == command {
		return false
	}
	switch filepath.Base(clean) {
	case "mise", "asdf", "volta", "volta-shim", "pyenv":
		return true
	default:
		return false
	}
}

func (server *cliWrapperServer) close() {
	if server == nil {
		return
	}
	if server.turnCancel != nil {
		server.turnCancel()
	}
	_ = server.listener.Close()
	if server.started {
		<-server.closed
	}
	if server.turnCancel != nil {
		server.turnCancel()
	}
	_ = os.Chmod(server.dir, 0700)
	_ = os.RemoveAll(server.dir)
}
func runCLIWrapper(socket, id string, args []string) error {
	cwd, err := os.Getwd()
	if err != nil {
		return err
	}
	return runCLIWrapperAt(socket, id, args, cwd)
}
func runCLIWrapperAt(socket, id string, args []string, cwd string) error {
	return runCLIWrapperIO(socket, id, args, cwd, os.Stdout, os.Stderr)
}
func runCLIWrapperIO(socket, id string, args []string, cwd string, stdout, stderr io.Writer) error {
	conn, err := net.Dial("unix", socket)
	if err != nil {
		_, _ = fmt.Fprintln(stderr, "CLI proxy unavailable in this sandbox")
		return fmt.Errorf("CLI proxy unavailable in this sandbox")
	}
	defer conn.Close()
	request, marshalErr := json.Marshal(cliProxyRequest{ID: id, Argv: args, CWD: cwd})
	if marshalErr != nil {
		return marshalErr
	}
	if _, err = io.Copy(conn, bytes.NewReader(request)); err != nil {
		return err
	}
	reader := bufio.NewReader(conn)
	decoder := json.NewDecoder(reader)
	for {
		var response cliProxyResponse
		if err = decoder.Decode(&response); err != nil {
			return fmt.Errorf("CLI proxy unavailable: %w", err)
		}
		switch response.Kind {
		case "deny":
			_, _ = fmt.Fprintln(stderr, response.Data)
			return fmt.Errorf("CLI command requires approval")
		case "stdout":
			data, e := base64.StdEncoding.DecodeString(response.Data)
			if e != nil {
				return e
			}
			_, _ = stdout.Write(data)
		case "stderr":
			data, e := base64.StdEncoding.DecodeString(response.Data)
			if e != nil {
				return e
			}
			_, _ = stderr.Write(data)
		case "exit":
			if response.Code != 0 {
				return cliProxyExitError(response.Code)
			}
			return nil
		default:
			return fmt.Errorf("invalid CLI proxy response")
		}
	}
}
func cliWrapperMain(args []string) {
	if len(args) < 3 || args[2] != "--" {
		os.Exit(126)
	}
	if err := runCLIWrapper(args[0], args[1], args[3:]); err != nil {
		var ee interface{ ExitCode() int }
		if errors.As(err, &ee) {
			os.Exit(ee.ExitCode())
		}
		os.Exit(126)
	}
}
func collectTurnSecrets(turn brainTurnWire) []string {
	values := []string{}
	if turn.Provider != nil && turn.Provider.Key != "" {
		values = append(values, turn.Provider.Key)
	}
	for _, env := range turn.Env {
		for _, v := range env {
			if v != "" {
				values = append(values, v)
			}
		}
	}
	for _, server := range turn.McpServers {
		for _, env := range []map[string]string{server.Env, server.Headers} {
			for _, v := range env {
				if v != "" {
					values = append(values, v)
				}
			}
		}
	}
	slices.SortFunc(values, func(a, b string) int { return len(b) - len(a) })
	return values
}
func redactSecretString(value string, secrets []string) string {
	for _, secret := range secrets {
		value = strings.ReplaceAll(value, secret, "[redacted]")
	}
	return value
}
func redactSecretValue(value any, secrets []string) any {
	switch typed := value.(type) {
	case string:
		return redactSecretString(typed, secrets)
	case []any:
		for i := range typed {
			typed[i] = redactSecretValue(typed[i], secrets)
		}
	case map[string]any:
		for k, v := range typed {
			typed[k] = redactSecretValue(v, secrets)
		}
	}
	return value
}
