package main

import (
	"context"
	"encoding/json"
	"fmt"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/agents-yard/runner/workspace"
)

type managedTurn struct {
	ctx     context.Context
	cancel  context.CancelFunc
	queued  bool
	replied bool
	id      string
}

type turnManager struct {
	ctx        context.Context
	cancelCtx  context.CancelFunc
	writer     *protocolWriter
	mu         sync.Mutex
	sessions   map[string]chan requestFrame
	turns      map[string]*managedTurn
	sessionWG  sync.WaitGroup
	closed     bool
	mcpPending map[string]chan mcpResultFrame
	mcpSeq     atomic.Uint64
	cliPending map[string]chan bool
	cliSeq     atomic.Uint64
	browser    *browserManager
	desktop    *desktopManager
}

func newTurnManager(ctx context.Context, writer *protocolWriter) *turnManager {
	connectionCtx, cancel := context.WithCancel(ctx)
	manager := &turnManager{ctx: connectionCtx, cancelCtx: cancel, writer: writer, sessions: make(map[string]chan requestFrame), turns: make(map[string]*managedTurn), mcpPending: make(map[string]chan mcpResultFrame), cliPending: make(map[string]chan bool)}
	manager.browser = newBrowserManager(browserManagerOptions{
		Driver:        newPlaywrightDriver(),
		Home:          runnerHome(),
		AllowLoopback: browserLoopbackFromEnv(),
		Emit: func(frame any) {
			if writer != nil {
				_ = writer.write(connectionCtx, frame)
			}
		},
	})
	manager.browser.Start(connectionCtx)
	manager.desktop = newDesktopManager(desktopManagerOptions{
		Driver: newDesktopDriver(),
		Home:   runnerHome(),
		Emit: func(frame any) {
			if writer != nil {
				_ = writer.write(connectionCtx, frame)
			}
		},
	})
	manager.desktop.Start(connectionCtx)
	return manager
}

func (manager *turnManager) dispatch(request requestFrame) {
	manager.mu.Lock()
	if manager.closed {
		manager.mu.Unlock()
		return
	}
	if _, exists := manager.turns[request.ID]; exists {
		manager.mu.Unlock()
		return
	}
	queue := manager.sessions[request.Turn.SessionKey]
	if queue == nil {
		queue = make(chan requestFrame, 256)
		manager.sessions[request.Turn.SessionKey] = queue
		manager.sessionWG.Add(1)
		go manager.runSession(queue)
	}
	turnCtx, cancel := context.WithCancel(manager.ctx)
	manager.turns[request.ID] = &managedTurn{ctx: turnCtx, cancel: cancel, queued: true, id: request.ID}
	manager.mu.Unlock()
	// Não bloquear o loop de leitura para sempre se a conexão já está fechando.
	select {
	case queue <- request:
	case <-manager.ctx.Done():
	}
}

func (manager *turnManager) runSession(queue <-chan requestFrame) {
	defer manager.sessionWG.Done()
	for {
		select {
		case <-manager.ctx.Done():
			return
		case request := <-queue:
			if manager.ctx.Err() != nil {
				return
			}
			manager.mu.Lock()
			turn := manager.turns[request.ID]
			if turn == nil || turn.replied {
				delete(manager.turns, request.ID)
				manager.mu.Unlock()
				continue
			}
			turn.queued = false
			if root := taskRootFromAddDirs(request.Turn.AddDirs); root != "" {
				manager.browser.SetTaskRoot(request.Turn.RunID, root)
				manager.desktop.SetTaskRoot(request.Turn.RunID, root)
			}
			turnCtx := turn.ctx
			manager.mu.Unlock()
			result := runTurnWithTimeoutAndMCPAndMigrationAndAuthorize(turnCtx, request.Turn, func(event brainEvent) error {
				return manager.writer.write(turnCtx, eventFrame{Type: "event", ID: request.ID, Event: event})
			}, turnIdleTimeout(), func(ctx context.Context, kind, name string, input any, workdir string) (json.RawMessage, error) {
				call := browserCall{OrgID: request.Turn.OrgID, AgentID: request.Turn.Agent.ID, RunID: request.Turn.RunID, Ctx: ctx}
				if request.Turn.Browser != nil {
					call.Cfg = *request.Turn.Browser
				}
				server := func(kind, name string, input any) (json.RawMessage, error) {
					return manager.callMCP(ctx, request.ID, request.Turn.ToolToken, kind, name, input, workdir)
				}
				dcall := desktopCall{OrgID: request.Turn.OrgID, AgentID: request.Turn.Agent.ID, RunID: request.Turn.RunID, Ctx: ctx}
				if request.Turn.Desktop != nil {
					dcall.Cfg = *request.Turn.Desktop
				}
				return newDesktopExchange(manager.desktop, dcall, newBrowserExchange(manager.browser, call, server))(kind, name, input)
			}, func(warning workspace.MigrationWarning) error {
				base, err := filepath.Abs(runnerHome())
				if err != nil {
					return err
				}
				legacyPath, err := filepath.Rel(base, warning.LegacyPath)
				if err != nil {
					return err
				}
				activePath, err := filepath.Rel(base, warning.ActivePath)
				if err != nil {
					return err
				}
				return manager.writer.write(manager.ctx, migrationConflictFrame{
					Type:       "agent.files_migration_conflict",
					AgentID:    request.Turn.Agent.ID,
					LegacyPath: filepath.ToSlash(legacyPath),
					ActivePath: filepath.ToSlash(activePath),
				})
			}, func(ctx context.Context, cliToolID string, argv []string, cwd string) (bool, error) {
				return manager.authorizeCLI(ctx, request.Turn.RunID, request.Turn.TurnSeq, cliToolID, argv, cwd)
			})
			if result.OK {
				_ = manager.writer.write(manager.ctx, resultSuccessFrame{Type: "result", ID: request.ID, Ok: true, Text: truncateResult(result.Text), SessionID: stringPtr(result.SessionID)})
			} else if result.Error != nil {
				_ = manager.writer.write(manager.ctx, resultFailureFrame{Type: "result", ID: request.ID, Ok: false, Error: *result.Error})
			}
			manager.mu.Lock()
			if current := manager.turns[request.ID]; current != nil {
				current.cancel()
				delete(manager.turns, request.ID)
			}
			manager.mu.Unlock()
		}
	}
}

func (manager *turnManager) callMCP(ctx context.Context, turnID, token, kind, name string, input any, workdir string) (json.RawMessage, error) {
	return manager.callMCPWithTimeout(ctx, turnID, token, kind, name, input, workdir, mcpRunnerCallTimeout)
}

func (manager *turnManager) authorizeCLI(ctx context.Context, runID string, turnSeq int, cliToolID string, argv []string, cwd string) (bool, error) {
	id := fmt.Sprintf("cli-%d", manager.cliSeq.Add(1))
	ch := make(chan bool, 1)
	manager.mu.Lock()
	if manager.closed {
		manager.mu.Unlock()
		return false, fmt.Errorf("runner socket closed")
	}
	manager.cliPending[id] = ch
	manager.mu.Unlock()
	defer func() { manager.mu.Lock(); delete(manager.cliPending, id); manager.mu.Unlock() }()
	if err := manager.writer.write(ctx, cliAuthorizeFrame{Type: "cli.authorize", ID: id, RunID: runID, TurnSeq: turnSeq, CLIToolID: cliToolID, Argv: argv, CWD: cwd, Home: userHome()}); err != nil {
		return false, err
	}
	timer := time.NewTimer(10 * time.Second)
	defer timer.Stop()
	select {
	case allow := <-ch:
		if ctx.Err() != nil {
			return false, ctx.Err()
		}
		manager.mu.Lock()
		closed := manager.closed
		manager.mu.Unlock()
		if closed {
			return false, fmt.Errorf("runner socket closed")
		}
		return allow, nil
	case <-ctx.Done():
		return false, ctx.Err()
	case <-timer.C:
		return false, fmt.Errorf("CLI authorization timed out")
	}
}

func (manager *turnManager) resolveCLIAuthorization(result cliAuthorizedFrame) {
	manager.mu.Lock()
	ch := manager.cliPending[result.ID]
	manager.mu.Unlock()
	if ch == nil {
		return
	}
	select {
	case ch <- result.Allow:
	default:
	}
}

// mcpCallID marca os hooks de confirmação. Eles só chegam aqui depois de authorizeMcpHookCall conferir o segredo, e o
// agente não controla o id: é por ele que o servidor sabe que o pedido é legítimo.
func mcpCallID(turnID, kind, name string, seq uint64) string {
	id := fmt.Sprintf("%s-%d", turnID, seq)
	if kind == "permission" && isReservedMcpHookName(name) {
		return "hook:" + id
	}
	return id
}

func (manager *turnManager) callMCPWithTimeout(ctx context.Context, turnID, token, kind, name string, input any, workdir string, timeout time.Duration) (json.RawMessage, error) {
	// Contador atômico: chamadas concorrentes no mesmo turno nunca colidem.
	id := mcpCallID(turnID, kind, name, manager.mcpSeq.Add(1))
	ch := make(chan mcpResultFrame, 1)
	manager.mu.Lock()
	if manager.closed {
		manager.mu.Unlock()
		return nil, fmt.Errorf("runner socket closed")
	}
	manager.mcpPending[id] = ch
	manager.mu.Unlock()
	defer func() { manager.mu.Lock(); delete(manager.mcpPending, id); manager.mu.Unlock() }()
	frame := mcpCallFrame{Type: "mcp.call", ID: id, TurnID: turnID, ToolToken: token, Kind: kind, Name: name, Input: input, Workdir: workdir, Home: userHome()}
	if err := manager.writer.write(ctx, frame); err != nil {
		return nil, err
	}
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	select {
	case result := <-ch:
		if !result.OK {
			if result.Error != nil {
				return nil, fmt.Errorf("%s: %s", result.Error.Code, result.Error.Message)
			}
			return nil, fmt.Errorf("MCP request failed")
		}
		return result.Result, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	case <-manager.ctx.Done():
		return nil, fmt.Errorf("runner socket closed")
	case <-timer.C:
		return nil, fmt.Errorf("MCP request timed out")
	}
}

func (manager *turnManager) resolveMCP(result mcpResultFrame) {
	manager.mu.Lock()
	ch := manager.mcpPending[result.ID]
	manager.mu.Unlock()
	if ch != nil {
		select {
		case ch <- result:
		default:
		}
	}
}

func (manager *turnManager) cancel(id string) {
	manager.mu.Lock()
	turn := manager.turns[id]
	if turn == nil || turn.replied {
		manager.mu.Unlock()
		return
	}
	turn.cancel()
	if turn.queued {
		turn.replied = true
		manager.mu.Unlock()
		_ = manager.writer.write(manager.ctx, resultFailureFrame{Type: "result", ID: id, Ok: false, Error: turnError{Code: "canceled", Message: "turn canceled", Retryable: false}})
		return
	}
	manager.mu.Unlock()
}

func (manager *turnManager) close() {
	manager.mu.Lock()
	if manager.closed {
		manager.mu.Unlock()
		return
	}
	manager.closed = true
	for _, turn := range manager.turns {
		turn.replied = true
		turn.cancel()
	}
	manager.cancelCtx()
	manager.mu.Unlock()
	manager.browser.Shutdown()
	manager.desktop.Shutdown()
	manager.sessionWG.Wait()
	manager.mu.Lock()
	manager.sessions = make(map[string]chan requestFrame)
	manager.turns = make(map[string]*managedTurn)
	manager.mu.Unlock()
}

func stringPtr(value string) *string { return &value }

var taskRootPattern = regexp.MustCompile(`^[A-Za-z0-9-]{12}$`)

func validTaskRoot(root string) bool { return taskRootPattern.MatchString(root) }

// taskRootFromAddDirs extrai a raiz da tarefa de `tasks/<id12>` em turn.addDirs.
func taskRootFromAddDirs(dirs []string) string {
	for _, dir := range dirs {
		if rest, ok := strings.CutPrefix(dir, "tasks/"); ok && validTaskRoot(rest) {
			return rest
		}
	}
	return ""
}
