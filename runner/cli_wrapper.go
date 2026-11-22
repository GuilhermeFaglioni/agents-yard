package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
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
	Path string
	Env  map[string]string
}
type cliAuthorize func(context.Context, string, []string, string) (bool, error)
type cliCredentialProvider func(string) (string, error)
type cliWrapperServer struct {
	listener           net.Listener
	dir, path, workdir string
	mu                 sync.Mutex
	info               map[string]cliWrapperInfo
	authorize          cliAuthorize
	closed             chan struct{}
	started            bool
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
	for _, tool := range turn.CliTools {
		if tool.PresetKey == "gh" && tool.Command == "gh" && trusted[tool.Command] && len(turn.Env[tool.ID]) == 0 && provider != nil {
			token, e := provider("gh")
			if e != nil || token == "" {
				return nil, fmt.Errorf("host credentials unavailable")
			}
			turn.Env[tool.ID] = map[string]string{"GH_TOKEN": token}
		}
	}
	values := map[string]string{}
	for _, env := range turn.Env {
		for key, value := range env {
			if !validCLISecretName(key) {
				return nil, fmt.Errorf("invalid CLI environment")
			}
			if previous, ok := values[key]; ok && previous != value {
				return nil, fmt.Errorf("cli_env_conflict")
			}
			values[key] = value
		}
	}
	dir, err := os.MkdirTemp("/tmp", "y-")
	if err != nil {
		dir, err = os.MkdirTemp("", "y-")
	}
	if err != nil {
		return nil, fmt.Errorf("could not prepare CLI tools")
	}
	_ = os.Chmod(dir, 0700)
	socket := filepath.Join(dir, "c.sock")
	listener, err := net.Listen("unix", socket)
	if err != nil {
		_ = os.RemoveAll(dir)
		return nil, fmt.Errorf("could not prepare CLI tools")
	}
	_ = os.Chmod(socket, 0600)
	server := &cliWrapperServer{listener: listener, dir: dir, path: socket, info: map[string]cliWrapperInfo{}, workdir: root, authorize: authorize, closed: make(chan struct{})}
	seen := map[string]bool{}
	for _, tool := range turn.CliTools {
		secret := turn.Env[tool.ID]
		name := filepath.Base(tool.Command)
		if name == "" || name == "." || name == string(filepath.Separator) {
			server.close()
			return nil, fmt.Errorf("invalid CLI command")
		}
		binary, e := exec.LookPath(tool.Command)
		if e != nil {
			continue
		}
		if seen[name] {
			server.close()
			return nil, fmt.Errorf("duplicate CLI command")
		}
		seen[name] = true
		server.info[tool.ID] = cliWrapperInfo{Path: binary, Env: secret}
		wrapper := "#!/bin/sh\nexec " + shellQuote(executablePath()) + " __cli-wrapper " + shellQuote(socket) + " " + shellQuote(tool.ID) + " -- \"$@\"\n"
		if e = os.WriteFile(filepath.Join(dir, name), []byte(wrapper), 0700); e != nil {
			server.close()
			return nil, fmt.Errorf("could not prepare CLI tools")
		}
	}
	if len(server.info) == 0 {
		server.close()
		return nil, nil
	}
	server.started = true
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
	reserved := map[string]bool{
		"PATH": true, "HOME": true, "LANG": true, "TERM": true, "TMPDIR": true,
		"GH_PAGER": true, "PAGER": true, "NO_COLOR": true, "GH_PROMPT_DISABLED": true,
		"GH_NO_UPDATE_NOTIFIER": true, "LD_PRELOAD": true, "LD_LIBRARY_PATH": true,
		"LD_AUDIT": true, "LD_DEBUG": true, "NODE_OPTIONS": true, "BASH_ENV": true,
		"ENV": true, "IFS": true, "SHELLOPTS": true, "CDPATH": true, "GH_CONFIG_DIR": true,
		"GIT_DIR": true, "GIT_WORK_TREE": true, "GIT_EXEC_PATH": true, "GIT_CONFIG": true,
	}
	return !reserved[key] && !strings.HasPrefix(key, "DYLD_") && !strings.HasPrefix(key, "GIT_CONFIG_")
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
	if json.NewDecoder(reader).Decode(&req) != nil {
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
	if !ok || server.authorize == nil {
		server.write(conn, cliProxyResponse{Kind: "deny", Data: "CLI command requires approval; ask the user"})
		return
	}
	allow, e := server.authorize(context.Background(), req.ID, req.Argv, cwd)
	if e != nil || !allow {
		server.write(conn, cliProxyResponse{Kind: "deny", Data: "CLI command requires approval; ask the user"})
		return
	}
	if len(req.Argv) == 0 {
		server.write(conn, cliProxyResponse{Kind: "exit", Code: 2})
		return
	}
	cmd := exec.Command(info.Path, req.Argv...)
	cmd.Dir = cwd
	cmd.Env = minimalCLIEnv(info.Env)
	stdout, _ := cmd.StdoutPipe()
	stderr, _ := cmd.StderrPipe()
	if err := cmd.Start(); err != nil {
		server.write(conn, cliProxyResponse{Kind: "exit", Code: 126})
		return
	}
	var wg sync.WaitGroup
	var writeMu sync.Mutex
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
				for _, secret := range secrets {
					limit := len(secret) - 1
					if limit > cut {
						limit = cut
					}
					for overlap := limit; overlap > 0; overlap-- {
						if bytes.Equal(pending[cut-overlap:cut], []byte(secret[:overlap])) {
							cut -= overlap
							break
						}
					}
				}
			}
			if cut > 0 {
				safe := redactSecretBytes(pending[:cut], secrets)
				write(cliProxyResponse{Kind: kind, Data: base64.StdEncoding.EncodeToString(safe)})
				pending = append(pending[:0], pending[cut:]...)
			}
			if e != nil {
				if len(pending) > 0 {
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
	write(cliProxyResponse{Kind: "exit", Code: code})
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
func minimalCLIEnv(secret map[string]string) []string {
	keys := []string{"PATH", "HOME", "LANG", "TERM", "TMPDIR"}
	result := []string{}
	for _, key := range keys {
		if value := os.Getenv(key); value != "" {
			result = append(result, key+"="+value)
		}
	}
	result = append(result, "GH_PAGER=cat", "PAGER=cat", "NO_COLOR=1", "GH_PROMPT_DISABLED=1", "GH_NO_UPDATE_NOTIFIER=1")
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
func (server *cliWrapperServer) close() {
	if server == nil {
		return
	}
	_ = server.listener.Close()
	if server.started {
		<-server.closed
	}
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
		return fmt.Errorf("CLI proxy unavailable")
	}
	defer conn.Close()
	if err = json.NewEncoder(conn).Encode(cliProxyRequest{ID: id, Argv: args, CWD: cwd}); err != nil {
		return err
	}
	reader := bufio.NewReader(conn)
	for {
		var response cliProxyResponse
		if err = json.NewDecoder(reader).Decode(&response); err != nil {
			return fmt.Errorf("CLI proxy unavailable")
		}
		switch response.Kind {
		case "deny":
			_, _ = fmt.Fprintln(os.Stderr, response.Data)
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
