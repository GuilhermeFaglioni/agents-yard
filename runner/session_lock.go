package main

import (
	"context"
	"sync"
)

type sessionTurnLockEntry struct {
	semaphore chan struct{}
	users     int
}

type sessionTurnLock struct {
	mu      sync.Mutex
	entries map[string]*sessionTurnLockEntry
}

var runnerSessionTurns = sessionTurnLock{entries: make(map[string]*sessionTurnLockEntry)}

func (lock *sessionTurnLock) acquire(ctx context.Context, sessionKey string) (func(), error) {
	if sessionKey == "" {
		return func() {}, nil
	}
	lock.mu.Lock()
	if lock.entries == nil {
		lock.entries = make(map[string]*sessionTurnLockEntry)
	}
	entry := lock.entries[sessionKey]
	if entry == nil {
		entry = &sessionTurnLockEntry{semaphore: make(chan struct{}, 1)}
		lock.entries[sessionKey] = entry
	}
	entry.users++
	lock.mu.Unlock()

	select {
	case entry.semaphore <- struct{}{}:
		var once sync.Once
		return func() {
			once.Do(func() {
				<-entry.semaphore
				lock.release(sessionKey, entry)
			})
		}, nil
	case <-ctx.Done():
		lock.release(sessionKey, entry)
		return nil, ctx.Err()
	}
}

func (lock *sessionTurnLock) release(sessionKey string, entry *sessionTurnLockEntry) {
	lock.mu.Lock()
	defer lock.mu.Unlock()
	entry.users--
	if entry.users == 0 && lock.entries[sessionKey] == entry {
		delete(lock.entries, sessionKey)
	}
}
