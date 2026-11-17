package main

import (
	"context"
	"sync"
)

type managedTurn struct {
	ctx     context.Context
	cancel  context.CancelFunc
	queued  bool
	replied bool
}

type turnManager struct {
	ctx       context.Context
	cancelCtx context.CancelFunc
	writer    *protocolWriter
	mu        sync.Mutex
	sessions  map[string]chan requestFrame
	turns     map[string]*managedTurn
	sessionWG sync.WaitGroup
	closed    bool
}

func newTurnManager(ctx context.Context, writer *protocolWriter) *turnManager {
	connectionCtx, cancel := context.WithCancel(ctx)
	return &turnManager{ctx: connectionCtx, cancelCtx: cancel, writer: writer, sessions: make(map[string]chan requestFrame), turns: make(map[string]*managedTurn)}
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
	manager.turns[request.ID] = &managedTurn{ctx: turnCtx, cancel: cancel, queued: true}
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
			result := runTurn(turnCtx, request.Turn, func(event brainEvent) error {
				return manager.writer.write(turnCtx, eventFrame{Type: "event", ID: request.ID, Event: event})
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
