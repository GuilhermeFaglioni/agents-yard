package main

import (
	"context"
	"encoding/json"
	"log"
	"os"
	"os/signal"
	"runtime"
	"time"

	"github.com/coder/websocket"
)

type frame struct {
	Type            string `json:"type"`
	Version         int    `json:"version"`
	Token           string `json:"token,omitempty"`
	ProtocolVersion int    `json:"protocolVersion,omitempty"`
	OS              string `json:"os,omitempty"`
	Arch            string `json:"arch,omitempty"`
}

func main() {
	url := os.Getenv("RUNNER_URL")
	if url == "" { url = "ws://localhost:3000/api/runner" }
	token := os.Getenv("RUNNER_TOKEN")
	if token == "" { log.Fatal("RUNNER_TOKEN é obrigatório") }
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	c, _, err := websocket.Dial(ctx, url, nil)
	if err != nil { log.Fatal(err) }
	defer c.Close(websocket.StatusNormalClosure, "encerrando")
	c.SetReadLimit(1 << 20)
	if err := c.Write(ctx, websocket.MessageText, mustJSON(frame{Type:"hello", Version:1, Token:token, ProtocolVersion:1, OS:runtime.GOOS, Arch:runtime.GOARCH})); err != nil { log.Fatal(err) }
	_, data, err := c.Read(ctx)
	if err != nil { log.Fatal(err) }
	var welcome frame
	if err := json.Unmarshal(data, &welcome); err != nil || welcome.Type != "welcome" { log.Fatal("handshake rejeitado pelo servidor") }
	log.Println("runner conectado")
	ticker := time.NewTicker(15 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done(): return
		case <-ticker.C:
			if err := c.Write(ctx, websocket.MessageText, mustJSON(frame{Type:"ping", Version:1})); err != nil { log.Fatal(err) }
			_, _, err := c.Read(ctx)
			if err != nil { log.Fatal(err) }
		}
	}
}

func mustJSON(value any) []byte { result, err := json.Marshal(value); if err != nil { panic(err) }; return result }
