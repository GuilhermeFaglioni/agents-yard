package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/agents-yard/runner/workspace"
)

var codexHomeSemaphores sync.Map

func lockCodexHome(ctx context.Context, home string) (func(), error) {
	value, _ := codexHomeSemaphores.LoadOrStore(home, make(chan struct{}, 1))
	semaphore := value.(chan struct{})
	select {
	case semaphore <- struct{}{}:
		return func() { <-semaphore }, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

func detectCodex(binary string) executorInfo {
	if binary == "" {
		binary = "codex"
	}
	path, err := exec.LookPath(binary)
	if err != nil {
		return executorInfo{Available: false}
	}
	isolation, err := newCodexIsolatedHome()
	if err != nil {
		return executorInfo{Available: false}
	}
	defer os.RemoveAll(isolation)
	command := exec.Command(path, "--version")
	command.Dir = isolation
	command.Env = cleanCodexEnvironment(path, isolation, isolation)
	output, err := command.Output()
	if err != nil {
		return executorInfo{Available: false}
	}
	version := strings.TrimSpace(string(output))
	if version == "" {
		return executorInfo{Available: false}
	}
	return executorInfo{Available: true, Version: &version}
}

func runCodexTurn(ctx context.Context, turn brainTurnWire, emit func(brainEvent) error, idleTimeout time.Duration, exchange func(context.Context, string, string, any, string) (json.RawMessage, error), migration func(workspace.MigrationWarning) error) turnResult {
	if turn.Provider == nil || turn.Provider.Kind != "chatgpt_subscription" || turn.Provider.ID == "" || turn.OrgID == "" {
		return failTurn("protocol", "Codex requires an organization ChatGPT subscription provider", false)
	}
	if strings.TrimSpace(os.Getenv("RUNNER_ISOLATION")) == "linux" {
		return failTurn("unknown", "Codex is unavailable with system-user isolation", false)
	}
	if _, err := loadIsolationConfig(os.Getenv); err != nil {
		return failTurn("unknown", "runner isolation configuration is invalid", false)
	}
	bin := os.Getenv("CODEX_BIN")
	if bin == "" {
		bin = "codex"
	}
	codexBinary, err := exec.LookPath(bin)
	if err != nil {
		return failTurn("cli_missing", "Codex executable not found", false)
	}
	// O sandbox libera a pasta do executável: precisa ser a de verdade, não a do atalho.
	if codexBinary, err = filepath.EvalSymlinks(codexBinary); err != nil {
		return failTurn("cli_missing", "Codex executable not found", false)
	}
	if idleTimeout <= 0 {
		idleTimeout = turnIdleTimeout()
	}
	if hasExternalMCPServer(turn.McpServers) {
		idleTimeout = max(idleTimeout, minimumMcpHookIdleTimeout)
	}
	turnCtx, idle := newCodexIdleLimit(ctx, idleTimeout)
	defer idle.stop()
	fail := func(err error) turnResult {
		if turnCtx.Err() != nil {
			return classifyCodexContextError(context.Cause(turnCtx))
		}
		return classifyCodexStartError(err)
	}

	credentialHome, err := ensureCodexCredentialHome(runnerHome(), turn.OrgID, turn.Provider.ID)
	if err != nil {
		return failTurn("provider_rejected", "Codex login is unavailable for this organization and provider", false)
	}
	if err := secureCodexAuthFile(credentialHome); err != nil {
		return failTurn("provider_rejected", "ChatGPT is not connected on this runner", false)
	}

	prepared, preparationResult := prepareTurnWorkspace(turnCtx, turn, migration)
	if turnCtx.Err() != nil {
		prepared.cleanup()
		return fail(nil)
	}
	if prepared == nil {
		return preparationResult
	}
	defer prepared.cleanup()
	turn = prepared.Turn

	if len(turn.Attachments) > 0 && turn.OrgID != "" && !turn.Verify {
		_ = prepareAttachments(runnerHome(), turn.OrgID, turn.Agent.ID, turn.Attachments, nil)
		for _, attachment := range turn.Attachments {
			path := filepath.Join(runnerHome(), "orgs", turn.OrgID, "agents", turn.Agent.ID, attachmentsFolder, attachmentFileName(attachment))
			info, err := os.Lstat(path)
			if err != nil || info.Mode()&os.ModeSymlink != 0 || !info.Mode().IsRegular() {
				return failTurn("unknown", "could not safely prepare turn attachments", false)
			}
		}
	}

	readRoots := append([]string{prepared.WorkDir}, prepared.AddDirs...)
	readRoots, err = normalizeCodexRoots(readRoots)
	if err != nil {
		return failTurn("protocol", "invalid Codex read roots", false)
	}
	writeRoots := []string(nil)
	if !turn.Verify && turnHasWriteTools(turn.Tools) {
		writeRoots = append(writeRoots, prepared.WorkDir)
		for _, directory := range prepared.AddDirs {
			if directory != prepared.PrivateSkillsRoot {
				writeRoots = append(writeRoots, directory)
			}
		}
	}
	writeRoots, err = normalizeCodexRoots(writeRoots)
	if err != nil {
		return failTurn("protocol", "invalid Codex write roots", false)
	}

	appHome, err := newCodexIsolatedHome()
	if err != nil {
		return failTurn("unknown", "could not prepare Codex process home", false)
	}
	defer os.RemoveAll(appHome)
	appCWD := filepath.Join(appHome, "cwd")
	if err := os.Mkdir(appCWD, 0700); err != nil {
		return failTurn("unknown", "could not prepare empty Codex working directory", false)
	}
	commandHome, err := os.MkdirTemp(prepared.WorkDir, ".yard-codex-")
	if err != nil {
		return failTurn("unknown", "could not prepare command environment", false)
	}
	defer os.RemoveAll(commandHome)
	if err := os.Chmod(commandHome, 0700); err != nil {
		return failTurn("unknown", "could not protect command environment", false)
	}
	commandTemp := filepath.Join(commandHome, "tmp")
	if err := os.Mkdir(commandTemp, 0700); err != nil {
		return failTurn("unknown", "could not prepare command temporary directory", false)
	}

	denyRead, err := sandboxDenyReadPaths(runnerHome(), turn.OrgID, turn.Agent.ID)
	if err != nil {
		return failTurn("unknown", "could not prepare Codex deny map", false)
	}
	denyRead = append(denyRead, filepath.Join(runnerHome(), "codex"), credentialHome, appHome, os.TempDir(), string(filepath.Separator)+"tmp", string(filepath.Separator)+"private"+string(filepath.Separator)+"tmp")
	if resolvedTemp, tempErr := filepath.EvalSymlinks(os.TempDir()); tempErr == nil {
		denyRead = append(denyRead, resolvedTemp)
	}
	profile, err := codexSandboxProfile(codexBinary, readRoots, writeRoots, denyRead)
	if err != nil {
		return failTurn("unknown", "could not prepare Codex permission profile", false)
	}
	// O nome vem da pasta temporária do turno: único entre turnos simultâneos da mesma conta.
	profileName := "turn-" + strings.TrimPrefix(filepath.Base(commandHome), ".yard-codex-")
	if err := writeCodexHomeFile(credentialHome, profileName+".config.toml", []byte(profile)); err != nil {
		return failTurn("unknown", "could not protect Codex permission profile", false)
	}
	defer os.Remove(filepath.Join(credentialHome, profileName+".config.toml"))
	if err := ensureCodexBaseConfig(credentialHome); err != nil {
		return failTurn("unknown", "could not protect Codex configuration", false)
	}

	secretValues := collectTurnSecrets(turn)
	tools := &codexTurnTools{
		ctx: turnCtx, turn: turn, workDir: prepared.WorkDir, exchange: exchange, emit: emit, idle: idle,
		execute: func(execCtx context.Context, name string, input any) (map[string]any, error) {
			return executeCodexTool(execCtx, name, input, prepared.WorkDir, readRoots, writeRoots, codexSandboxContext{
				Binary: codexBinary, Home: credentialHome, Profile: profileName, IsolatedHome: commandHome, Verify: turn.Verify,
			})
		},
	}
	bridge, err := startCodexBridge(tools)
	if err != nil {
		return failTurn("unknown", "could not start Codex tool bridge", false)
	}
	defer bridge.close()

	rpc, err := startCodexRPC(turnCtx, codexBinary, credentialHome, appCWD, appHome, nil)
	if err != nil {
		if errors.Is(err, exec.ErrNotFound) {
			return failTurn("cli_missing", "Codex executable not found", false)
		}
		return fail(err)
	}
	defer rpc.close()
	if codexExtraConfig == "" {
		if err := validateCodexChatGPTAccount(turnCtx, rpc); err != nil {
			return fail(err)
		}
	}

	model := ""
	if turn.Agent.Model != nil {
		model = strings.TrimSpace(*turn.Agent.Model)
	}
	threadParams := map[string]any{"cwd": appCWD, "baseInstructions": turn.SystemPrompt, "approvalPolicy": "never", "config": map[string]any{"mcp_servers": bridge.servers}}
	if model != "" {
		threadParams["model"] = model
	}
	method := "thread/start"
	if turn.ResumeSessionID != nil && strings.TrimSpace(*turn.ResumeSessionID) != "" {
		method = "thread/resume"
		threadParams["threadId"] = strings.TrimSpace(*turn.ResumeSessionID)
	}
	threadReply, err := rpc.call(turnCtx, method, threadParams)
	if err != nil {
		return fail(err)
	}
	var threadResponse struct {
		Thread struct {
			ID string `json:"id"`
		} `json:"thread"`
	}
	if json.Unmarshal(threadReply, &threadResponse) != nil || threadResponse.Thread.ID == "" {
		return failTurn("crashed", "Codex did not return a thread id", true)
	}
	threadID := threadResponse.Thread.ID
	if err := emit(brainEvent{Type: "session", SessionID: threadID}); err != nil {
		return failTurn("canceled", "event delivery canceled", false)
	}

	prompt := turn.Prompt
	for _, taskDir := range prepared.TaskDirs {
		prompt += fmt.Sprintf("\n\nPasta compartilhada da tarefa: %s. Entregáveis e arquivos que outros membros precisam ver ficam aqui.", taskDir)
	}
	input, err := codexUserInput(prompt, turn.Attachments, runnerHome(), filepath.Join(appHome, "images"), turn)
	if err != nil {
		return failTurn("unknown", "could not safely prepare turn attachments", false)
	}
	turnParams := map[string]any{"threadId": threadID, "input": input}
	if model != "" {
		turnParams["model"] = model
	}
	if turn.Agent.Effort != nil && strings.TrimSpace(*turn.Agent.Effort) != "" {
		turnParams["effort"] = strings.TrimSpace(*turn.Agent.Effort)
	}
	if _, err := rpc.call(turnCtx, "turn/start", turnParams); err != nil {
		return fail(err)
	}

	// O texto sai por mensagem inteira: um segredo partido entre trechos escaparia da limpeza.
	var message strings.Builder
	var messageID, finalText string
	flush := func() error {
		if message.Len() == 0 {
			return nil
		}
		finalText = redactSecretString(message.String(), secretValues)
		message.Reset()
		return emit(brainEvent{Type: "text_delta", Text: finalText})
	}
	usage := codexTokenUsage{}
	modelName := model
	for {
		select {
		case <-turnCtx.Done():
			return fail(nil)
		case notification, ok := <-rpc.notifications:
			idle.touch()
			if !ok {
				if turnCtx.Err() != nil {
					return fail(nil)
				}
				return failTurn("crashed", "Codex app-server exited before completing the turn", true)
			}
			var params struct {
				ThreadID string `json:"threadId"`
				ItemID   string `json:"itemId"`
				Delta    string `json:"delta"`
				Item     struct {
					ID   string `json:"id"`
					Type string `json:"type"`
					Text string `json:"text"`
				} `json:"item"`
				Turn struct {
					Status string `json:"status"`
					Error  *struct {
						Message string `json:"message"`
					} `json:"error"`
				} `json:"turn"`
				TokenUsage struct {
					Last codexTokenUsage `json:"last"`
				} `json:"tokenUsage"`
			}
			if json.Unmarshal(notification.Params, &params) != nil {
				continue
			}
			if params.ThreadID != "" && params.ThreadID != threadID {
				continue
			}
			switch notification.Method {
			case "item/agentMessage/delta":
				if params.ItemID != messageID {
					if err := flush(); err != nil {
						return failTurn("canceled", "event delivery canceled", false)
					}
					messageID = params.ItemID
				}
				message.WriteString(params.Delta)
			case "item/completed":
				if params.Item.Type != "agentMessage" || params.Item.Text == "" {
					continue
				}
				// A mensagem completa substitui os trechos dela.
				if params.Item.ID != messageID {
					if err := flush(); err != nil {
						return failTurn("canceled", "event delivery canceled", false)
					}
				}
				message.Reset()
				message.WriteString(params.Item.Text)
				messageID = ""
				if err := flush(); err != nil {
					return failTurn("canceled", "event delivery canceled", false)
				}
			case "thread/tokenUsage/updated":
				usage = params.TokenUsage.Last
			case "turn/completed":
				if err := flush(); err != nil {
					return failTurn("canceled", "event delivery canceled", false)
				}
				if params.Turn.Status != "completed" {
					message := "Codex turn did not complete"
					if params.Turn.Error != nil && params.Turn.Error.Message != "" {
						message = params.Turn.Error.Message
					}
					return classifyCodexStartError(errors.New(message))
				}
				if err := emit(brainEvent{Type: "usage", Source: "plan", Model: modelName, InputTokens: usage.InputTokens, OutputTokens: usage.OutputTokens, CacheReadTokens: usage.CachedInputTokens, CacheWriteTokens: usage.CacheWriteInputTokens, CostUSD: 0, Partial: false}); err != nil {
					return failTurn("canceled", "event delivery canceled", false)
				}
				return turnResult{OK: true, Text: truncateResult(finalText), SessionID: threadID}
			}
		}
	}
}

type codexTokenUsage struct {
	InputTokens           int64 `json:"inputTokens"`
	OutputTokens          int64 `json:"outputTokens"`
	CachedInputTokens     int64 `json:"cachedInputTokens"`
	CacheWriteInputTokens int64 `json:"cacheWriteInputTokens"`
}

func normalizeCodexRoots(roots []string) ([]string, error) {
	seen := map[string]bool{}
	result := make([]string, 0, len(roots))
	for _, root := range roots {
		if root == "" {
			continue
		}
		absolute, err := filepath.Abs(root)
		if err != nil || hasGlobMeta(absolute) {
			return nil, fmt.Errorf("invalid Codex root")
		}
		absolute = filepath.Clean(absolute)
		if !seen[absolute] {
			seen[absolute] = true
			result = append(result, absolute)
		}
	}
	return result, nil
}

const codexSandboxPermissions = "yard"

// codexSandboxProfile é o perfil de `codex sandbox` deste turno. A sessão do modelo não o usa.
func codexSandboxProfile(binary string, readRoots, writeRoots, denyRead []string) (string, error) {
	permissions := map[string]string{}
	for _, root := range readRoots {
		absolute, err := filepath.Abs(root)
		if err != nil || hasGlobMeta(absolute) {
			return "", fmt.Errorf("invalid Codex read root")
		}
		permissions[filepath.Clean(absolute)] = "read"
	}
	for _, root := range writeRoots {
		absolute, err := filepath.Abs(root)
		if err != nil || hasGlobMeta(absolute) {
			return "", fmt.Errorf("invalid Codex write root")
		}
		permissions[filepath.Clean(absolute)] = "write"
	}
	if binaryDir := filepath.Dir(binary); binaryDir != "." {
		permissions[binaryDir] = "read"
	}
	denied := map[string]bool{}
	for _, root := range denyRead {
		if root == "" {
			continue
		}
		absolute, err := filepath.Abs(root)
		if err != nil || hasGlobMeta(absolute) {
			return "", fmt.Errorf("invalid Codex deny path")
		}
		denied[filepath.Clean(absolute)] = true
	}
	if runtime.GOOS == "linux" {
		denied = bwrapDenies(denied, permissions)
	}
	for path := range denied {
		permissions[path] = "deny"
	}
	paths := make([]string, 0, len(permissions))
	for path := range permissions {
		paths = append(paths, path)
	}
	sort.Strings(paths)
	var config strings.Builder
	config.WriteString("[permissions." + codexSandboxPermissions + ".filesystem]\n\":minimal\" = \"read\"\n")
	for _, path := range paths {
		config.WriteString(strconv.Quote(path) + " = " + strconv.Quote(permissions[path]) + "\n")
	}
	config.WriteString("\n[permissions." + codexSandboxPermissions + ".network]\nenabled = false\n")
	return config.String(), nil
}

// bwrapDenies tira da lista o que o bubblewrap não consegue montar. No Linux o comando só enxerga o que o perfil libera,
// então só importa o bloqueio que existe e não contém uma pasta liberada: contendo, ele esconderia essa pasta (as skills
// do turno ficam dentro de `run/`, que é bloqueada). Se o bloqueio estiver dentro de algo liberado, ele sempre fica.
func bwrapDenies(denied map[string]bool, allowed map[string]string) map[string]bool {
	kept := map[string]bool{}
	for path := range denied {
		if _, err := os.Lstat(path); errors.Is(err, os.ErrNotExist) {
			continue
		}
		insideAllowed, holdsAllowed := false, false
		for root := range allowed {
			insideAllowed = insideAllowed || withinPath(root, path)
			holdsAllowed = holdsAllowed || withinPath(path, root)
		}
		if insideAllowed || !holdsAllowed {
			kept[path] = true
		}
	}
	for path := range kept {
		for other := range kept {
			if other != path && withinPath(other, path) {
				delete(kept, path)
				break
			}
		}
	}
	return kept
}

// codexUserInput cita os anexos pelo caminho na pasta do agente e embute as imagens. O app-server abre a imagem fora do
// sandbox, então ela vem de uma cópia em images, que o agente não alcança.
func codexUserInput(prompt string, attachments []attachmentWire, home, images string, turn brainTurnWire) ([]any, error) {
	input := []any{map[string]any{"type": "text", "text": prompt}}
	if len(attachments) == 0 || turn.OrgID == "" || turn.Verify {
		return input, nil
	}
	folder := filepath.Join(home, "orgs", turn.OrgID, "agents", turn.Agent.ID, attachmentsFolder)
	if err := os.MkdirAll(images, 0700); err != nil {
		return nil, err
	}
	var notes []string
	for _, attachment := range attachments {
		filePath := filepath.Join(folder, attachmentFileName(attachment))
		isImage := attachment.Inline && codexMIMEImagePattern.MatchString(strings.ToLower(attachment.MediaType))
		if isImage {
			content, err := base64.StdEncoding.DecodeString(attachment.ContentBase64)
			if err != nil {
				return nil, err
			}
			private := filepath.Join(images, attachmentFileName(attachment))
			if err := os.WriteFile(private, content, 0600); err != nil {
				return nil, err
			}
			input = append(input, map[string]any{"type": "text", "text": "Imagem anexada: " + unsafeAttachmentChar.ReplaceAllString(attachment.Name, "_")})
			input = append(input, map[string]any{"type": "localImage", "path": private})
			notes = append(notes, fmt.Sprintf("- %s (%s): imagem incluída nesta mensagem em %s", unsafeAttachmentChar.ReplaceAllString(attachment.Name, "_"), attachment.MediaType, filePath))
			continue
		}
		note := "abra o arquivo"
		if attachment.Inline {
			note = "disponível como arquivo, não embutido"
		}
		notes = append(notes, fmt.Sprintf("- %s (%s): %s em %s", unsafeAttachmentChar.ReplaceAllString(attachment.Name, "_"), attachment.MediaType, note, filePath))
	}
	if len(notes) > 0 {
		input[0].(map[string]any)["text"] = prompt + "\n\nAnexos da conversa, gravados na sua pasta; PDFs e outros documentos estão disponíveis como arquivo e não foram embutidos:\n" + strings.Join(notes, "\n")
	}
	return input, nil
}

func validateCodexChatGPTAccount(ctx context.Context, rpc *codexRPC) error {
	result, err := rpc.call(ctx, "account/read", map[string]any{})
	if err != nil {
		return fmt.Errorf("ChatGPT account unavailable")
	}
	var response struct {
		Account *struct {
			Type string `json:"type"`
		} `json:"account"`
	}
	if json.Unmarshal(result, &response) != nil || response.Account == nil || response.Account.Type != "chatgpt" {
		return fmt.Errorf("ChatGPT account unavailable")
	}
	return nil
}

func classifyCodexContextError(err error) turnResult {
	if errors.Is(err, context.DeadlineExceeded) {
		return failTurn("timeout", "Codex turn timed out", true)
	}
	return failTurn("canceled", "Codex turn canceled", false)
}

func classifyCodexStartError(err error) turnResult {
	if errors.Is(err, context.DeadlineExceeded) || errors.Is(err, context.Canceled) {
		return classifyCodexContextError(err)
	}
	text := ""
	if err != nil {
		text = strings.ToLower(err.Error())
	}
	switch {
	case strings.Contains(text, "usage limit"), strings.Contains(text, "plan limit"), strings.Contains(text, "rate limit"), strings.Contains(text, "limit reached"), strings.Contains(text, "quota"):
		return failTurn("plan_limit", "ChatGPT plan limit reached", false)
	case strings.Contains(text, "not logged in"), strings.Contains(text, "authentication"), strings.Contains(text, "unauthorized"), strings.Contains(text, "chatgpt account unavailable"):
		return failTurn("provider_rejected", "ChatGPT rejected this runner's account", false)
	case strings.Contains(text, "thread not found"), strings.Contains(text, "thread does not exist"), strings.Contains(text, "session lost"), strings.Contains(text, "rollout not found"):
		return failTurn("session_lost", "Codex session is no longer available", false)
	default:
		return failTurn("crashed", "Codex app-server failed before completing the turn", true)
	}
}
