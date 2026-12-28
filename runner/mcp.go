package main

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"strings"
	"time"
)

type mcpExchange func(kind, name string, input any) (json.RawMessage, error)

type localMCP struct {
	server     *http.Server
	listener   net.Listener
	configPath string
	secret     string
}

func startLocalMCP(exchange mcpExchange, registered ...[]mcpServerWire) (*localMCP, error) {
	if len(registered) > 0 {
		seen := map[string]bool{}
		for _, server := range registered[0] {
			if !validExternalMCPServerName(server.Name) || seen[server.Name] {
				return nil, fmt.Errorf("invalid MCP server name")
			}
			seen[server.Name] = true
		}
	}
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, err
	}
	secretBytes := make([]byte, 32)
	if _, err = rand.Read(secretBytes); err != nil {
		listener.Close()
		return nil, err
	}
	secret := hex.EncodeToString(secretBytes)
	bridge := &localMCP{listener: listener, secret: secret}
	mux := http.NewServeMux()
	mux.HandleFunc("/mcp", func(w http.ResponseWriter, r *http.Request) {
		provided, hasBearer := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
		if !hasBearer {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		providedHash := sha256.Sum256([]byte(provided))
		secretHash := sha256.Sum256([]byte(secret))
		if subtle.ConstantTimeCompare(providedHash[:], secretHash[:]) != 1 {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		if r.Method != "POST" {
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		body, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))
		if err != nil {
			http.Error(w, "bad request", 400)
			return
		}
		var req struct {
			JSONRPC string          `json:"jsonrpc"`
			ID      json.RawMessage `json:"id"`
			Method  string          `json:"method"`
			Params  struct {
				Name      string `json:"name"`
				Arguments any    `json:"arguments"`
			} `json:"params"`
		}
		if json.Unmarshal(body, &req) != nil || req.JSONRPC != "2.0" {
			http.Error(w, "bad request", 400)
			return
		}
		if len(req.ID) == 0 {
			w.WriteHeader(http.StatusAccepted)
			return
		}
		var result any
		switch req.Method {
		case "initialize":
			result = map[string]any{"protocolVersion": "2025-03-26", "capabilities": map[string]any{"tools": map[string]any{"listChanged": false}}, "serverInfo": map[string]any{"name": "yard", "version": "1"}}
		case "tools/list":
			raw, e := exchange("list", "", nil)
			if e != nil {
				writeMCPError(w, req.ID, e)
				return
			}
			var values map[string]any
			_ = json.Unmarshal(raw, &values)
			tools, _ := values["tools"].([]any)
			tools = append(tools, map[string]any{"name": "permission", "description": "Request permission from the host", "inputSchema": map[string]any{"type": "object", "properties": map[string]any{"tool_name": map[string]any{"type": "string"}, "input": map[string]any{}, "tool_use_id": map[string]any{"type": "string"}}, "required": []string{"tool_name", "input"}}})
			result = map[string]any{"tools": tools}
		case "tools/call":
			kind := "call"
			name := req.Params.Name
			args := req.Params.Arguments
			if name == "permission" || name == "mcp__yard__permission" {
				// Contrato §6: no frame, name = ferramenta do CLI e input = a entrada dela
				// (o Claude manda o embrulho {tool_name, input, tool_use_id}).
				kind = "permission"
				wrapper, _ := args.(map[string]any)
				name, _ = wrapper["tool_name"].(string)
				args = wrapper["input"]
			}
			raw, e := exchange(kind, name, args)
			if e != nil {
				writeMCPError(w, req.ID, e)
				return
			}
			if kind == "permission" {
				result = map[string]any{"content": []any{map[string]any{"type": "text", "text": string(raw)}}, "isError": false}
			} else {
				result = gatewayToolResult(raw)
			}
		case "server/discover":
			result = map[string]any{"servers": []any{}}
		default:
			writeMCPError(w, req.ID, fmt.Errorf("method not found"))
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"jsonrpc": "2.0", "id": req.ID, "result": result})
	})
	bridge.server = &http.Server{Handler: mux, ReadHeaderTimeout: 5 * time.Second}
	go func() { _ = bridge.server.Serve(listener) }()
	file, err := os.CreateTemp("", "agents-yard-mcp-*.json")
	if err != nil {
		bridge.close()
		return nil, err
	}
	bridge.configPath = file.Name()
	if err := file.Chmod(0600); err != nil {
		_ = file.Close()
		bridge.close()
		return nil, err
	}
	servers := map[string]any{"yard": map[string]any{"type": "http", "url": fmt.Sprintf("http://127.0.0.1:%d/mcp", listener.Addr().(*net.TCPAddr).Port), "headers": map[string]string{"Authorization": "Bearer " + secret}}}
	if len(registered) > 0 {
		for _, server := range registered[0] {
			if server.Transport == "http" {
				servers[server.Name] = map[string]any{"type": "http", "url": server.URL, "headers": server.Headers}
			} else if server.Transport == "stdio" {
				command, args := claudeConnectorCommand(server)
				servers[server.Name] = map[string]any{"type": "stdio", "command": command, "args": args, "env": server.Env}
			}
		}
	}
	cfg := map[string]any{"mcpServers": servers}
	err = json.NewEncoder(file).Encode(cfg)
	closeErr := file.Close()
	if err != nil || closeErr != nil {
		bridge.close()
		return nil, fmt.Errorf("write MCP config")
	}
	return bridge, nil
}

// localConnectorDir é onde os conectores locais abrem. Eles rodam fora do sandbox, e o npx prefere pacotes da pasta em que
// está e das de cima: na pasta do agente, um arquivo deixado por ele viraria o conector. Em "/" nenhum agente grava.
const localConnectorDir = "/"

// claudeConnectorCommand muda de pasta antes do comando, porque o Claude Code abre o conector na pasta do turno.
func claudeConnectorCommand(server mcpServerWire) (string, []string) {
	return "/bin/sh", append([]string{"-c", `cd "$0" && exec "$@"`, localConnectorDir, server.Command}, server.Args...)
}

func writeMCPError(w http.ResponseWriter, id json.RawMessage, err error) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{"jsonrpc": "2.0", "id": id, "error": map[string]any{"code": -32000, "message": err.Error()}})
}
func (bridge *localMCP) close() {
	if bridge == nil {
		return
	}
	if bridge.server != nil {
		_ = bridge.server.Close()
	}
	// GUI-38: server.Close só fecha listeners que o Serve já registrou; se a goroutine do Serve ainda não
	// rodou, a porta ficaria aberta até ela rodar. Fechar aqui também garante a porta fechada ao voltar.
	if bridge.listener != nil {
		_ = bridge.listener.Close()
	}
	if bridge.configPath != "" {
		_ = os.Remove(bridge.configPath)
	}
}

// gatewayToolResult converte a resposta do Yard: `content` pode ser string ou lista de blocos text|image (R6b), e o MCP
// exige lista.
func gatewayToolResult(raw json.RawMessage) map[string]any {
	var call map[string]any
	_ = json.Unmarshal(raw, &call)
	switch content := call["content"].(type) {
	case string:
		call["content"] = []any{map[string]any{"type": "text", "text": content}}
	case []any:
		call["content"] = sanitizeContentBlocks(content)
	}
	return call
}

// sanitizeContentBlocks mantém só blocos text e image, com os campos esperados pelo MCP.
func sanitizeContentBlocks(blocks []any) []any {
	out := make([]any, 0, len(blocks))
	for _, item := range blocks {
		block, _ := item.(map[string]any)
		switch block["type"] {
		case "text":
			text, _ := block["text"].(string)
			out = append(out, map[string]any{"type": "text", "text": text})
		case "image":
			data, _ := block["data"].(string)
			mime, _ := block["mimeType"].(string)
			if data != "" && mime == "image/jpeg" {
				out = append(out, map[string]any{"type": "image", "data": data, "mimeType": mime})
			}
		}
	}
	if len(out) == 0 {
		out = append(out, map[string]any{"type": "text", "text": ""})
	}
	return out
}
