package main

import (
	"bufio"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"golang.org/x/sys/unix"
)

type codexRPCError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

func (e *codexRPCError) Error() string { return e.Message }

type codexRPCMessage struct {
	ID     json.RawMessage `json:"id"`
	Method string          `json:"method"`
	Params json.RawMessage `json:"params"`
	Result json.RawMessage `json:"result"`
	Error  *codexRPCError  `json:"error"`
}

type codexRPCReply struct {
	result json.RawMessage
	err    error
}

type codexRPC struct {
	cmd           *exec.Cmd
	stdin         io.WriteCloser
	writeMu       sync.Mutex
	reader        io.ReadCloser
	pendingMu     sync.Mutex
	pending       map[string]chan codexRPCReply
	nextID        atomic.Uint64
	notifications chan codexRPCMessage
	closed        chan struct{}
	closeOnce     sync.Once
	waitOnce      sync.Once
	request       func(context.Context, string, json.RawMessage) (json.RawMessage, error)
	stderr        synchronizedBuffer
}

func startCodexRPC(ctx context.Context, binary, codexHome, profile, cwd, isolatedHome string, request func(context.Context, string, json.RawMessage) (json.RawMessage, error)) (*codexRPC, error) {
	if binary == "" {
		binary = "codex"
	}
	path, err := exec.LookPath(binary)
	if err != nil {
		return nil, exec.ErrNotFound
	}
	args := []string{}
	if profile != "" {
		args = append(args, "-p", profile)
	}
	args = append(args, "app-server", "--stdio")
	command := exec.Command(path, args...)
	command.Dir = cwd
	command.Env = cleanCodexEnvironment(path, codexHome, isolatedHome)
	command.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	rpc := &codexRPC{
		cmd: command, pending: make(map[string]chan codexRPCReply),
		notifications: make(chan codexRPCMessage, 128), closed: make(chan struct{}), request: request,
	}
	stdin, err := command.StdinPipe()
	if err != nil {
		return nil, err
	}
	stdout, err := command.StdoutPipe()
	if err != nil {
		_ = stdin.Close()
		return nil, err
	}
	rpc.stdin, rpc.reader, command.Stderr = stdin, stdout, &rpc.stderr
	if err := command.Start(); err != nil {
		_ = stdin.Close()
		return nil, err
	}
	go rpc.readLoop()
	if _, err := rpc.call(ctx, "initialize", map[string]any{
		"clientInfo": map[string]string{"name": "agents-yard", "title": "Agents Yard", "version": runnerVersion},
	}); err != nil {
		rpc.close()
		return nil, err
	}
	if err := rpc.notify("initialized", map[string]any{}); err != nil {
		rpc.close()
		return nil, err
	}
	return rpc, nil
}

func cleanCodexEnvironment(binary, codexHome, isolatedHome string) []string {
	pathEntries := []string{filepath.Dir(binary), "/usr/bin", "/bin", "/usr/sbin", "/sbin"}
	if runtime.GOOS == "darwin" {
		pathEntries = append(pathEntries, "/opt/homebrew/bin", "/usr/local/bin")
	}
	return []string{
		"PATH=" + strings.Join(pathEntries, string(os.PathListSeparator)),
		"HOME=" + isolatedHome,
		"TMPDIR=" + filepath.Join(isolatedHome, "tmp"),
		"CODEX_HOME=" + codexHome,
		"LANG=C.UTF-8",
	}
}

func (rpc *codexRPC) call(ctx context.Context, method string, params any) (json.RawMessage, error) {
	sequence := rpc.nextID.Add(1)
	id := fmt.Sprintf("yard-%d", sequence)
	result := make(chan codexRPCReply, 1)
	rpc.pendingMu.Lock()
	select {
	case <-rpc.closed:
		rpc.pendingMu.Unlock()
		return nil, io.EOF
	default:
	}
	rpc.pending[id] = result
	rpc.pendingMu.Unlock()
	if err := rpc.send(map[string]any{"id": id, "method": method, "params": params}); err != nil {
		rpc.pendingMu.Lock()
		delete(rpc.pending, id)
		rpc.pendingMu.Unlock()
		return nil, err
	}
	select {
	case reply := <-result:
		return reply.result, reply.err
	case <-ctx.Done():
		rpc.pendingMu.Lock()
		delete(rpc.pending, id)
		rpc.pendingMu.Unlock()
		return nil, ctx.Err()
	case <-rpc.closed:
		return nil, io.EOF
	}
}

func (rpc *codexRPC) notify(method string, params any) error {
	return rpc.send(map[string]any{"method": method, "params": params})
}

func (rpc *codexRPC) send(value any) error {
	data, err := json.Marshal(value)
	if err != nil {
		return err
	}
	if len(data) > maxFrameBytes {
		return fmt.Errorf("Codex app-server frame exceeds limit")
	}
	rpc.writeMu.Lock()
	defer rpc.writeMu.Unlock()
	select {
	case <-rpc.closed:
		return io.EOF
	default:
	}
	if _, err := rpc.stdin.Write(append(data, '\n')); err != nil {
		return err
	}
	return nil
}

func rpcIDKey(id json.RawMessage) string {
	var value string
	if json.Unmarshal(id, &value) == nil {
		return value
	}
	return string(id)
}

func (rpc *codexRPC) readLoop() {
	defer rpc.closeOnce.Do(func() { close(rpc.closed) })
	defer close(rpc.notifications)
	scanner := bufio.NewScanner(rpc.reader)
	scanner.Buffer(make([]byte, 4096), maxFrameBytes)
	for scanner.Scan() {
		var message codexRPCMessage
		if json.Unmarshal(scanner.Bytes(), &message) != nil {
			continue
		}
		if message.Method != "" {
			if len(message.ID) == 0 {
				select {
				case rpc.notifications <- message:
				case <-rpc.closed:
					return
				}
				continue
			}
			go rpc.handleServerRequest(message)
			continue
		}
		if len(message.ID) == 0 {
			continue
		}
		rpc.pendingMu.Lock()
		result := rpc.pending[rpcIDKey(message.ID)]
		delete(rpc.pending, rpcIDKey(message.ID))
		rpc.pendingMu.Unlock()
		if result != nil {
			if message.Error != nil {
				result <- codexRPCReply{err: message.Error}
			} else {
				result <- codexRPCReply{result: message.Result}
			}
		}
	}
	_ = rpc.reader.Close()
	rpc.pendingMu.Lock()
	for id, result := range rpc.pending {
		delete(rpc.pending, id)
		result <- codexRPCReply{err: io.EOF}
	}
	rpc.pendingMu.Unlock()
}

func (rpc *codexRPC) handleServerRequest(message codexRPCMessage) {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	result, err := answerCodexServerRequest(message.Method, message.Params)
	if rpc.request != nil {
		result, err = rpc.request(ctx, message.Method, message.Params)
	}
	if err != nil {
		_ = rpc.send(map[string]any{"id": json.RawMessage(message.ID), "error": map[string]any{"code": -32000, "message": "request denied"}})
		return
	}
	_ = rpc.send(map[string]any{"id": json.RawMessage(message.ID), "result": result})
}

func (rpc *codexRPC) close() {
	if rpc == nil {
		return
	}
	rpc.closeOnce.Do(func() { close(rpc.closed) })
	if rpc.stdin != nil {
		_ = rpc.stdin.Close()
	}
	if rpc.cmd != nil && rpc.cmd.Process != nil {
		rpc.waitOnce.Do(func() {
			killProcessGroup(rpc.cmd.Process.Pid)
			_ = rpc.cmd.Wait()
		})
	}
	if rpc.reader != nil {
		_ = rpc.reader.Close()
	}
}

func answerCodexServerRequest(method string, _ json.RawMessage) (json.RawMessage, error) {
	switch method {
	case "item/commandExecution/requestApproval", "execCommandApproval", "item/fileChange/requestApproval", "applyPatchApproval":
		return json.RawMessage(`{"decision":"decline"}`), nil
	case "mcpServer/elicitation/request":
		return json.RawMessage(`{"action":"decline"}`), nil
	default:
		return nil, fmt.Errorf("unknown or unsafe Codex server request")
	}
}

var codexPathComponent = safePrivateSkillsPathID

func codexCredentialHome(home, orgID, providerID string) (string, error) {
	if !codexPathComponent.MatchString(orgID) || !codexPathComponent.MatchString(providerID) {
		return "", fmt.Errorf("invalid organization or provider id")
	}
	root, err := filepath.Abs(home)
	if err != nil {
		return "", err
	}
	return filepath.Join(root, "codex", orgID, providerID), nil
}

func ensureCodexCredentialHome(home, orgID, providerID string) (string, error) {
	path, err := codexCredentialHome(home, orgID, providerID)
	if err != nil {
		return "", err
	}
	root := filepath.Dir(filepath.Dir(filepath.Dir(path)))
	resolved, err := filepath.EvalSymlinks(root)
	if err != nil {
		return "", err
	}
	fd, err := openOrCreateSafeDir(resolved, []string{"codex", orgID, providerID})
	if err != nil {
		return "", err
	}
	defer unix.Close(fd)
	if err := unix.Fchmod(fd, 0700); err != nil {
		return "", err
	}
	return filepath.Join(resolved, "codex", orgID, providerID), nil
}

func ensureCodexBaseConfig(home string) error {
	return replaceCodexHomeFile(home, "config.toml", []byte("cli_auth_credentials_store = \"file\"\n"))
}

func writeCodexHomeFile(home, name string, contents []byte) error {
	if name == "" || filepath.Base(name) != name || strings.ContainsAny(name, "/\\\x00") {
		return fmt.Errorf("invalid Codex config file name")
	}
	return replaceCodexHomeFile(home, name, contents)
}

func replaceCodexHomeFile(home, name string, contents []byte) error {
	fd, err := unix.Open(home, unix.O_RDONLY|unix.O_DIRECTORY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
	if err != nil {
		return err
	}
	defer unix.Close(fd)
	var random [8]byte
	if _, err := rand.Read(random[:]); err != nil {
		return err
	}
	temporary := fmt.Sprintf(".codex-%x.tmp", random[:])
	fileFD, err := unix.Openat(fd, temporary, unix.O_CREAT|unix.O_EXCL|unix.O_WRONLY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0600)
	if err != nil {
		return err
	}
	file := os.NewFile(uintptr(fileFD), temporary)
	_, writeErr := file.Write(contents)
	if writeErr == nil {
		writeErr = file.Sync()
	}
	closeErr := file.Close()
	if err := errors.Join(writeErr, closeErr); err != nil {
		_ = unix.Unlinkat(fd, temporary, 0)
		return err
	}
	if err := unix.Renameat(fd, temporary, fd, name); err != nil {
		_ = unix.Unlinkat(fd, temporary, 0)
		return err
	}
	return nil
}

type providerLoginUpdateFrame struct {
	Type            string `json:"type"`
	ID              string `json:"id"`
	OrgID           string `json:"orgId"`
	ProviderID      string `json:"providerId"`
	Status          string `json:"status"`
	VerificationURL string `json:"verificationUrl,omitempty"`
	UserCode        string `json:"userCode,omitempty"`
	Email           string `json:"email,omitempty"`
	Plan            string `json:"plan,omitempty"`
	Message         string `json:"message,omitempty"`
}

type providerLoginSession struct {
	id         string
	orgID      string
	providerID string
	loginID    string
	home       string
	rpc        *codexRPC
	done       chan struct{}
	once       sync.Once
	mu         sync.Mutex
	canceled   bool
}

type codexProviderLoginManager struct {
	bin      string
	mu       sync.Mutex
	sessions map[string]*providerLoginSession
	canceled map[string]time.Time
}

func newCodexProviderLoginManager(binary string) *codexProviderLoginManager {
	return &codexProviderLoginManager{bin: binary, sessions: make(map[string]*providerLoginSession), canceled: make(map[string]time.Time)}
}

func (manager *codexProviderLoginManager) start(ctx context.Context, id, orgID, providerID string, emit func(providerLoginUpdateFrame) error) error {
	base := providerLoginUpdateFrame{Type: "provider.login.update", ID: id, OrgID: orgID, ProviderID: providerID}
	if id == "" {
		return fmt.Errorf("provider login id is required")
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	session := &providerLoginSession{id: id, orgID: orgID, providerID: providerID, done: make(chan struct{})}
	manager.mu.Lock()
	manager.pruneCanceledLocked()
	if _, wasCanceled := manager.canceled[id]; wasCanceled {
		delete(manager.canceled, id)
		manager.mu.Unlock()
		return nil
	}
	if existing := manager.sessions[id]; existing != nil {
		manager.mu.Unlock()
		return fmt.Errorf("provider login already pending")
	}
	manager.sessions[id] = session
	manager.mu.Unlock()
	defer func() {
		manager.mu.Lock()
		if manager.sessions[id] == session {
			delete(manager.sessions, id)
		}
		manager.mu.Unlock()
	}()
	home, err := ensureCodexCredentialHome(runnerHome(), orgID, providerID)
	if err != nil {
		_ = emit(failedProviderUpdate(base, "Não foi possível preparar o login do Codex."))
		return err
	}
	unlock, err := lockCodexHome(ctx, home)
	if err != nil {
		return err
	}
	defer unlock()
	if err := ensureCodexBaseConfig(home); err != nil {
		_ = emit(failedProviderUpdate(base, "Não foi possível proteger a configuração do Codex."))
		return err
	}
	isolation, err := newCodexIsolatedHome()
	if err != nil {
		_ = emit(failedProviderUpdate(base, "Não foi possível preparar o processo do Codex."))
		return err
	}
	defer os.RemoveAll(isolation)
	select {
	case <-session.done:
		return nil
	default:
	}
	rpc, err := startCodexRPC(ctx, manager.bin, home, "", isolation, isolation, nil)
	if err != nil {
		message := "Não foi possível iniciar o Codex."
		if errors.Is(err, exec.ErrNotFound) {
			message = "Codex não está instalado neste runner."
		}
		_ = emit(failedProviderUpdate(base, message))
		return err
	}
	session.mu.Lock()
	session.home, session.rpc = home, rpc
	canceled := session.canceled
	session.mu.Unlock()
	if canceled {
		rpc.close()
		return nil
	}
	defer func() {
		rpc.close()
	}()

	result, err := rpc.call(ctx, "account/login/start", map[string]any{"type": "chatgptDeviceCode"})
	if err != nil {
		session.mu.Lock()
		canceled := session.canceled
		session.mu.Unlock()
		if canceled {
			return nil
		}
		_ = emit(failedProviderUpdate(base, "Não foi possível solicitar o código de login."))
		return err
	}
	var login struct {
		Type            string `json:"type"`
		LoginID         string `json:"loginId"`
		VerificationURL string `json:"verificationUrl"`
		UserCode        string `json:"userCode"`
	}
	if json.Unmarshal(result, &login) != nil || login.Type != "chatgptDeviceCode" || login.LoginID == "" || login.VerificationURL == "" || login.UserCode == "" {
		_ = emit(failedProviderUpdate(base, "Codex devolveu uma resposta de login inválida."))
		return fmt.Errorf("invalid Codex login response")
	}
	session.mu.Lock()
	session.loginID = login.LoginID
	canceled = session.canceled
	session.mu.Unlock()
	if canceled {
		return nil
	}
	pending := base
	pending.Status, pending.VerificationURL, pending.UserCode = "pending", login.VerificationURL, login.UserCode
	if err := emit(pending); err != nil {
		return err
	}

	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-session.done:
			session.mu.Lock()
			canceled := session.canceled
			session.mu.Unlock()
			if canceled {
				return nil
			}
			return fmt.Errorf("Codex login closed")
		case notification, ok := <-rpc.notifications:
			if !ok {
				return fmt.Errorf("Codex login process stopped")
			}
			if notification.Method != "account/login/completed" {
				continue
			}
			var completed struct {
				LoginID string `json:"loginId"`
				Success bool   `json:"success"`
			}
			if json.Unmarshal(notification.Params, &completed) != nil || completed.LoginID != session.loginID {
				continue
			}
			if !completed.Success {
				_ = emit(failedProviderUpdate(base, "O código de login expirou ou foi recusado."))
				return nil
			}
			if err := secureCodexAuthFile(home); err != nil {
				_ = emit(failedProviderUpdate(base, "Codex não conseguiu guardar a credencial com segurança."))
				return err
			}
			update := connectedProviderUpdate(ctx, rpc, base)
			if err := emit(update); err != nil {
				return err
			}
			return nil
		}
	}
}

func failedProviderUpdate(update providerLoginUpdateFrame, message string) providerLoginUpdateFrame {
	update.Status, update.Message = "failed", message
	return update
}

func connectedProviderUpdate(ctx context.Context, rpc *codexRPC, update providerLoginUpdateFrame) providerLoginUpdateFrame {
	result, err := rpc.call(ctx, "account/read", map[string]any{})
	if err != nil {
		return failedProviderUpdate(update, "Login concluído, mas não foi possível ler o estado da conta.")
	}
	var account struct {
		Account *struct {
			Type     string `json:"type"`
			Email    string `json:"email"`
			PlanType string `json:"planType"`
		} `json:"account"`
	}
	if json.Unmarshal(result, &account) != nil || account.Account == nil || account.Account.Type != "chatgpt" {
		return failedProviderUpdate(update, "Login concluído sem uma conta ChatGPT disponível.")
	}
	update.Status, update.Email, update.Plan = "connected", maskCodexEmail(account.Account.Email), account.Account.PlanType
	return update
}

func (manager *codexProviderLoginManager) cancel(ctx context.Context, id string, emit func(providerLoginUpdateFrame) error) error {
	manager.mu.Lock()
	session := manager.sessions[id]
	if session == nil {
		manager.pruneCanceledLocked()
		manager.canceled[id] = time.Now()
		if len(manager.canceled) > 4096 {
			var oldestID string
			var oldest time.Time
			for candidate, at := range manager.canceled {
				if oldestID == "" || at.Before(oldest) {
					oldestID, oldest = candidate, at
				}
			}
			delete(manager.canceled, oldestID)
		}
		manager.mu.Unlock()
		return nil
	}
	manager.mu.Unlock()
	session.mu.Lock()
	session.canceled = true
	loginID := session.loginID
	rpc := session.rpc
	session.mu.Unlock()
	if rpc != nil && loginID != "" {
		callCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
		_, _ = rpc.call(callCtx, "account/login/cancel", map[string]any{"loginId": loginID})
		cancel()
	}
	session.once.Do(func() { close(session.done) })
	if rpc != nil {
		rpc.close()
	}
	_ = emit(providerLoginUpdateFrame{Type: "provider.login.update", ID: id, OrgID: session.orgID, ProviderID: session.providerID, Status: "disconnected"})
	return nil
}

func (manager *codexProviderLoginManager) status(ctx context.Context, id, orgID, providerID string, emit func(providerLoginUpdateFrame) error) error {
	base := providerLoginUpdateFrame{Type: "provider.login.update", ID: id, OrgID: orgID, ProviderID: providerID}
	home, err := ensureCodexCredentialHome(runnerHome(), orgID, providerID)
	if err != nil {
		return emit(failedProviderUpdate(base, "Não foi possível acessar a conta do Codex."))
	}
	unlock, err := lockCodexHome(ctx, home)
	if err != nil {
		return err
	}
	defer unlock()
	if err := ensureCodexBaseConfig(home); err != nil {
		return emit(failedProviderUpdate(base, "Não foi possível proteger a configuração do Codex."))
	}
	isolation, err := newCodexIsolatedHome()
	if err != nil {
		return emit(failedProviderUpdate(base, "Não foi possível preparar o processo do Codex."))
	}
	defer os.RemoveAll(isolation)
	rpc, err := startCodexRPC(ctx, manager.bin, home, "", isolation, isolation, nil)
	if err != nil {
		message := "Não foi possível consultar a conta do Codex."
		if errors.Is(err, exec.ErrNotFound) {
			message = "Codex não está instalado neste runner."
		}
		return emit(failedProviderUpdate(base, message))
	}
	defer rpc.close()
	result, err := rpc.call(ctx, "account/read", map[string]any{})
	if err != nil {
		return emit(failedProviderUpdate(base, "Não foi possível consultar a conta do Codex."))
	}
	var account struct {
		Account *struct {
			Type     string `json:"type"`
			Email    string `json:"email"`
			PlanType string `json:"planType"`
		} `json:"account"`
	}
	if json.Unmarshal(result, &account) != nil {
		return emit(failedProviderUpdate(base, "Codex devolveu um estado de conta inválido."))
	}
	if account.Account == nil || account.Account.Type != "chatgpt" {
		base.Status = "disconnected"
		return emit(base)
	}
	base.Status, base.Email, base.Plan = "connected", maskCodexEmail(account.Account.Email), account.Account.PlanType
	return emit(base)
}

func (manager *codexProviderLoginManager) logout(ctx context.Context, id, orgID, providerID string, emit func(providerLoginUpdateFrame) error) error {
	base := providerLoginUpdateFrame{Type: "provider.login.update", ID: id, OrgID: orgID, ProviderID: providerID}
	home, err := ensureCodexCredentialHome(runnerHome(), orgID, providerID)
	if err != nil {
		return emit(failedProviderUpdate(base, "Não foi possível acessar a conta do Codex."))
	}
	unlock, err := lockCodexHome(ctx, home)
	if err != nil {
		return err
	}
	defer unlock()
	if err := ensureCodexBaseConfig(home); err != nil {
		return emit(failedProviderUpdate(base, "Não foi possível proteger a configuração do Codex."))
	}
	isolation, err := newCodexIsolatedHome()
	if err != nil {
		return emit(failedProviderUpdate(base, "Não foi possível preparar o processo do Codex."))
	}
	defer os.RemoveAll(isolation)
	rpc, err := startCodexRPC(ctx, manager.bin, home, "", isolation, isolation, nil)
	if err != nil {
		return emit(failedProviderUpdate(base, "Não foi possível encerrar a sessão do Codex."))
	}
	defer rpc.close()
	if _, err := rpc.call(ctx, "account/logout", map[string]any{}); err != nil {
		return emit(failedProviderUpdate(base, "Não foi possível encerrar a sessão do Codex."))
	}
	if err := removeCodexAuthFile(home); err != nil {
		return emit(failedProviderUpdate(base, "Não foi possível remover a credencial do Codex."))
	}
	base.Status = "disconnected"
	return emit(base)
}

func (manager *codexProviderLoginManager) close() {
	manager.mu.Lock()
	sessions := make([]*providerLoginSession, 0, len(manager.sessions))
	for _, session := range manager.sessions {
		sessions = append(sessions, session)
	}
	clear(manager.canceled)
	manager.mu.Unlock()
	for _, session := range sessions {
		session.mu.Lock()
		session.canceled = true
		rpc := session.rpc
		session.mu.Unlock()
		session.once.Do(func() { close(session.done) })
		if rpc != nil {
			rpc.close()
		}
	}
}

func (manager *codexProviderLoginManager) pruneCanceledLocked() {
	cutoff := time.Now().Add(-15 * time.Minute)
	for id, canceledAt := range manager.canceled {
		if canceledAt.Before(cutoff) {
			delete(manager.canceled, id)
		}
	}
}

func newCodexIsolatedHome() (string, error) {
	path, err := os.MkdirTemp("", "agents-yard-codex-")
	if err != nil {
		return "", err
	}
	if err := os.Chmod(path, 0700); err != nil {
		_ = os.RemoveAll(path)
		return "", err
	}
	if err := os.Mkdir(filepath.Join(path, "tmp"), 0700); err != nil {
		_ = os.RemoveAll(path)
		return "", err
	}
	return path, nil
}

func secureCodexAuthFile(home string) error {
	dir, err := unix.Open(home, unix.O_RDONLY|unix.O_DIRECTORY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
	if err != nil {
		return err
	}
	defer unix.Close(dir)
	fd, err := unix.Openat(dir, "auth.json", unix.O_RDONLY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
	if err != nil {
		return err
	}
	defer unix.Close(fd)
	var info unix.Stat_t
	if err := unix.Fstat(fd, &info); err != nil {
		return err
	}
	if info.Mode&unix.S_IFMT != unix.S_IFREG || info.Nlink != 1 {
		return fmt.Errorf("unsafe Codex credential file")
	}
	return unix.Fchmod(fd, 0600)
}

func removeCodexAuthFile(home string) error {
	dir, err := unix.Open(home, unix.O_RDONLY|unix.O_DIRECTORY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
	if err != nil {
		return err
	}
	defer unix.Close(dir)
	var info unix.Stat_t
	if err := unix.Fstatat(dir, "auth.json", &info, unix.AT_SYMLINK_NOFOLLOW); err != nil {
		if errors.Is(err, syscall.ENOENT) {
			return nil
		}
		return err
	}
	if info.Mode&unix.S_IFMT != unix.S_IFREG || info.Nlink != 1 {
		return fmt.Errorf("unsafe Codex credential file")
	}
	return unix.Unlinkat(dir, "auth.json", 0)
}

func maskCodexEmail(email string) string {
	local, domain, ok := strings.Cut(strings.TrimSpace(email), "@")
	if !ok || local == "" || domain == "" {
		return ""
	}
	return local[:1] + "***@" + domain
}
