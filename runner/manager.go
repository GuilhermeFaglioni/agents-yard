package main

import (
	"context"
	"encoding/json"
	"fmt"
	"path/filepath"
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
}

func newTurnManager(ctx context.Context, writer *protocolWriter) *turnManager {
	connectionCtx, cancel := context.WithCancel(ctx)
	return &turnManager{ctx: connectionCtx, cancelCtx: cancel, writer: writer, sessions: make(map[string]chan requestFrame), turns: make(map[string]*managedTurn), mcpPending: make(map[string]chan mcpResultFrame)}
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
			turnCtx := turn.ctx
			manager.mu.Unlock()
			result := runTurnWithMCPAndMigration(turnCtx, request.Turn, func(event brainEvent) error {
				return manager.writer.write(turnCtx, eventFrame{Type: "event", ID: request.ID, Event: event})
			}, func(ctx context.Context, kind, name string, input any, workdir string) (json.RawMessage, error) {
				return manager.callMCP(ctx, request.ID, request.Turn.ToolToken, kind, name, input, workdir)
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
	return manager.callMCPWithTimeout(ctx, turnID, token, kind, name, input, workdir, 5*time.Minute)
}

func (manager *turnManager) callMCPWithTimeout(ctx context.Context, turnID, token, kind, name string, input any, workdir string, timeout time.Duration) (json.RawMessage, error) {
	// Contador atômico: chamadas concorrentes no mesmo turno nunca colidem.
	id := fmt.Sprintf("%s-%d", turnID, manager.mcpSeq.Add(1))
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
	manager.sessionWG.Wait()
	manager.mu.Lock()
	manager.sessions = make(map[string]chan requestFrame)
	manager.turns = make(map[string]*managedTurn)
	manager.mu.Unlock()
}

func stringPtr(value string) *string { return &value }
