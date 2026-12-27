package main

import (
	"context"
	"encoding/json"
	"fmt"
	"math/rand"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
)

const protocolVersion = 14

// maxFrameBytes cobre 15 MB de anexos em base64 mais o resto do turno (passo 15 · 03).
const maxFrameBytes = 32 << 20
const runnerVersion = "dev"

func mustJSON(value any) []byte {
	result, err := json.Marshal(value)
	if err != nil {
		panic(err)
	}
	return result
}

type executorInfo struct {
	Available bool    `json:"available"`
	Version   *string `json:"version"`
}

type helloFrame struct {
	Type            string                `json:"type"`
	Token           string                `json:"token"`
	ProtocolVersion int                   `json:"protocolVersion"`
	OS              string                `json:"os"`
	Arch            string                `json:"arch"`
	RunnerVersion   string                `json:"runnerVersion"`
	Executors       helloExecutorsWire    `json:"executors"`
	Capabilities    helloCapabilitiesWire `json:"capabilities"`
}

// helloCapabilitiesWire é o `hello.capabilities` do protocolo v11 (obrigatório).
type helloCapabilitiesWire struct {
	Browser browserCapabilities `json:"browser"`
	Desktop desktopCapabilities `json:"desktop"`
}

type capabilitiesUpdatedOut struct {
	Type         string                `json:"type"`
	Capabilities helloCapabilitiesWire `json:"capabilities"`
}

// capabilitiesProvider lê o estado atual do navegador e do desktop; os testes o substituem.
var capabilitiesProvider = defaultCapabilities

func defaultCapabilities() helloCapabilitiesWire {
	browser := newBrowserManager(browserManagerOptions{Driver: newPlaywrightDriver(), Home: runnerHome()}).Capabilities()
	desktop := newDesktopManager(desktopManagerOptions{Driver: newDesktopDriver(), Home: runnerHome()}).Capabilities()
	return helloCapabilitiesWire{Browser: browser, Desktop: desktop}
}

type helloExecutorsWire struct {
	Claude executorInfo `json:"claude"`
	Codex  executorInfo `json:"codex"`
}

type welcomeFrame struct {
	Type            string `json:"type"`
	ProtocolVersion int    `json:"protocolVersion"`
	MachineID       string `json:"machineId"`
}

type pingFrame struct {
	Type string  `json:"type"`
	Ts   float64 `json:"ts"`
}
type pongFrame struct {
	Type string  `json:"type"`
	Ts   float64 `json:"ts"`
}
type requestFrame struct {
	Type string        `json:"type"`
	ID   string        `json:"id"`
	Op   string        `json:"op"`
	Turn brainTurnWire `json:"turn"`
}
type mcpCallFrame struct {
	Type      string `json:"type"`
	ID        string `json:"id"`
	TurnID    string `json:"turnId"`
	ToolToken string `json:"toolToken"`
	Kind      string `json:"kind"`
	Name      string `json:"name,omitempty"`
	Input     any    `json:"input,omitempty"`
	Workdir   string `json:"workdir"`
	Home      string `json:"home"`
}
type mcpResultFrame struct {
	Type   string          `json:"type"`
	ID     string          `json:"id"`
	OK     bool            `json:"ok"`
	Result json.RawMessage `json:"result,omitempty"`
	Error  *struct {
		Code    string `json:"code"`
		Message string `json:"message"`
	} `json:"error,omitempty"`
}
type eventFrame struct {
	Type  string     `json:"type"`
	ID    string     `json:"id"`
	Event brainEvent `json:"event"`
}
type resultSuccessFrame struct {
	Type      string  `json:"type"`
	ID        string  `json:"id"`
	Ok        bool    `json:"ok"`
	Text      string  `json:"text"`
	SessionID *string `json:"sessionId"`
}
type resultFailureFrame struct {
	Type  string    `json:"type"`
	ID    string    `json:"id"`
	Ok    bool      `json:"ok"`
	Error turnError `json:"error"`
}
type cancelFrame struct {
	Type string `json:"type"`
	ID   string `json:"id"`
}
type cliCheckFrame struct {
	Type    string `json:"type"`
	ID      string `json:"id"`
	Command string `json:"command"`
}
type gitWorktreeErrorFrame struct {
	Code      string `json:"code"`
	Message   string `json:"message"`
	Retryable bool   `json:"retryable"`
}
type gitWorktreeResultFrame struct {
	Type  string                 `json:"type"`
	ID    string                 `json:"id"`
	OK    bool                   `json:"ok"`
	Path  string                 `json:"path,omitempty"`
	Error *gitWorktreeErrorFrame `json:"error,omitempty"`
}
type cliResultFrame struct {
	Type         string `json:"type"`
	ID           string `json:"id"`
	Availability string `json:"availability"`
}
type cliAuthorizeFrame struct {
	Type      string   `json:"type"`
	ID        string   `json:"id"`
	RunID     string   `json:"runId"`
	TurnSeq   int      `json:"turnSeq"`
	CLIToolID string   `json:"cliToolId"`
	Argv      []string `json:"argv"`
	CWD       string   `json:"cwd"`
	Home      string   `json:"home"`
}
type cliAuthorizedFrame struct {
	Type  string `json:"type"`
	ID    string `json:"id"`
	Allow bool   `json:"allow"`
}

type migrationConflictFrame struct {
	Type       string `json:"type"`
	AgentID    string `json:"agentId"`
	LegacyPath string `json:"legacyPath"`
	ActivePath string `json:"activePath"`
}

type providerLoginRequestFrame struct {
	Type       string `json:"type"`
	ID         string `json:"id"`
	OrgID      string `json:"orgId"`
	ProviderID string `json:"providerId"`
}

type providerLoginCancelFrame struct {
	Type string `json:"type"`
	ID   string `json:"id"`
}

func dialAndHandshake(ctx context.Context, address, token string, claude executorInfo) (*websocket.Conn, error) {
	return dialAndHandshakeWithCodex(ctx, address, token, claude, executorInfo{})
}

func dialAndHandshakeWithCodex(ctx context.Context, address, token string, claude, codex executorInfo) (*websocket.Conn, error) {
	u, err := url.Parse(address)
	if err != nil {
		return nil, fmt.Errorf("parse runner URL: %w", err)
	}
	if u.Scheme == "http" {
		u.Scheme = "ws"
	} else if u.Scheme == "https" {
		u.Scheme = "wss"
	}
	conn, _, err := websocket.Dial(ctx, u.String(), nil)
	if err != nil {
		return nil, fmt.Errorf("dial runner server: %w", err)
	}
	conn.SetReadLimit(maxFrameBytes)
	hello := helloFrame{
		Type: "hello", Token: token, ProtocolVersion: protocolVersion,
		OS: runtime.GOOS, Arch: runtime.GOARCH, RunnerVersion: runnerVersion,
	}
	hello.Executors.Claude = claude
	hello.Executors.Codex = codex
	hello.Capabilities = capabilitiesProvider()
	if err := conn.Write(ctx, websocket.MessageText, mustJSON(hello)); err != nil {
		conn.Close(websocket.StatusInternalError, "hello failed")
		return nil, fmt.Errorf("send hello: %w", err)
	}
	_, data, err := conn.Read(ctx)
	if err != nil {
		conn.Close(websocket.StatusInternalError, "welcome failed")
		return nil, fmt.Errorf("read welcome: %w", err)
	}
	var welcome welcomeFrame
	if err := json.Unmarshal(data, &welcome); err != nil || welcome.Type != "welcome" || welcome.ProtocolVersion != protocolVersion || welcome.MachineID == "" {
		conn.Close(websocket.StatusPolicyViolation, "invalid welcome")
		return nil, fmt.Errorf("invalid v14 welcome")
	}
	return conn, nil
}

type dialRunner func(context.Context, string, string, executorInfo) (*websocket.Conn, error)
type sleepRunner func(context.Context, time.Duration) error
type jitterRunner func(time.Duration) time.Duration

func runSupervisor(ctx context.Context, address, token string, claude executorInfo, dial dialRunner, sleep sleepRunner, jitter jitterRunner) error {
	return runSupervisorWithTiming(ctx, address, token, claude, dial, sleep, jitter, time.Now, 30*time.Second, runConnectionWithPingInterval)
}

type connectionRunner func(context.Context, *websocket.Conn, time.Duration) error

func runSupervisorWithTiming(ctx context.Context, address, token string, claude executorInfo, dial dialRunner, sleep sleepRunner, jitter jitterRunner, now func() time.Time, healthyFor time.Duration, run connectionRunner) error {
	backoff := time.Second
	for {
		if ctx.Err() != nil {
			return nil
		}
		conn, err := dial(ctx, address, token, claude)
		healthy := false
		if err == nil {
			started := now()
			_ = run(ctx, conn, 20*time.Second)
			healthy = now().Sub(started) >= healthyFor
			if conn != nil {
				_ = conn.Close(websocket.StatusNormalClosure, "connection ended")
			}
		}
		if ctx.Err() != nil {
			return nil
		}
		if healthy {
			backoff = time.Second
		}
		delay := jitter(backoff)
		if err := sleep(ctx, delay); err != nil {
			if ctx.Err() != nil {
				return nil
			}
			return err
		}
		backoff *= 2
		if backoff > 60*time.Second {
			backoff = 60 * time.Second
		}
	}
}

func sleepContext(ctx context.Context, duration time.Duration) error {
	timer := time.NewTimer(duration)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}

func jitterBackoff(base time.Duration) time.Duration {
	factor := 0.8 + rand.Float64()*0.4
	return time.Duration(float64(base) * factor)
}

func detectClaude(binary string) executorInfo {
	if binary == "" {
		binary = "claude"
	}
	output, err := exec.Command(binary, "--version").Output()
	if err != nil {
		return executorInfo{Available: false, Version: nil}
	}
	version := strings.TrimSpace(string(output))
	if version == "" {
		return executorInfo{Available: false, Version: nil}
	}
	return executorInfo{Available: true, Version: &version}
}

type protocolWriter struct {
	conn *websocket.Conn
	mu   sync.Mutex
}

func (writer *protocolWriter) write(ctx context.Context, frame any) error {
	data, err := json.Marshal(frame)
	if err != nil {
		return err
	}
	if len(data) > 16<<20 {
		return fmt.Errorf("runner frame exceeds 16 MiB")
	}
	writer.mu.Lock()
	defer writer.mu.Unlock()
	return writer.conn.Write(ctx, websocket.MessageText, data)
}

type incomingMessage struct {
	data []byte
	err  error
}

func runConnection(ctx context.Context, conn *websocket.Conn) error {
	return runConnectionWithPingInterval(ctx, conn, 20*time.Second)
}

func runConnectionWithPingInterval(ctx context.Context, conn *websocket.Conn, pingInterval time.Duration) error {
	conn.SetReadLimit(maxFrameBytes)
	writer := &protocolWriter{conn: conn}
	connectionCtx, cancelConnection := context.WithCancel(ctx)
	defer cancelConnection()
	manager := newTurnManager(connectionCtx, writer)
	defer manager.close()
	providerLogins := newCodexProviderLoginManager(os.Getenv("CODEX_BIN"))
	defer providerLogins.close()
	reads := make(chan incomingMessage, 1)
	go func() {
		for {
			_, data, err := conn.Read(connectionCtx)
			select {
			case reads <- incomingMessage{data: data, err: err}:
			case <-connectionCtx.Done():
				return
			}
			if err != nil {
				return
			}
		}
	}()
	ticker := time.NewTicker(pingInterval)
	defer ticker.Stop()
	for {
		select {
		case <-connectionCtx.Done():
			return connectionCtx.Err()
		case <-ticker.C:
			if err := writer.write(connectionCtx, pingFrame{Type: "ping", Ts: float64(time.Now().UnixMilli())}); err != nil {
				return err
			}
		case message := <-reads:
			if message.err != nil {
				return message.err
			}
			var envelope struct {
				Type string  `json:"type"`
				ID   string  `json:"id"`
				Op   string  `json:"op"`
				Ts   float64 `json:"ts"`
			}
			if err := json.Unmarshal(message.data, &envelope); err != nil {
				continue
			}
			switch envelope.Type {
			case "ping":
				if err := writer.write(connectionCtx, pongFrame{Type: "pong", Ts: envelope.Ts}); err != nil {
					return err
				}
			case "pong":
				continue
			case "cancel":
				manager.cancel(envelope.ID)
			case "cli.check":
				var request cliCheckFrame
				if json.Unmarshal(message.data, &request) != nil || request.ID == "" || request.Command == "" {
					continue
				}
				availability := "installed"
				if _, err := exec.LookPath(request.Command); err != nil {
					availability = "missing"
				}
				if err := writer.write(connectionCtx, cliResultFrame{Type: "cli.result", ID: request.ID, Availability: availability}); err != nil {
					return err
				}
			case "cli.authorized":
				var result cliAuthorizedFrame
				if json.Unmarshal(message.data, &result) == nil {
					manager.resolveCLIAuthorization(result)
				}
			case "git.worktree.create":
				var request gitWorktreeCreateFrame
				if json.Unmarshal(message.data, &request) != nil || request.ID == "" {
					continue
				}
				go func() {
					home := runnerHome()
					path, err := createGitWorktreeContext(connectionCtx, home, request.OrgID, request)
					result := gitWorktreeResultFrame{Type: "git.worktree.result", ID: request.ID, OK: err == nil}
					if err == nil {
						result.Path, err = filepath.Rel(home, path)
						result.Path = filepath.ToSlash(result.Path)
						if err != nil {
							result.OK = false
							result.Path = ""
						}
					}
					if err != nil {
						result.Error = gitWorktreeErrorResponse(err)
					}
					_ = writer.write(connectionCtx, result)
				}()
			case "git.worktree.remove":
				var request gitWorktreeRemoveFrame
				if json.Unmarshal(message.data, &request) != nil || request.ID == "" {
					continue
				}
				go func() {
					err := removeGitWorktreeContext(connectionCtx, runnerHome(), request.OrgID, request)
					result := gitWorktreeResultFrame{Type: "git.worktree.result", ID: request.ID, OK: err == nil}
					if err != nil {
						result.Error = gitWorktreeErrorResponse(err)
					}
					_ = writer.write(connectionCtx, result)
				}()
			case "request":
				if envelope.Op != "brain.turn" {
					continue
				}
				var request requestFrame
				if err := json.Unmarshal(message.data, &request); err != nil || request.ID == "" {
					continue
				}
				manager.dispatch(request)
			case "mcp.result":
				var result mcpResultFrame
				if json.Unmarshal(message.data, &result) == nil {
					manager.resolveMCP(result)
				}
			case "provider.login.start", "provider.logout", "provider.status":
				var request providerLoginRequestFrame
				if json.Unmarshal(message.data, &request) != nil || request.ID == "" || request.OrgID == "" || request.ProviderID == "" {
					continue
				}
				go func(request providerLoginRequestFrame) {
					writerEmit := func(update providerLoginUpdateFrame) error { return writer.write(connectionCtx, update) }
					switch request.Type {
					case "provider.login.start":
						_ = providerLogins.start(connectionCtx, request.ID, request.OrgID, request.ProviderID, writerEmit)
					case "provider.logout":
						_ = providerLogins.logout(connectionCtx, request.ID, request.OrgID, request.ProviderID, writerEmit)
					case "provider.status":
						_ = providerLogins.status(connectionCtx, request.ID, request.OrgID, request.ProviderID, writerEmit)
					}
				}(request)
			case "provider.login.cancel":
				var request providerLoginCancelFrame
				if json.Unmarshal(message.data, &request) == nil && request.ID != "" {
					go func(id string) {
						_ = providerLogins.cancel(connectionCtx, id, func(update providerLoginUpdateFrame) error {
							return writer.write(connectionCtx, update)
						})
					}(request.ID)
				}
			case "screen.watch", "screen.control", "screen.input", "screen.stop", "browser.help.resolved", "browser.profile.delete", "evidence.stored", "capabilities.refresh":
				routeScreenFrame(manager.browser, manager.desktop, envelope.Type, message.data)
			case "fs.list", "fs.read", "fs.write", "fs.delete", "fs.mkdir", "fs.move":
				var request fsOperationFrame
				if json.Unmarshal(message.data, &request) != nil || request.ID == "" {
					continue
				}
				if err := writer.write(connectionCtx, handleFSOperation(request)); err != nil {
					return err
				}
			default:
				continue
			}
		}
	}
}
