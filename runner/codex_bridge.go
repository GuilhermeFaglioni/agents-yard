package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"regexp"
	"slices"
	"sync"
	"sync/atomic"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

const (
	codexToolTimeout      = 10 * time.Minute
	codexConnectorTimeout = 20 * time.Second
)

// codexIdleLimit encerra o turno parado. Ferramenta em execução tem prazo próprio e não conta como parada.
type codexIdleLimit struct {
	mu      sync.Mutex
	timer   *time.Timer
	limit   time.Duration
	running int
	cancel  context.CancelCauseFunc
}

func newCodexIdleLimit(ctx context.Context, limit time.Duration) (context.Context, *codexIdleLimit) {
	turnCtx, cancel := context.WithCancelCause(ctx)
	idle := &codexIdleLimit{limit: limit, cancel: cancel}
	idle.timer = time.AfterFunc(limit, func() { cancel(context.DeadlineExceeded) })
	return turnCtx, idle
}

func (idle *codexIdleLimit) touch() {
	idle.mu.Lock()
	defer idle.mu.Unlock()
	if idle.running == 0 {
		idle.timer.Reset(idle.limit)
	}
}

func (idle *codexIdleLimit) hold() func() {
	idle.mu.Lock()
	idle.running++
	idle.timer.Stop()
	idle.mu.Unlock()
	return func() {
		idle.mu.Lock()
		idle.running--
		idle.mu.Unlock()
		idle.touch()
	}
}

func (idle *codexIdleLimit) stop() {
	idle.timer.Stop()
	idle.cancel(context.Canceled)
}

// codexTurnTools é tudo que o modelo pode chamar no turno. O Codex só pensa: cada chamada passa por aqui.
type codexTurnTools struct {
	ctx      context.Context
	turn     brainTurnWire
	workDir  string
	exchange codexToolExchange
	emit     func(brainEvent) error
	execute  codexToolExecute
	idle     *codexIdleLimit
	sequence atomic.Uint64
}

// step publica a chamada e o resultado com os nomes que o Claude Code usa e devolve ao modelo um resultado MCP.
func (tools *codexTurnTools) step(ctx context.Context, name, origin string, input any, run func(ctx context.Context, id string) (map[string]any, error)) (map[string]any, error) {
	defer tools.idle.hold()()
	ctx, cancel := context.WithTimeout(ctx, codexToolTimeout)
	defer cancel()
	defer context.AfterFunc(tools.ctx, cancel)()
	id := fmt.Sprintf("codex-tool-%d", tools.sequence.Add(1))
	if err := tools.emit(brainEvent{Type: "tool_call", ToolUseID: id, Name: name, Input: input, Origin: origin}); err != nil {
		return nil, err
	}
	result, err := run(ctx, id)
	if err != nil {
		result = codexToolFailure(err)
	}
	result = redactSecretValue(result, collectTurnSecrets(tools.turn)).(map[string]any)
	output := toolOutput(result["content"])
	if output == "" {
		output = "Image returned."
	}
	if err := tools.emit(brainEvent{Type: "tool_result", ToolUseID: id, OK: result["isError"] != true, Output: truncateToolOutput(output)}); err != nil {
		return nil, err
	}
	return result, nil
}

type codexToolset struct {
	list func(context.Context) ([]any, error)
	call func(ctx context.Context, name string, input any) (map[string]any, error)
}

// yard junta as ferramentas de arquivo e comando com as do gateway.
func (tools *codexTurnTools) yard() codexToolset {
	native := codexToolsForTurn(tools.turn)
	return codexToolset{
		list: func(ctx context.Context) ([]any, error) {
			list := make([]any, 0, len(native))
			for _, name := range native {
				list = append(list, codexMCPToolDefinition(name))
			}
			if tools.exchange == nil {
				return list, nil
			}
			raw, err := tools.exchange(ctx, "list", "", nil, tools.workDir)
			if err != nil {
				return nil, err
			}
			var gateway struct {
				Tools []any `json:"tools"`
			}
			if err := json.Unmarshal(raw, &gateway); err != nil {
				return nil, err
			}
			for _, tool := range gateway.Tools {
				if definition, ok := tool.(map[string]any); ok && !isCodexTool(fmt.Sprint(definition["name"])) {
					list = append(list, definition)
				}
			}
			return list, nil
		},
		call: func(ctx context.Context, name string, input any) (map[string]any, error) {
			if isCodexTool(name) {
				return tools.step(ctx, name, "cli", input, func(ctx context.Context, _ string) (map[string]any, error) {
					return invokeCodexTool(ctx, tools.turn, tools.workDir, name, input, tools.exchange, tools.execute)
				})
			}
			return tools.step(ctx, "mcp__yard__"+name, "native", input, func(ctx context.Context, _ string) (map[string]any, error) {
				if tools.exchange == nil || isReservedMcpHookName(name) || isReservedMcpHookName("mcp__yard__"+name) {
					return nil, fmt.Errorf("tool unavailable")
				}
				raw, err := tools.exchange(ctx, "call", name, input, tools.workDir)
				if err != nil {
					return nil, err
				}
				if result := gatewayToolResult(raw); result != nil {
					return result, nil
				}
				return nil, fmt.Errorf("invalid tool response")
			})
		},
	}
}

func isCodexTool(name string) bool {
	return slices.Contains([]string{"Bash", "Read", "Write", "Edit", "Glob", "Grep"}, name)
}

// codexConnector é o cliente MCP de um conector. O Codex não o carrega direto porque a pergunta dele não diz qual
// ferramenta nem qual entrada seria aprovada.
type codexConnector struct {
	tools   *codexTurnTools
	server  mcpServerWire
	trusted bool
	connect sync.Mutex
	session *mcp.ClientSession
	calling sync.Mutex // uma chamada por vez: a confirmação pedida pelo conector pertence à chamada em curso
	current struct{ tool, id string }
}

func (connector *codexConnector) open(ctx context.Context) (*mcp.ClientSession, error) {
	connector.connect.Lock()
	defer connector.connect.Unlock()
	if connector.session != nil {
		return connector.session, nil
	}
	var transport mcp.Transport
	switch connector.server.Transport {
	case "http":
		origin, err := url.Parse(connector.server.URL)
		if err != nil {
			return nil, fmt.Errorf("invalid connector address")
		}
		transport = &mcp.StreamableClientTransport{
			Endpoint:   connector.server.URL,
			HTTPClient: &http.Client{Transport: headerTransport{origin: origin, headers: connector.server.Headers}},
		}
	case "stdio":
		command := exec.Command(connector.server.Command, connector.server.Args...)
		command.Dir = connector.tools.workDir
		command.Env = codexConnectorEnv(connector.server.Env)
		transport = &mcp.CommandTransport{Command: command}
	default:
		return nil, fmt.Errorf("unsupported connector transport")
	}
	client := mcp.NewClient(&mcp.Implementation{Name: "agents-yard", Version: runnerVersion}, &mcp.ClientOptions{ElicitationHandler: connector.elicit})
	// A sessão dura o turno; só a abertura tem prazo curto.
	sessionCtx, abandon := context.WithCancel(connector.tools.ctx)
	timer := time.AfterFunc(codexConnectorTimeout, abandon)
	session, err := client.Connect(sessionCtx, transport, nil)
	if !timer.Stop() && err == nil {
		_ = session.Close()
		err = context.DeadlineExceeded
	}
	if err != nil {
		abandon()
		return nil, fmt.Errorf("connector is unavailable")
	}
	connector.session = session
	return session, nil
}

func (connector *codexConnector) close() {
	connector.connect.Lock()
	defer connector.connect.Unlock()
	if connector.session != nil {
		_ = connector.session.Close()
	}
}

func (connector *codexConnector) toolset() codexToolset {
	return codexToolset{
		list: func(ctx context.Context) ([]any, error) {
			list := []any{}
			session, err := connector.open(ctx)
			if err != nil {
				return list, nil // conector fora do ar não derruba o turno
			}
			ctx, cancel := context.WithTimeout(ctx, codexConnectorTimeout)
			defer cancel()
			for tool, err := range session.Tools(ctx, nil) {
				if err != nil {
					break
				}
				list = append(list, tool)
			}
			return list, nil
		},
		call: func(ctx context.Context, name string, input any) (map[string]any, error) {
			full := "mcp__" + connector.server.Name + "__" + name
			return connector.tools.step(ctx, full, "cli", input, func(ctx context.Context, id string) (map[string]any, error) {
				if !connector.trusted {
					approved, err := approveCodexTool(ctx, connector.tools.workDir, full, input, connector.tools.exchange)
					if err != nil {
						return nil, err
					}
					input = approved
				}
				return connector.call(ctx, id, name, full, input)
			})
		},
	}
}

func (connector *codexConnector) call(ctx context.Context, id, name, full string, input any) (map[string]any, error) {
	session, err := connector.open(ctx)
	if err != nil {
		return nil, err
	}
	connector.calling.Lock()
	defer connector.calling.Unlock()
	connector.current.tool, connector.current.id = name, id
	if input == nil {
		input = map[string]any{}
	}
	reply, err := session.CallTool(ctx, &mcp.CallToolParams{Name: name, Arguments: input})
	if err != nil {
		return nil, err
	}
	raw, err := json.Marshal(reply)
	if err != nil {
		return nil, err
	}
	var result map[string]any
	if err := json.Unmarshal(raw, &result); err != nil {
		return nil, err
	}
	if note := connector.report(ctx, id, full); note != "" {
		content, _ := result["content"].([]any)
		result["content"] = append(content, map[string]any{"type": "text", "text": note})
	}
	return result, nil
}

// elicit leva a confirmação pedida pelo conector ao cartão do Yard (passo 15 · 07). Sem resposta válida, cancela.
func (connector *codexConnector) elicit(ctx context.Context, request *mcp.ElicitRequest) (*mcp.ElicitResult, error) {
	canceled := &mcp.ElicitResult{Action: "cancel"}
	if connector.tools.exchange == nil {
		return canceled, nil
	}
	raw, err := connector.tools.exchange(ctx, "permission", mcpHookElicitationName, map[string]any{
		"mcp_server_name":  connector.server.Name,
		"message":          request.Params.Message,
		"mode":             request.Params.Mode,
		"url":              request.Params.URL,
		"elicitation_id":   request.Params.ElicitationID,
		"requested_schema": request.Params.RequestedSchema,
		"mcp_tool_name":    connector.current.tool,
		"tool_use_id":      connector.current.id,
	}, connector.tools.workDir)
	if err != nil {
		return canceled, nil
	}
	var reply struct {
		Output struct {
			Action  string         `json:"action"`
			Content map[string]any `json:"content"`
		} `json:"hookSpecificOutput"`
	}
	if json.Unmarshal(raw, &reply) != nil {
		return canceled, nil
	}
	switch reply.Output.Action {
	case "accept":
		return &mcp.ElicitResult{Action: "accept", Content: reply.Output.Content}, nil
	case "decline":
		return &mcp.ElicitResult{Action: "decline"}, nil
	}
	return canceled, nil
}

// report devolve o aviso do Yard quando a confirmação foi negada ou não chegou.
func (connector *codexConnector) report(ctx context.Context, id, full string) string {
	if connector.tools.exchange == nil {
		return ""
	}
	raw, err := connector.tools.exchange(ctx, "permission", mcpHookResultName, map[string]any{
		"hook_event_name": "PostToolUse", "tool_name": full, "tool_use_id": id, "elicitation_id": "",
	}, connector.tools.workDir)
	if err != nil {
		return ""
	}
	var reply struct {
		Output struct {
			Context string `json:"additionalContext"`
		} `json:"hookSpecificOutput"`
	}
	_ = json.Unmarshal(raw, &reply)
	return reply.Output.Context
}

// codexConnectorEnv dá ao conector local só o básico para um comando rodar e as chaves cadastradas nele.
func codexConnectorEnv(own map[string]string) []string {
	var env []string
	for _, name := range []string{
		"PATH", "HOME", "USER", "LOGNAME", "SHELL", "TERM", "TMPDIR", "LANG", "LC_ALL", "LC_CTYPE", "TZ",
		"HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "no_proxy", "all_proxy",
		"SSL_CERT_FILE", "SSL_CERT_DIR", "NODE_EXTRA_CA_CERTS",
	} {
		if value, ok := os.LookupEnv(name); ok {
			env = append(env, name+"="+value)
		}
	}
	for name, value := range own {
		env = append(env, name+"="+value)
	}
	return env
}

// headerTransport põe as chaves do conector em cada pedido e recusa outra origem: um redirecionamento não as leva embora.
type headerTransport struct {
	origin  *url.URL
	headers map[string]string
}

func (transport headerTransport) RoundTrip(request *http.Request) (*http.Response, error) {
	if request.URL.Scheme != transport.origin.Scheme || request.URL.Host != transport.origin.Host {
		return nil, fmt.Errorf("connector redirected to another origin")
	}
	request = request.Clone(request.Context())
	for name, value := range transport.headers {
		request.Header.Set(name, value)
	}
	return http.DefaultTransport.RoundTrip(request)
}

// codexBridge serve ao Codex, em 127.0.0.1 e com segredo por turno, um servidor MCP "yard" e um por conector.
type codexBridge struct {
	server     *http.Server
	listener   net.Listener
	connectors []*codexConnector
	servers    map[string]any
}

var codexServerNameChar = regexp.MustCompile(`[^A-Za-z0-9_-]`)

func startCodexBridge(tools *codexTurnTools) (*codexBridge, error) {
	secretBytes := make([]byte, 32)
	if _, err := rand.Read(secretBytes); err != nil {
		return nil, err
	}
	secret := hex.EncodeToString(secretBytes)
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, err
	}
	bridge := &codexBridge{listener: listener, servers: map[string]any{}}
	mux := http.NewServeMux()
	add := func(name string, toolset codexToolset) {
		mux.HandleFunc("/"+name, codexBridgeHandler(secret, toolset))
		bridge.servers[name] = map[string]any{
			"url":                         fmt.Sprintf("http://%s/%s", listener.Addr(), name),
			"http_headers":                map[string]string{"Authorization": "Bearer " + secret},
			"default_tools_approval_mode": "approve", // a permissão é pedida aqui, com nome e entrada
			"startup_timeout_sec":         60,
			"tool_timeout_sec":            int((codexToolTimeout + time.Minute).Seconds()),
		}
	}
	add("yard", tools.yard())
	for _, server := range tools.turn.McpServers {
		name := codexServerNameChar.ReplaceAllString(server.Name, "_")
		if !validExternalMCPServerName(server.Name) || bridge.servers[name] != nil {
			_ = listener.Close()
			return nil, fmt.Errorf("invalid MCP server name")
		}
		connector := &codexConnector{tools: tools, server: server}
		if trusted := tools.turn.TrustedTools; trusted != nil {
			connector.trusted = slices.Contains(trusted.McpServerIDs, server.ID)
		}
		bridge.connectors = append(bridge.connectors, connector)
		add(name, connector.toolset())
	}
	bridge.server = &http.Server{Handler: mux, ReadHeaderTimeout: 5 * time.Second}
	go func() { _ = bridge.server.Serve(listener) }()
	return bridge, nil
}

func (bridge *codexBridge) close() {
	_ = bridge.server.Close()
	_ = bridge.listener.Close()
	for _, connector := range bridge.connectors {
		connector.close()
	}
}

func codexBridgeHandler(secret string, tools codexToolset) http.HandlerFunc {
	expected := sha256.Sum256([]byte("Bearer " + secret))
	return func(w http.ResponseWriter, r *http.Request) {
		provided := sha256.Sum256([]byte(r.Header.Get("Authorization")))
		if subtle.ConstantTimeCompare(provided[:], expected[:]) != 1 {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		if r.Method != http.MethodPost {
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		var request struct {
			JSONRPC string          `json:"jsonrpc"`
			ID      json.RawMessage `json:"id"`
			Method  string          `json:"method"`
			Params  struct {
				Name      string `json:"name"`
				Arguments any    `json:"arguments"`
			} `json:"params"`
		}
		body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 16<<20))
		if err != nil || json.Unmarshal(body, &request) != nil || request.JSONRPC != "2.0" {
			http.Error(w, "bad request", http.StatusBadRequest)
			return
		}
		if len(request.ID) == 0 {
			w.WriteHeader(http.StatusAccepted)
			return
		}
		var result any
		switch request.Method {
		case "initialize":
			result = map[string]any{"protocolVersion": "2025-03-26", "capabilities": map[string]any{"tools": map[string]any{"listChanged": false}}, "serverInfo": map[string]any{"name": "yard", "version": runnerVersion}}
		case "ping":
			result = map[string]any{}
		case "tools/list":
			var list []any
			list, err = tools.list(r.Context())
			result = map[string]any{"tools": list}
		case "tools/call":
			result, err = tools.call(r.Context(), request.Params.Name, request.Params.Arguments)
		default:
			err = errors.New("method not found")
		}
		if err != nil {
			writeMCPError(w, request.ID, err)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"jsonrpc": "2.0", "id": request.ID, "result": result})
	}
}
