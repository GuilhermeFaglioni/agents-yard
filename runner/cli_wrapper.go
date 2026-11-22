package main

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
)

type cliWrapperInfo struct {
	Path string            `json:"path"`
	Env  map[string]string `json:"env"`
}
type cliWrapperRequest struct {
	ID string `json:"id"`
}
type cliWrapperServer struct {
	listener net.Listener
	dir      string
	path     string
	mu       sync.Mutex
	info     map[string]cliWrapperInfo
	closed   chan struct{}
	started  bool
}

func setupCLIWrappers(turn brainTurnWire) (*cliWrapperServer, error) {
	return setupCLIWrappersWithCredentialProvider(turn, hostCLICredential)
}

type cliCredentialProvider func(command string) (string, error)

func hostCLICredential(command string) (string, error) {
	if command != "gh" {
		return "", fmt.Errorf("host credentials unsupported")
	}
	output, err := exec.Command("gh", "auth", "token").Output()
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
	if turn.Verify {
		return nil, nil
	}
	if turn.Env == nil {
		turn.Env = map[string]map[string]string{}
	}
	trusted := map[string]bool{}
	if turn.TrustedTools != nil {
		for _, command := range turn.TrustedTools.CliCommands {
			trusted[command] = true
		}
	}
	for _, tool := range turn.CliTools {
		if tool.PresetKey != "gh" || tool.Command != "gh" || !trusted[tool.Command] || len(turn.Env[tool.ID]) != 0 || provider == nil {
			continue
		}
		if token, err := provider("gh"); err == nil && token != "" {
			turn.Env[tool.ID] = map[string]string{"GH_TOKEN": token}
		}
	}
	if len(turn.Env) == 0 && len(turn.CliTools) == 0 {
		return nil, nil
	}
	values := map[string]string{}
	for _, env := range turn.Env {
		for key, value := range env {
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
		return nil, fmt.Errorf("could not prepare CLI wrappers")
	}
	_ = os.Chmod(dir, 0700)
	socket := filepath.Join(dir, "c.sock")
	listener, err := net.Listen("unix", socket)
	if err != nil {
		_ = os.RemoveAll(dir)
		return nil, fmt.Errorf("could not prepare CLI wrappers")
	}
	server := &cliWrapperServer{listener: listener, dir: dir, path: socket, info: map[string]cliWrapperInfo{}, closed: make(chan struct{})}
	seenNames := map[string]bool{}
	for _, tool := range turn.CliTools {
		secret := turn.Env[tool.ID]
		if len(secret) == 0 {
			continue
		}
		name := filepath.Base(tool.Command)
		if name == "." || name == string(filepath.Separator) || name == "" {
			server.close()
			return nil, fmt.Errorf("invalid CLI command")
		}
		if _, exists := server.info[tool.ID]; exists {
			server.close()
			return nil, fmt.Errorf("duplicate CLI id")
		}
		path, lookErr := exec.LookPath(tool.Command)
		if lookErr != nil {
			continue
		}
		if seenNames[name] {
			server.close()
			return nil, fmt.Errorf("duplicate CLI command")
		}
		seenNames[name] = true
		server.info[tool.ID] = cliWrapperInfo{Path: path, Env: secret}
		wrapper := "#!/bin/sh\nexec " + shellQuote(executablePath()) + " __cli-wrapper " + shellQuote(socket) + " " + shellQuote(tool.ID) + " -- \"$@\"\n"
		if err := os.WriteFile(filepath.Join(dir, name), []byte(wrapper), 0700); err != nil {
			server.close()
			return nil, fmt.Errorf("could not prepare CLI wrappers")
		}
	}
	server.started = true
	go server.serve()
	return server, nil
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
		go func() {
			defer conn.Close()
			var request cliWrapperRequest
			if json.NewDecoder(bufio.NewReader(conn)).Decode(&request) != nil {
				return
			}
			server.mu.Lock()
			info, ok := server.info[request.ID]
			server.mu.Unlock()
			if !ok {
				return
			}
			_ = json.NewEncoder(conn).Encode(info)
		}()
	}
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
	conn, err := net.Dial("unix", socket)
	if err != nil {
		return fmt.Errorf("CLI credentials unavailable")
	}
	defer conn.Close()
	if err := json.NewEncoder(conn).Encode(cliWrapperRequest{ID: id}); err != nil {
		return fmt.Errorf("CLI credentials unavailable")
	}
	var info cliWrapperInfo
	if err := json.NewDecoder(bufio.NewReader(conn)).Decode(&info); err != nil || info.Path == "" {
		return fmt.Errorf("CLI credentials unavailable")
	}
	cmd := exec.Command(info.Path, args...)
	cmd.Env = os.Environ()
	for key, value := range info.Env {
		filtered := cmd.Env[:0]
		for _, entry := range cmd.Env {
			if !strings.HasPrefix(entry, key+"=") {
				filtered = append(filtered, entry)
			}
		}
		cmd.Env = append(filtered, key+"="+value)
	}
	cmd.Stdin = os.Stdin
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	return cmd.Run()
}
func cliWrapperMain(args []string) {
	if len(args) < 3 || args[2] != "--" {
		os.Exit(126)
	}
	if err := runCLIWrapper(args[0], args[1], args[3:]); err != nil {
		var exitError *exec.ExitError
		if errors.As(err, &exitError) && exitError.ExitCode() >= 0 {
			os.Exit(exitError.ExitCode())
		}
		os.Exit(126)
	}
}

func collectTurnSecrets(turn brainTurnWire) []string {
	values := []string{}
	for _, env := range turn.Env {
		for _, value := range env {
			if value != "" {
				values = append(values, value)
			}
		}
	}
	for _, server := range turn.McpServers {
		for _, env := range []map[string]string{server.Env, server.Headers} {
			for _, value := range env {
				if value != "" {
					values = append(values, value)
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
		for index := range typed {
			typed[index] = redactSecretValue(typed[index], secrets)
		}
		return typed
	case map[string]any:
		for key, item := range typed {
			typed[key] = redactSecretValue(item, secrets)
		}
		return typed
	default:
		return value
	}
}
