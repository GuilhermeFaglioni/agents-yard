package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/url"
	"runtime"

	"github.com/coder/websocket"
)

const protocolVersion = 2

type executorInfo struct {
	Available bool    `json:"available"`
	Version   *string `json:"version"`
}

type helloFrame struct {
	Type            string             `json:"type"`
	Token           string             `json:"token"`
	ProtocolVersion int                `json:"protocolVersion"`
	OS              string             `json:"os"`
	Arch            string             `json:"arch"`
	RunnerVersion   string             `json:"runnerVersion"`
	Executors       helloExecutorsWire `json:"executors"`
}

type helloExecutorsWire struct {
	Claude executorInfo `json:"claude"`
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

func dialAndHandshake(ctx context.Context, address, token string, claude executorInfo) (*websocket.Conn, error) {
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
	conn.SetReadLimit(1 << 20)
	hello := helloFrame{
		Type: "hello", Token: token, ProtocolVersion: protocolVersion,
		OS: runtime.GOOS, Arch: runtime.GOARCH, RunnerVersion: "dev",
	}
	hello.Executors.Claude = claude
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
	if err := json.Unmarshal(data, &welcome); err != nil || welcome.Type != "welcome" || welcome.ProtocolVersion < protocolVersion || welcome.MachineID == "" {
		conn.Close(websocket.StatusPolicyViolation, "invalid welcome")
		return nil, fmt.Errorf("invalid v2 welcome")
	}
	return conn, nil
}
