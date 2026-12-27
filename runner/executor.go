package main

import (
	"bufio"
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strings"
	"sync"
	"syscall"
	"time"
	"unicode/utf8"

	"github.com/agents-yard/runner/workspace"
)

type brainTurnWire struct {
	OrgID           string                       `json:"orgId"`
	RunID           string                       `json:"runId"`
	TurnSeq         int                          `json:"turnSeq,omitempty"`
	Agent           brainAgentWire               `json:"agent"`
	SessionKey      string                       `json:"sessionKey"`
	ResumeSessionID *string                      `json:"resumeSessionId"`
	SystemPrompt    string                       `json:"systemPrompt"`
	Prompt          string                       `json:"prompt"`
	ToolToken       string                       `json:"toolToken"`
	Tools           []string                     `json:"tools,omitempty"`
	CWD             string                       `json:"cwd"`
	AddDirs         []string                     `json:"addDirs,omitempty"`
	Rules           []ruleWire                   `json:"rules,omitempty"`
	Skills          []skillWire                  `json:"skills,omitempty"`
	FollowUp        followUpWire                 `json:"followUp"`
	McpServers      []mcpServerWire              `json:"mcpServers,omitempty"`
	Env             map[string]map[string]string `json:"env,omitempty"`
	CliTools        []cliToolWire                `json:"cliTools,omitempty"`
	TrustedTools    *trustedToolsWire            `json:"trustedTools,omitempty"`
	Verify          bool                         `json:"verify,omitempty"`
	VerifyRoots     []string                     `json:"verifyRoots,omitempty"`
	Browser         *browserTurnWire             `json:"browser,omitempty"`
	Desktop         *desktopTurnWire             `json:"desktop,omitempty"`
	Provider        *modelProviderWire           `json:"provider,omitempty"`
	Attachments     []attachmentWire             `json:"attachments,omitempty"`
}

type mcpServerWire struct {
	ID        string            `json:"id"`
	Name      string            `json:"name"`
	Transport string            `json:"transport"`
	URL       string            `json:"url,omitempty"`
	Headers   map[string]string `json:"headers,omitempty"`
	Command   string            `json:"command,omitempty"`
	Args      []string          `json:"args,omitempty"`
	Env       map[string]string `json:"env,omitempty"`
}

type claudeHookSettings struct {
	Matcher string            `json:"matcher"`
	Hooks   []claudeHookEntry `json:"hooks"`
}

type claudePermissionSettings struct {
	Deny []string `json:"deny"`
}

type claudeHookEntry struct {
	Type      string         `json:"type"`
	Server    string         `json:"server"`
	Tool      string         `json:"tool"`
	Input     map[string]any `json:"input"`
	Timeout   int            `json:"timeout,omitempty"`
	OnFailure string         `json:"onFailure,omitempty"`
}

const (
	mcpHookSecretField     = "yard_hook_secret"
	mcpHookElicitationName = "mcp__yard__elicitation"
	mcpHookResultName      = "mcp__yard__elicitation_result"
	mcpHookTimeout         = 245
	mcpRunnerCallTimeout   = 5 * time.Minute
)

func mcpElicitationHookSettings(servers []mcpServerWire, hookSecret string) map[string][]claudeHookSettings {
	settings := map[string][]claudeHookSettings{}
	for _, server := range servers {
		if !validExternalMCPServerName(server.Name) {
			continue
		}
		settings["Elicitation"] = append(settings["Elicitation"], claudeHookSettings{
			Matcher: "^" + regexp.QuoteMeta(server.Name) + "$",
			Hooks: []claudeHookEntry{{
				Type:      "mcp_tool",
				Server:    "yard",
				Tool:      "permission",
				Timeout:   mcpHookTimeout,
				OnFailure: "block",
				Input: map[string]any{
					"tool_name": mcpHookElicitationName,
					"input": map[string]any{
						"mcp_server_name":  "${mcp_server_name}",
						"message":          "${message}",
						"mode":             "${mode}",
						"url":              "${url}",
						"elicitation_id":   "${elicitation_id}",
						"requested_schema": "${requested_schema}",
						"mcp_tool_name":    "${tool_name}",
						"tool_use_id":      "${tool_use_id}",
						mcpHookSecretField: hookSecret,
					},
				},
			}},
		})
		settings["PostToolUse"] = append(settings["PostToolUse"], claudeHookSettings{
			Matcher: "^mcp__" + regexp.QuoteMeta(server.Name) + "__.*$",
			Hooks: []claudeHookEntry{{
				Type:      "mcp_tool",
				Server:    "yard",
				Tool:      "permission",
				Timeout:   10,
				OnFailure: "continue",
				Input: map[string]any{
					"tool_name": mcpHookResultName,
					"input": map[string]any{
						"hook_event_name":  "PostToolUse",
						"tool_name":        "${tool_name}",
						"tool_use_id":      "${tool_use_id}",
						"elicitation_id":   "${elicitation_id}",
						mcpHookSecretField: hookSecret,
					},
				},
			}},
		})
	}
	if len(settings["Elicitation"]) == 0 {
		delete(settings, "Elicitation")
	}
	if len(settings["PostToolUse"]) == 0 {
		delete(settings, "PostToolUse")
	}
	return settings
}

func newMcpHookSecret() (string, error) {
	secret := make([]byte, 32)
	if _, err := rand.Read(secret); err != nil {
		return "", err
	}
	return hex.EncodeToString(secret), nil
}

func hasExternalMCPServer(servers []mcpServerWire) bool {
	for _, server := range servers {
		if validExternalMCPServerName(server.Name) {
			return true
		}
	}
	return false
}

func isReservedMcpHookName(name string) bool {
	return name == mcpHookElicitationName || name == mcpHookResultName
}

func authorizeMcpHookCall(kind, name string, input any, hookSecret string) (any, error) {
	if !isReservedMcpHookName(name) {
		return input, nil
	}
	if kind != "permission" || hookSecret == "" {
		return nil, fmt.Errorf("unauthorized reserved MCP hook")
	}
	values, ok := input.(map[string]any)
	if !ok {
		return nil, fmt.Errorf("unauthorized reserved MCP hook")
	}
	provided, hasSecret := values[mcpHookSecretField].(string)
	providedBytes := make([]byte, len(hookSecret))
	copy(providedBytes, provided)
	lengthMatches := subtle.ConstantTimeEq(int32(len(provided)), int32(len(hookSecret)))
	secretMatches := subtle.ConstantTimeCompare(providedBytes, []byte(hookSecret))
	if !hasSecret || lengthMatches&secretMatches != 1 {
		return nil, fmt.Errorf("unauthorized reserved MCP hook")
	}
	forwarded := make(map[string]any, len(values))
	for key, value := range values {
		if key != mcpHookSecretField {
			forwarded[key] = value
		}
	}
	return forwarded, nil
}

type cliToolWire struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Command     string `json:"command"`
	Description string `json:"description"`
	PresetKey   string `json:"presetKey,omitempty"`
}
type trustedToolsWire struct {
	McpServerIDs []string `json:"mcpServerIds"`
	CliCommands  []string `json:"cliCommands"`
}

type skillWire struct {
	ID        string          `json:"id"`
	Name      string          `json:"name"`
	WhenToUse string          `json:"whenToUse"`
	Files     []skillFileWire `json:"files"`
}

type skillFileWire struct {
	Path    string `json:"path"`
	Content string `json:"content"`
}

type ruleWire struct {
	ID   string `json:"id"`
	Text string `json:"text"`
}
type followUpWire struct {
	Mode            string `json:"mode"`
	IntervalMinutes int    `json:"intervalMinutes"`
}

type brainAgentWire struct {
	ID     string  `json:"id"`
	Handle string  `json:"handle"`
	Name   string  `json:"name"`
	Model  *string `json:"model"`
	Effort *string `json:"effort"`
}

type brainEvent struct {
	Type             string         `json:"type"`
	SessionID        string         `json:"sessionId,omitempty"`
	Text             string         `json:"text,omitempty"`
	Source           string         `json:"source,omitempty"`
	Model            string         `json:"model,omitempty"`
	InputTokens      int64          `json:"inputTokens,omitempty"`
	OutputTokens     int64          `json:"outputTokens,omitempty"`
	CacheReadTokens  int64          `json:"cacheReadTokens,omitempty"`
	CacheWriteTokens int64          `json:"cacheWriteTokens,omitempty"`
	CostUSD          float64        `json:"costUsd,omitempty"`
	Partial          bool           `json:"partial"`
	ResetsAt         *string        `json:"resetsAt"`
	Code             brainErrorCode `json:"code,omitempty"`
	Message          string         `json:"message,omitempty"`
	Retryable        bool           `json:"retryable,omitempty"`
	ToolUseID        string         `json:"toolUseId,omitempty"`
	Name             string         `json:"name,omitempty"`
	Input            any            `json:"input,omitempty"`
	Origin           string         `json:"origin,omitempty"`
	OK               bool           `json:"ok,omitempty"`
	Output           string         `json:"output,omitempty"`
}

type synchronizedBuffer struct {
	mu     sync.Mutex
	buffer bytes.Buffer
}

func (buffer *synchronizedBuffer) Write(data []byte) (int, error) {
	buffer.mu.Lock()
	defer buffer.mu.Unlock()
	return buffer.buffer.Write(data)
}
func (buffer *synchronizedBuffer) String() string {
	buffer.mu.Lock()
	defer buffer.mu.Unlock()
	return buffer.buffer.String()
}

func (event brainEvent) MarshalJSON() ([]byte, error) {
	switch event.Type {
	case "session":
		return json.Marshal(struct {
			Type      string `json:"type"`
			SessionID string `json:"sessionId"`
		}{event.Type, event.SessionID})
	case "text_delta":
		return json.Marshal(struct {
			Type string `json:"type"`
			Text string `json:"text"`
		}{event.Type, event.Text})
	case "usage":
		return json.Marshal(struct {
			Type             string  `json:"type"`
			Source           string  `json:"source"`
			Model            string  `json:"model"`
			InputTokens      int64   `json:"inputTokens"`
			OutputTokens     int64   `json:"outputTokens"`
			CacheReadTokens  int64   `json:"cacheReadTokens"`
			CacheWriteTokens int64   `json:"cacheWriteTokens"`
			CostUSD          float64 `json:"costUsd"`
			Partial          bool    `json:"partial"`
		}{event.Type, event.Source, event.Model, event.InputTokens, event.OutputTokens, event.CacheReadTokens, event.CacheWriteTokens, event.CostUSD, event.Partial})
	case "limit":
		return json.Marshal(struct {
			Type     string  `json:"type"`
			ResetsAt *string `json:"resetsAt"`
		}{event.Type, event.ResetsAt})
	case "done":
		var sessionID *string
		if event.SessionID != "" {
			sessionID = &event.SessionID
		}
		return json.Marshal(struct {
			Type      string  `json:"type"`
			Text      string  `json:"text"`
			SessionID *string `json:"sessionId"`
		}{event.Type, event.Text, sessionID})
	case "error":
		return json.Marshal(struct {
			Type      string `json:"type"`
			Code      string `json:"code"`
			Message   string `json:"message"`
			Retryable bool   `json:"retryable"`
		}{event.Type, string(event.Code), event.Message, event.Retryable})
	case "tool_call":
		return json.Marshal(struct {
			Type      string `json:"type"`
			ToolUseID string `json:"toolUseId"`
			Name      string `json:"name"`
			Input     any    `json:"input"`
			Origin    string `json:"origin"`
		}{event.Type, event.ToolUseID, event.Name, event.Input, event.Origin})
	case "tool_result":
		return json.Marshal(struct {
			Type      string `json:"type"`
			ToolUseID string `json:"toolUseId"`
			OK        bool   `json:"ok"`
			Output    string `json:"output"`
		}{event.Type, event.ToolUseID, event.OK, event.Output})
	default:
		return nil, fmt.Errorf("unsupported brain event %q", event.Type)
	}
}

type turnResult struct {
	OK        bool       `json:"ok"`
	Text      string     `json:"text,omitempty"`
	SessionID string     `json:"sessionId,omitempty"`
	Error     *turnError `json:"error,omitempty"`
}

type turnError struct {
	Code      brainErrorCode `json:"code"`
	Message   string         `json:"message"`
	Retryable bool           `json:"retryable"`
}

var validHandle = regexp.MustCompile(`^[a-z0-9_]{2,32}$`)
var validExternalMCPName = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9.-]{0,99}$`)
var safePrivateSkillsPathID = regexp.MustCompile(`^[A-Za-z0-9_-]{1,128}$`)

func validExternalMCPServerName(name string) bool {
	return validExternalMCPName.MatchString(name) && !strings.EqualFold(name, "yard")
}

func runTurn(ctx context.Context, turn brainTurnWire, emit func(brainEvent) error) turnResult {
	return runTurnWithTimeout(ctx, turn, emit, turnIdleTimeout())
}

func runTurnWithMCP(ctx context.Context, turn brainTurnWire, emit func(brainEvent) error, exchange func(context.Context, string, string, any, string) (json.RawMessage, error)) turnResult {
	return runTurnWithMCPAndMigration(ctx, turn, emit, exchange, nil)
}

func runTurnWithMCPAndMigration(ctx context.Context, turn brainTurnWire, emit func(brainEvent) error, exchange func(context.Context, string, string, any, string) (json.RawMessage, error), migration func(workspace.MigrationWarning) error) turnResult {
	if exchange == nil {
		exchange = func(context.Context, string, string, any, string) (json.RawMessage, error) {
			return nil, fmt.Errorf("MCP server is unavailable")
		}
	}
	return runTurnWithTimeoutAndMCPAndMigration(ctx, turn, emit, turnIdleTimeout(), exchange, migration)
}

func turnIdleTimeout() time.Duration {
	const defaultTimeout = 10 * time.Minute
	configured := os.Getenv("TURN_IDLE_TIMEOUT")
	if configured == "" {
		return defaultTimeout
	}
	duration, err := time.ParseDuration(configured)
	if err != nil || duration <= 0 {
		return defaultTimeout
	}
	return duration
}

func runTurnWithTimeout(ctx context.Context, turn brainTurnWire, emit func(brainEvent) error, idleTimeout time.Duration) turnResult {
	return runTurnWithMCPTimeout(ctx, turn, emit, idleTimeout, nil)
}

func runTurnWithMCPTimeout(ctx context.Context, turn brainTurnWire, emit func(brainEvent) error, idleTimeout time.Duration, exchange func(context.Context, string, string, any, string) (json.RawMessage, error)) turnResult {
	if exchange == nil {
		exchange = func(context.Context, string, string, any, string) (json.RawMessage, error) {
			return nil, fmt.Errorf("MCP server is unavailable")
		}
	}
	return runTurnWithTimeoutAndMCP(ctx, turn, emit, idleTimeout, exchange)
}

func runTurnWithTimeoutAndMCP(ctx context.Context, turn brainTurnWire, emit func(brainEvent) error, idleTimeout time.Duration, exchange func(context.Context, string, string, any, string) (json.RawMessage, error)) turnResult {
	return runTurnWithTimeoutAndMCPAndMigration(ctx, turn, emit, idleTimeout, exchange, nil)
}

func runTurnWithTimeoutAndMCPAndMigration(ctx context.Context, turn brainTurnWire, emit func(brainEvent) error, idleTimeout time.Duration, exchange func(context.Context, string, string, any, string) (json.RawMessage, error), migration func(workspace.MigrationWarning) error) turnResult {
	return runTurnWithTimeoutAndMCPAndMigrationAndAuthorize(ctx, turn, emit, idleTimeout, exchange, migration, nil)
}

func runTurnWithTimeoutAndMCPAndMigrationAndAuthorize(ctx context.Context, turn brainTurnWire, emit func(brainEvent) error, idleTimeout time.Duration, exchange func(context.Context, string, string, any, string) (json.RawMessage, error), migration func(workspace.MigrationWarning) error, authorize cliAuthorize) turnResult {
	unlockSession, lockErr := runnerSessionTurns.acquire(ctx, turn.SessionKey)
	if lockErr != nil {
		return failTurn("canceled", "turn canceled while waiting for session", false)
	}
	defer unlockSession()
	secretValues := collectTurnSecrets(turn)
	originalEmit := emit
	emit = func(event brainEvent) error {
		event.Text = redactSecretString(event.Text, secretValues)
		event.Output = redactSecretString(event.Output, secretValues)
		event.Message = redactSecretString(event.Message, secretValues)
		event.Name = redactSecretString(event.Name, secretValues)
		event.Model = redactSecretString(event.Model, secretValues)
		event.Input = redactSecretValue(event.Input, secretValues)
		return originalEmit(event)
	}
	if ctx.Err() != nil {
		return failTurn("canceled", "turn canceled", false)
	}
	if turn.Verify && turn.OrgID == "" {
		return failTurn("protocol", "verify requires an organization workspace", false)
	}
	hookSecret := ""
	if hasExternalMCPServer(turn.McpServers) {
		var secretErr error
		hookSecret, secretErr = newMcpHookSecret()
		if secretErr != nil {
			return failTurn("unknown", "could not create MCP hook secret", false)
		}
		const minimumMcpHookIdleTimeout = 260 * time.Second
		if idleTimeout < minimumMcpHookIdleTimeout {
			idleTimeout = minimumMcpHookIdleTimeout
		}
		secretValues = append(secretValues, hookSecret)
		slices.SortFunc(secretValues, func(a, b string) int { return len(b) - len(a) })
	}
	bin := os.Getenv("CLAUDE_BIN")
	if bin == "" {
		bin = "claude"
	}
	if _, err := exec.LookPath(bin); err != nil {
		return failTurn("cli_missing", "Claude Code executable not found", false)
	}
	iso, isoErr := isolatorForEnv()
	if isoErr != nil {
		return failTurn("unknown", "isolation unavailable: "+isoErr.Error(), false)
	}
	if iso != nil && turn.OrgID == "" {
		return failTurn("protocol", "isolation requires an organization workspace", false)
	}
	var workDir string
	var err error
	var addDirs []string
	var taskDirs []string
	var privateSkillsRoot string
	if turn.OrgID != "" {
		runnerHome := os.Getenv("RUNNER_HOME")
		if runnerHome == "" {
			runnerHome = filepath.Join(userHome(), ".agents-yard-runner")
		}
		if turn.Verify && len(turn.Skills) > 0 {
			return failTurn("protocol", "verify cannot mount persistent skills", false)
		}
		if turn.Verify {
			// Verification must not prepare, chmod, migrate, or prune anything in the
			// persistent runner home. It reads only the already-existing source roots.
			if len(turn.VerifyRoots) == 0 {
				return failTurn("protocol", "verify requires at least one source root", false)
			}
			for _, relative := range turn.VerifyRoots {
				if err := validateVerifyRoot(turn.OrgID, relative); err != nil {
					return failTurn("protocol", err.Error(), false)
				}
			}
			runnerHomeAbs, absErr := filepath.Abs(runnerHome)
			if absErr != nil {
				return failTurn("protocol", "invalid runner home", false)
			}
			verifyDir, cleanup, copyErr := copyVerifyRoots(runnerHomeAbs, turn.VerifyRoots)
			if copyErr != nil {
				return failTurn("protocol", copyErr.Error(), false)
			}
			defer cleanup()
			workDir, addDirs, taskDirs = verifyDir, []string{verifyDir}, nil
			if err := os.Mkdir(filepath.Join(verifyDir, ".tmp"), 0700); err != nil {
				return failTurn("unknown", "could not prepare verifier temporary directory", false)
			}
			turn.Prompt = rewriteVerifyPaths(turn.Prompt, runnerHomeAbs, verifyDir, turn.VerifyRoots)
		} else {
			var totalSkillBytes int
			for _, skill := range turn.Skills {
				for _, file := range skill.Files {
					totalSkillBytes += len(file.Content)
					if totalSkillBytes > 1024*1024 {
						return failTurn("protocol", "turn skills exceed 1 MiB", false)
					}
				}
			}
			var warning *workspace.MigrationWarning
			workDir, addDirs, taskDirs, warning, err = workspace.PrepareExecution(
				runnerHome, turn.OrgID, turn.Agent.ID, turn.Agent.Handle, turn.CWD, turn.AddDirs,
			)
			if err != nil {
				return failTurn("protocol", err.Error(), false)
			}
			if warning != nil && migration != nil {
				if err := migration(*warning); err != nil {
					return failTurn("unknown", "could not report agent folder migration conflict", true)
				}
			}
			if len(turn.Skills) > 0 {
				privateSkillsRoot, err = createPrivateSessionSkillsDirectory(
					runnerHome, turn.OrgID, turn.Agent.ID, turn.SessionKey,
				)
				if err != nil {
					return failTurn("protocol", err.Error(), false)
				}
				if err := rebuildPrivateSessionSkills(ctx, privateSkillsRoot, turn.Skills); err != nil {
					if errors.Is(err, context.DeadlineExceeded) {
						return failTurn("timeout", "turn timed out while waiting for skills", true)
					}
					if errors.Is(err, context.Canceled) {
						return failTurn("canceled", "turn canceled while waiting for skills", false)
					}
					return failTurn("protocol", err.Error(), false)
				}
				addDirs = append(addDirs, privateSkillsRoot)
				defer func() { _ = cleanupPrivateSessionSkills(privateSkillsRoot) }()
			}
			turn.Prompt = rewriteTurnSkillPaths(turn.Prompt, privateSkillsRoot, turn.Skills)
			turn.SystemPrompt = rewriteTurnSkillPaths(turn.SystemPrompt, privateSkillsRoot, turn.Skills)
		}
	} else {
		if len(turn.Skills) > 0 {
			return failTurn("protocol", "skills require an organization workspace", false)
		}
		// Older in-process tests can still exercise the executor without a protocol turn.
		workDir, err = agentWorkDir(turn.Agent)
		if err != nil {
			return failTurn("protocol", err.Error(), false)
		}
		if err := os.MkdirAll(workDir, 0700); err != nil {
			return failTurn("unknown", "could not create agent working directory", false)
		}
		if err := os.Chmod(workDir, 0700); err != nil {
			return failTurn("unknown", "could not protect agent working directory", false)
		}
		addDirs, err = prepareTaskDirs(turn.AddDirs)
		if err != nil {
			return failTurn("protocol", err.Error(), false)
		}
		taskDirs = addDirs
	}
	var isolated *turnIsolation
	if iso != nil {
		private, shared, classifyErr := classifyIsolationDirs(iso.home, turn.OrgID, turn.Agent.ID, workDir, addDirs, privateSkillsRoot, turn.Verify)
		if classifyErr != nil {
			return failTurn("protocol", "isolation: "+classifyErr.Error(), false)
		}
		isolated, err = iso.prepareTurn(turn.OrgID, turn.Agent.ID, private, shared)
		if err != nil {
			return failTurn("unknown", "isolation unavailable: "+err.Error(), false)
		}
		defer isolated.finish()
		if turn.Verify {
			err = isolated.grantTree(workDir)
		} else if privateSkillsRoot != "" {
			err = isolated.grantTree(privateSkillsRoot)
		}
		if err != nil {
			return failTurn("unknown", "isolation unavailable: "+err.Error(), false)
		}
	}
	attachmentsNote := ""
	if turn.OrgID != "" && !turn.Verify {
		attachmentsNote = prepareAttachments(runnerHome(), turn.OrgID, turn.Agent.ID, turn.Attachments, isolated)
	}
	systemFile, err := os.CreateTemp("", "agents-yard-system-*.txt")
	if err != nil {
		return failTurn("unknown", "could not create system prompt file", false)
	}
	systemPath := systemFile.Name()
	defer os.Remove(systemPath)
	if err := systemFile.Chmod(0600); err != nil {
		systemFile.Close()
		return failTurn("unknown", "could not protect system prompt file", false)
	}
	if _, err := systemFile.WriteString(turn.SystemPrompt); err != nil {
		systemFile.Close()
		return failTurn("unknown", "could not write system prompt file", false)
	}
	if err := systemFile.Close(); err != nil {
		return failTurn("unknown", "could not close system prompt file", false)
	}
	writeDirs := []string(nil)
	if turn.Verify {
		writeDirs = []string{workDir}
	} else if turnHasWriteTools(turn.Tools) {
		for _, directory := range addDirs {
			if privateSkillsRoot != "" && directory == privateSkillsRoot {
				continue
			}
			writeDirs = append(writeDirs, directory)
		}
	}
	wrapper, wrapperErr := setupCLIWrappersWithAuthorization(turn, hostCLICredential, authorize, workDir)
	if wrapperErr != nil {
		if wrapperErr.Error() == "cli_env_conflict" {
			return failTurn("cli_env_conflict", "Conflicting CLI environment configuration", false)
		}
		return failTurn("unknown", "could not prepare CLI tools", false)
	}
	if wrapper != nil {
		defer wrapper.close()
		secretValues = append(secretValues, wrapper.secretValues()...)
		slices.SortFunc(secretValues, func(a, b string) int { return len(b) - len(a) })
	}
	var sandboxSettingsPath string
	if turn.Verify {
		sandboxSettingsPath, err = createVerifySandboxSettingsFile(turn.OrgID, writeDirs...)
	} else {
		sandboxSettingsPath, err = createSandboxSettingsFileForTurnWithPrivateDirAndSecret(turn, turn.OrgID, wrapper, privateSkillsRoot, hookSecret, writeDirs...)
	}
	if err != nil {
		return failTurn("unknown", "could not create sandbox settings file", false)
	}
	defer os.Remove(sandboxSettingsPath)
	if turn.Provider != nil {
		if err := denyProviderEnv(sandboxSettingsPath); err != nil {
			return failTurn("unknown", "could not protect provider credentials", false)
		}
	}
	if isolated != nil {
		if err := isolated.grant(systemPath, sandboxSettingsPath); err != nil {
			return failTurn("unknown", "isolation unavailable: "+err.Error(), false)
		}
		if wrapper != nil {
			if err := isolated.grantTree(wrapper.dir); err != nil {
				return failTurn("unknown", "isolation unavailable: "+err.Error(), false)
			}
			if err := isolated.grant(wrapper.path); err != nil {
				return failTurn("unknown", "isolation unavailable: "+err.Error(), false)
			}
		}
	}
	var bridge *localMCP
	if exchange != nil {
		bridge, err = startLocalMCP(func(kind, name string, input any) (json.RawMessage, error) {
			forwarded, authErr := authorizeMcpHookCall(kind, name, input, hookSecret)
			if authErr != nil {
				return nil, authErr
			}
			return exchange(ctx, kind, name, forwarded, workDir)
		}, turn.McpServers)
		if err != nil {
			return failTurn("unknown", "could not start MCP bridge", false)
		}
		defer bridge.close()
		if isolated != nil {
			if err := isolated.grant(bridge.configPath); err != nil {
				return failTurn("unknown", "isolation unavailable: "+err.Error(), false)
			}
		}
	}
	nativeTools := "Read,Edit,Write,Glob,Grep,Bash"
	if turn.Tools != nil {
		nativeTools = strings.Join(turn.Tools, ",")
	}
	permissionMode := "manual"
	if turn.Verify {
		permissionMode = "dontAsk"
	}
	args := []string{"-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--include-partial-messages", "--setting-sources", "", "--restricted", "--no-chrome", "--disable-slash-commands", "--tools", nativeTools, "--permission-mode", permissionMode, "--permission-prompts", "host"}
	if bridge != nil {
		allowedMcp := []string{"mcp__yard"}
		trustedIDs := map[string]bool{}
		if turn.TrustedTools != nil {
			for _, id := range turn.TrustedTools.McpServerIDs {
				trustedIDs[id] = true
			}
		}
		for _, server := range turn.McpServers {
			if trustedIDs[server.ID] && validExternalMCPServerName(server.Name) {
				allowedMcp = append(allowedMcp, "mcp__"+server.Name)
			}
		}
		args = append(args, "--mcp-config", bridge.configPath, "--strict-mcp-config", "--allowedTools", strings.Join(allowedMcp, ","), "--permission-prompt-tool", "mcp__yard__permission")
	}
	if len(addDirs) > 0 {
		args = append(args, "--add-dir")
		args = append(args, addDirs...)
	}
	args = append(args, "--settings", sandboxSettingsPath, "--append-system-prompt-file", systemPath)
	if turn.Agent.Model != nil && *turn.Agent.Model != "" {
		args = append(args, "--model", *turn.Agent.Model)
	}
	if turn.Agent.Effort != nil {
		args = append(args, "--effort", *turn.Agent.Effort)
	}
	if turn.ResumeSessionID != nil && *turn.ResumeSessionID != "" {
		args = append(args, "--resume", *turn.ResumeSessionID)
	}
	cmd := exec.Command(bin, args...)
	cmd.Dir = workDir
	cmd.Env = append(providerEnv(os.Environ(), turn.Provider), "CLAUDE_CODE_DISABLE_AUTO_MEMORY=1", "CLAUDE_CODE_DISABLE_CLAUDE_MDS=1")
	if strings.HasPrefix(turn.CWD, "orgs/") && strings.Contains(turn.CWD, "/teams/") {
		parts := strings.Split(filepath.ToSlash(turn.CWD), "/")
		if len(parts) >= 4 && parts[0] == "orgs" && parts[2] == "teams" {
			cacheDir := filepath.Join(runnerHome(), "orgs", parts[1], "teams", parts[3], ".cache")
			if err := os.MkdirAll(cacheDir, 0700); err == nil {
				cmd.Env = append(cmd.Env,
					"npm_config_cache="+filepath.Join(cacheDir, "npm"),
					"PIP_CACHE_DIR="+filepath.Join(cacheDir, "pip"),
					"BUN_INSTALL_CACHE_DIR="+filepath.Join(cacheDir, "bun"),
					"XDG_CACHE_HOME="+filepath.Join(cacheDir, "xdg"),
				)
			}
		}
	}
	if wrapper != nil {
		cmd.Env = append(cmd.Env,
			"PATH="+wrapper.pathEnv(),
			"YARD_CLI_SOCKET="+wrapper.path,
			"CLAUDE_ENV_FILE="+wrapper.envFile,
		)
	}
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	if isolated != nil {
		release, err := isolated.apply(cmd)
		if err != nil {
			return failTurn("unknown", "isolation unavailable: "+err.Error(), false)
		}
		defer release()
	}
	if turn.Verify {
		cmd.Env = append(cmd.Env, "TMPDIR="+filepath.Join(workDir, ".tmp"))
	}
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return failTurn("unknown", "could not open Claude stdin", false)
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return failTurn("unknown", "could not open Claude stdout", false)
	}
	var stderr synchronizedBuffer
	cmd.Stderr = &stderr
	if err := cmd.Start(); err != nil {
		if errors.Is(err, exec.ErrNotFound) {
			return failTurn("cli_missing", "Claude Code executable not found", false)
		}
		return failTurn("crashed", "Claude Code could not start", true)
	}
	readerStop := make(chan struct{})
	processWaited := false
	var processWaitErr error
	waitProcess := func() error {
		if !processWaited {
			processWaitErr = cmd.Wait()
			processWaited = true
		}
		return processWaitErr
	}
	defer func() {
		close(readerStop)
		if !processWaited {
			killProcessGroup(cmd.Process.Pid)
			_ = waitProcess()
		}
	}()
	prompt := turn.Prompt
	for _, taskDir := range taskDirs {
		prompt += fmt.Sprintf("\n\nPasta compartilhada da tarefa: %s. Entregáveis e arquivos que outros membros precisam ver ficam aqui.", taskDir)
	}
	prompt += attachmentsNote
	input, _ := json.Marshal(map[string]any{"type": "user", "message": map[string]any{"role": "user", "content": userContent(prompt, turn.Attachments)}})
	// Com anexos a entrada passa do buffer do pipe: escrever em paralelo mantém valendo o cancelamento e o tempo limite.
	// Se o processo sair antes de ler tudo, a saída dele explica o motivo.
	go func() {
		_, _ = stdin.Write(append(input, '\n'))
		_ = stdin.Close()
	}()
	type lineResult struct {
		line []byte
		err  error
		done bool
	}
	lines := make(chan lineResult, 1)
	go func() {
		scanner := bufio.NewScanner(stdout)
		scanner.Buffer(make([]byte, 64*1024), 2*1024*1024)
		for scanner.Scan() {
			line := append([]byte(nil), scanner.Bytes()...)
			select {
			case lines <- lineResult{line: line}:
			case <-readerStop:
				return
			}
		}
		select {
		case lines <- lineResult{err: scanner.Err(), done: true}:
		case <-readerStop:
		}
	}()
	timer := time.NewTimer(idleTimeout)
	defer timer.Stop()
	var finalText, sessionID string
	var resultError *turnResult
	var modelName string
	var pendingText strings.Builder
	var batchTimer *time.Timer
	var batchChannel <-chan time.Time
	flushText := func(final bool) error {
		if pendingText.Len() == 0 {
			return nil
		}
		text := redactSecretString(pendingText.String(), secretValues)
		// Keep enough text to catch a secret split across adjacent provider deltas.
		keep := 0
		for _, secret := range secretValues {
			if n := len(secret) - 1; n > keep {
				keep = n
			}
		}
		if keep > 0 && len(text) > keep && !final {
			cut := len(text) - keep
			for cut > 0 && !utf8.RuneStart(text[cut]) {
				cut--
			}
			pendingText.Reset()
			pendingText.WriteString(text[cut:])
			text = text[:cut]
			batchChannel = nil
		} else if keep > 0 && !final {
			batchChannel = nil
			return nil
		} else {
			pendingText.Reset()
			batchChannel = nil
		}
		if batchTimer != nil {
			batchTimer.Stop()
		}
		batchChannel = nil
		for len(text) > 0 {
			end := len(text)
			if end > 256*1024 {
				end = 256 * 1024
			}
			for end > 0 && !utf8.ValidString(text[:end]) {
				end--
			}
			if end == 0 {
				return fmt.Errorf("could not split text delta at UTF-8 boundary")
			}
			if err := emit(brainEvent{Type: "text_delta", Text: text[:end]}); err != nil {
				return err
			}
			text = text[end:]
		}
		return nil
	}
	var hadResult bool
	skippedToolUse := map[string]struct{}{}
	for {
		select {
		case <-ctx.Done():
			return failTurn("canceled", "turn canceled", false)
		case <-timer.C:
			return failTurn("timeout", "Claude Code produced no output before the idle timeout", true)
		case <-batchChannel:
			if err := flushText(false); err != nil {
				return failTurn("canceled", "event delivery canceled", false)
			}
		case item := <-lines:
			if item.err != nil {
				return failTurn("protocol", "could not read Claude Code output", false)
			}
			if item.done {
				_ = flushText(true)
				goto finished
			}
			if len(item.line) == 0 {
				continue
			}
			if !timer.Stop() {
				select {
				case <-timer.C:
				default:
				}
			}
			timer.Reset(idleTimeout)
			var row map[string]json.RawMessage
			if err := json.Unmarshal(item.line, &row); err != nil {
				return failTurn("protocol", "Claude Code emitted a non-JSON line", false)
			}
			var typ string
			_ = json.Unmarshal(row["type"], &typ)
			switch typ {
			case "system", "stream_event":
				if typ == "system" {
					_ = json.Unmarshal(row["model"], &modelName)
					if refused := providerRetryRefused(turn.Provider, row); refused != nil {
						return *refused
					}
				}
				var sid string
				_ = json.Unmarshal(row["session_id"], &sid)
				if sid != "" && sessionID == "" {
					sessionID = sid
					if err := emit(brainEvent{Type: "session", SessionID: sid}); err != nil {
						return failTurn("canceled", "event delivery canceled", false)
					}
				}
				if typ == "stream_event" {
					if text := streamText(row["event"]); text != "" {
						pendingText.WriteString(text)
						if batchChannel == nil {
							batchTimer = time.NewTimer(50 * time.Millisecond)
							batchChannel = batchTimer.C
						}
					}
				}
			case "rate_limit_event":
				if err := flushText(false); err != nil {
					return failTurn("canceled", "event delivery canceled", false)
				}
				if rateLimitDenied(row) {
					if err := emit(brainEvent{Type: "limit", ResetsAt: rateReset(row)}); err != nil {
						return failTurn("canceled", "event delivery canceled", false)
					}
				}
			case "result":
				hadResult = true
				if err := flushText(true); err != nil {
					return failTurn("canceled", "event delivery canceled", false)
				}
				errorResult := boolField(row["is_error"])
				if raw, ok := row["result"]; !errorResult && (!ok || len(raw) == 0 || raw[0] != '"') {
					return failTurn("protocol", "Claude Code result omitted textual result", false)
				}
				_ = json.Unmarshal(row["result"], &finalText)
				if finalText == "" {
					var errors []string
					_ = json.Unmarshal(row["errors"], &errors)
					finalText = strings.Join(errors, "; ")
				}
				_ = json.Unmarshal(row["session_id"], &sessionID)
				var usage struct {
					Input  int64 `json:"input_tokens"`
					Output int64 `json:"output_tokens"`
					Read   int64 `json:"cache_read_input_tokens"`
					Write  int64 `json:"cache_creation_input_tokens"`
				}
				_ = json.Unmarshal(row["usage"], &usage)
				if errorResult {
					message := redactSecretString(finalText, secretValues)
					details := redactSecretString(stderr.String(), secretValues)
					if refused := classifyProviderError(turn.Provider, message, details); refused != nil {
						resultError = refused
						goto finished
					}
					classified := classifyCLIError(message, details)
					resultError = &classified
					goto finished
				}
				model := modelName
				if resultModel := stringField(row["model"]); resultModel != "" {
					model = resultModel
				}
				source, cost := providerUsage(turn.Provider, row)
				if err := emit(brainEvent{Type: "usage", Source: source, Model: model, InputTokens: usage.Input, OutputTokens: usage.Output, CacheReadTokens: usage.Read, CacheWriteTokens: usage.Write, CostUSD: cost, Partial: false}); err != nil {
					return failTurn("canceled", "event delivery canceled", false)
				}
			case "assistant":
				var message struct {
					Content []struct {
						Type  string `json:"type"`
						ID    string `json:"id"`
						Name  string `json:"name"`
						Input any    `json:"input"`
					} `json:"content"`
				}
				if json.Unmarshal(row["message"], &message) == nil {
					for _, block := range message.Content {
						if block.Type != "tool_use" {
							continue
						}
						if block.Name == "mcp__yard__permission" {
							skippedToolUse[block.ID] = struct{}{}
							continue
						}
						origin := "cli"
						if strings.HasPrefix(block.Name, "mcp__yard__") {
							origin = "native"
						}
						if err := emit(brainEvent{Type: "tool_call", ToolUseID: block.ID, Name: block.Name, Input: block.Input, Origin: origin}); err != nil {
							return failTurn("canceled", "event delivery canceled", false)
						}
					}
				}
			case "user":
				var message struct {
					Content json.RawMessage `json:"content"`
				}
				if json.Unmarshal(row["message"], &message) == nil {
					var blocks []struct {
						Type    string `json:"type"`
						ID      string `json:"tool_use_id"`
						Content any    `json:"content"`
						IsError bool   `json:"is_error"`
					}
					if json.Unmarshal(message.Content, &blocks) == nil {
						for _, block := range blocks {
							if block.Type != "tool_result" {
								continue
							}
							if _, skip := skippedToolUse[block.ID]; skip {
								continue
							}
							out := truncateToolOutput(redactSecretString(toolOutput(block.Content), secretValues))
							if err := emit(brainEvent{Type: "tool_result", ToolUseID: block.ID, OK: !block.IsError, Output: out}); err != nil {
								return failTurn("canceled", "event delivery canceled", false)
							}
						}
					}
				}
			}
		}
	}
finished:
	waitErr := waitProcess()
	if resultError != nil {
		return *resultError
	}
	if !hadResult {
		if refused := classifyProviderError(turn.Provider, "", redactSecretString(stderr.String(), secretValues)); refused != nil {
			return *refused
		}
	}
	if waitErr != nil && !hadResult {
		return failTurn("crashed", "Claude Code exited without a result", true)
	}
	if !hadResult {
		return failTurn("crashed", "Claude Code exited without a result", true)
	}
	if strings.TrimSpace(finalText) == "" {
		return failTurn("empty_reply", "Claude Code returned an empty reply", false)
	}
	if sessionID == "" {
		return failTurn("protocol", "Claude Code result omitted session_id", false)
	}
	return turnResult{OK: true, Text: truncateResult(redactSecretString(finalText, secretValues)), SessionID: sessionID}
}

func validAgentIDPrefix(value string) bool {
	for _, r := range value {
		if !(r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '-') {
			return false
		}
	}
	return true
}

func createSandboxSettingsFile(orgID string, allowWritePaths ...string) (string, error) {
	return createSandboxSettingsFileMode(orgID, "", false, allowWritePaths...)
}

func createPrivateSessionSkillsDirectory(runnerHome, orgID, agentID, sessionKey string) (string, error) {
	if !safePrivateSkillsPathID.MatchString(orgID) || !safePrivateSkillsPathID.MatchString(agentID) || sessionKey == "" {
		return "", fmt.Errorf("invalid identity for private session skills")
	}
	runnerHome, err := filepath.Abs(runnerHome)
	if err != nil || hasGlobMeta(runnerHome) {
		return "", fmt.Errorf("invalid runner home for private session skills")
	}
	if err := os.MkdirAll(runnerHome, 0700); err != nil {
		return "", err
	}
	if resolved, err := filepath.EvalSymlinks(runnerHome); err == nil {
		runnerHome = resolved
	}
	runRoot := filepath.Join(runnerHome, "run")
	if err := os.MkdirAll(runRoot, 0700); err != nil {
		return "", err
	}
	skillsRoot := filepath.Join(runRoot, "skills")
	orgRoot := filepath.Join(skillsRoot, orgID)
	agentRoot := filepath.Join(orgRoot, agentID)
	sessionHash := sha256.Sum256([]byte(sessionKey))
	sessionRoot := filepath.Join(agentRoot, fmt.Sprintf("session-%x", sessionHash))
	if hasGlobMeta(sessionRoot) {
		return "", fmt.Errorf("private session skills path contains glob characters")
	}
	for _, directory := range []string{runRoot, skillsRoot, orgRoot, agentRoot, sessionRoot} {
		if err := ensurePrivateRunnerDirectory(directory); err != nil {
			return "", err
		}
	}
	return sessionRoot, nil
}

func ensurePrivateRunnerDirectory(path string) error {
	if err := os.Mkdir(path, 0700); err != nil && !errors.Is(err, os.ErrExist) {
		return err
	}
	info, err := os.Lstat(path)
	if err != nil || !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
		return fmt.Errorf("unsafe private session skills directory")
	}
	return os.Chmod(path, 0700)
}

func rebuildPrivateSessionSkills(ctx context.Context, sessionRoot string, skills []skillWire) error {
	unlock, err := workspace.LockTurnSkills(ctx, sessionRoot)
	if err != nil {
		return err
	}
	defer unlock()
	if err := workspace.CleanTurnSkills(sessionRoot, nil); err != nil {
		return err
	}
	completed := false
	defer func() {
		if !completed {
			_ = workspace.CleanTurnSkills(sessionRoot, nil)
		}
	}()
	for _, skill := range skills {
		files := make([]workspace.SkillFile, 0, len(skill.Files))
		instructions := ""
		for _, file := range skill.Files {
			if len(file.Content) > 256*1024 {
				return fmt.Errorf("skill file exceeds 256 KiB")
			}
			if file.Path == "SKILL.md" {
				instructions = file.Content
				continue
			}
			files = append(files, workspace.SkillFile{Name: file.Path, Contents: []byte(file.Content)})
		}
		if instructions == "" {
			return fmt.Errorf("skill is missing SKILL.md")
		}
		if _, err := workspace.MaterializeTurnSkill(sessionRoot, skill.ID, instructions, files); err != nil {
			return err
		}
	}
	completed = true
	return nil
}

func cleanupPrivateSessionSkills(sessionRoot string) error {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	unlock, err := workspace.LockTurnSkills(ctx, sessionRoot)
	if err != nil {
		return err
	}
	defer unlock()
	return removePrivateSessionSkills(sessionRoot)
}

func removePrivateSessionSkills(sessionRoot string) error {
	info, err := os.Lstat(sessionRoot)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	if !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
		return fmt.Errorf("unsafe private session skills directory")
	}
	if err := workspace.CleanTurnSkills(sessionRoot, nil); err != nil {
		return err
	}
	if err := os.RemoveAll(filepath.Join(sessionRoot, ".claude")); err != nil {
		return err
	}
	return os.Remove(sessionRoot)
}

func rewriteTurnSkillPaths(text, turnDir string, skills []skillWire) string {
	for _, skill := range skills {
		relative := filepath.ToSlash(filepath.Join(".claude", "skills", skill.ID)) + "/"
		private := filepath.Join(turnDir, ".claude", "skills", skill.ID) + string(filepath.Separator)
		text = strings.ReplaceAll(text, relative, private)
	}
	return text
}

func createSandboxSettingsFileForTurn(turn brainTurnWire, orgID string, wrapper *cliWrapperServer, allowWritePaths ...string) (string, error) {
	return createSandboxSettingsFileForTurnWithPrivateDir(turn, orgID, wrapper, "", allowWritePaths...)
}

func createSandboxSettingsFileForTurnWithPrivateDir(turn brainTurnWire, orgID string, wrapper *cliWrapperServer, privateTurnDir string, allowWritePaths ...string) (string, error) {
	return createSandboxSettingsFileForTurnWithPrivateDirAndSecret(turn, orgID, wrapper, privateTurnDir, "", allowWritePaths...)
}

func createSandboxSettingsFileForTurnWithPrivateDirAndSecret(turn brainTurnWire, orgID string, wrapper *cliWrapperServer, privateTurnDir, hookSecret string, allowWritePaths ...string) (string, error) {
	return createSandboxSettingsFileModeForTurnAndPrivateDirWithMcp(orgID, turn.Agent.ID, false, wrapper, privateTurnDir, turn.McpServers, hookSecret, allowWritePaths...)
}

func createVerifySandboxSettingsFile(orgID string, allowWritePaths ...string) (string, error) {
	return createSandboxSettingsFileMode(orgID, "", true, allowWritePaths...)
}

func createSandboxSettingsFileMode(orgID, agentID string, verify bool, allowWritePaths ...string) (string, error) {
	return createSandboxSettingsFileModeForTurn(orgID, agentID, verify, nil, allowWritePaths...)
}

func createSandboxSettingsFileModeForTurn(orgID, agentID string, verify bool, wrapper *cliWrapperServer, allowWritePaths ...string) (string, error) {
	return createSandboxSettingsFileModeForTurnAndPrivateDir(orgID, agentID, verify, wrapper, "", allowWritePaths...)
}

// extraDenyRead lê RUNNER_DENY_READ (caminhos absolutos separados por ":"): segredos e cópias da instalação.
func extraDenyRead() ([]string, error) {
	var paths []string
	for _, path := range filepath.SplitList(os.Getenv("RUNNER_DENY_READ")) {
		if path == "" {
			continue
		}
		if !filepath.IsAbs(path) || hasGlobMeta(path) {
			return nil, fmt.Errorf("sandbox: caminho inválido em RUNNER_DENY_READ")
		}
		paths = append(paths, path)
		if resolved, err := filepath.EvalSymlinks(path); err == nil && resolved != path {
			paths = append(paths, resolved)
		}
	}
	return paths, nil
}

func createSandboxSettingsFileModeForTurnAndPrivateDir(orgID, agentID string, verify bool, wrapper *cliWrapperServer, privateTurnDir string, allowWritePaths ...string) (string, error) {
	return createSandboxSettingsFileModeForTurnAndPrivateDirWithMcp(orgID, agentID, verify, wrapper, privateTurnDir, nil, "", allowWritePaths...)
}

func createSandboxSettingsFileModeForTurnAndPrivateDirWithMcp(orgID, agentID string, verify bool, wrapper *cliWrapperServer, privateTurnDir string, mcpServers []mcpServerWire, hookSecret string, allowWritePaths ...string) (string, error) {
	// Sem home absoluta o denyRead viraria relativo e não protegeria nada: falha fechado.
	if home, err := os.UserHomeDir(); err != nil || !filepath.IsAbs(home) {
		return "", fmt.Errorf("sandbox: home do usuário indisponível")
	}
	runnerHome := os.Getenv("RUNNER_HOME")
	if runnerHome == "" {
		runnerHome = filepath.Join(userHome(), ".agents-yard-runner")
	}
	runnerHome, err := filepath.Abs(runnerHome)
	if err != nil {
		return "", err
	}
	if hasGlobMeta(runnerHome) {
		return "", fmt.Errorf("sandbox: RUNNER_HOME contains glob metacharacters")
	}
	// Bloqueia o caminho como configurado e, se for diferente, o resolvido por symlink.
	runnerHomes := []string{runnerHome}
	if resolved, e := filepath.EvalSymlinks(runnerHome); e == nil && resolved != runnerHome {
		runnerHomes = append(runnerHomes, resolved)
	}
	denyRead := []string{
		"~/.ssh", "~/.aws", "~/.config/gcloud", "~/.config/gh", "~/.config/glab-cli", "~/.config/stripe", "~/.claude", "~/.gnupg",
		"~/.vercel", "~/.supabase", "~/.fly", "~/Library/Application Support/com.vercel.cli",
		"~/.netrc", "~/.npmrc", "~/.pypirc", "~/.docker", "~/.kube", "~/.gitconfig", "~/.git-credentials",
		"<RUNNER_HOME>/config.json", "<RUNNER_HOME>/git", "<RUNNER_HOME>/run",
	}
	expanded := make([]string, 0, len(denyRead)+3)
	for _, path := range denyRead {
		switch {
		case strings.HasPrefix(path, "~/"):
			expanded = append(expanded, filepath.Join(userHome(), strings.TrimPrefix(path, "~/")))
		case strings.HasPrefix(path, "<RUNNER_HOME>/"):
			for _, root := range runnerHomes {
				expanded = append(expanded, filepath.Join(root, strings.TrimPrefix(path, "<RUNNER_HOME>/")))
			}
		default:
			expanded = append(expanded, path)
		}
	}
	denyRead = expanded
	extra, err := extraDenyRead()
	if err != nil {
		return "", err
	}
	denyRead = append(denyRead, extra...)
	if orgID != "" {
		orgsRoot := filepath.Join(runnerHome, "orgs")
		orgs, err := os.ReadDir(orgsRoot)
		if err != nil && !errors.Is(err, os.ErrNotExist) {
			return "", fmt.Errorf("sandbox: cannot read organization directories: %w", err)
		}
		for _, org := range orgs {
			if org.Name() != orgID {
				denyRead = append(denyRead, filepath.Join(orgsRoot, org.Name()))
			}
		}
		denyRead = append(denyRead, filepath.Join(orgsRoot, orgID, "skills"))
		agentsRoot := filepath.Join(orgsRoot, orgID, "agents")
		agentEntries, err := os.ReadDir(agentsRoot)
		if err != nil && !errors.Is(err, os.ErrNotExist) {
			return "", fmt.Errorf("sandbox: cannot read agent directories: %w", err)
		}
		for _, entry := range agentEntries {
			if entry.Name() != agentID {
				denyRead = append(denyRead, filepath.Join(agentsRoot, entry.Name()))
			}
		}
	}
	settings := struct {
		AutoMemoryEnabled bool                            `json:"autoMemoryEnabled"`
		Hooks             map[string][]claudeHookSettings `json:"hooks,omitempty"`
		Permissions       *claudePermissionSettings       `json:"permissions,omitempty"`
		Sandbox           struct {
			Enabled                  bool `json:"enabled"`
			AutoAllowBashIfSandboxed bool `json:"autoAllowBashIfSandboxed"`
			AllowUnsandboxedCommands bool `json:"allowUnsandboxedCommands"`
			Filesystem               struct {
				DenyRead   []string `json:"denyRead"`
				AllowRead  []string `json:"allowRead,omitempty"`
				AllowWrite []string `json:"allowWrite,omitempty"`
				DenyWrite  []string `json:"denyWrite,omitempty"`
			} `json:"filesystem"`
			Network struct {
				AllowedDomains   []string `json:"allowedDomains"`
				AllowUnixSockets []string `json:"allowUnixSockets,omitempty"`
			} `json:"network"`
		} `json:"sandbox"`
	}{}
	settings.AutoMemoryEnabled = false
	settings.Hooks = mcpElicitationHookSettings(mcpServers, hookSecret)
	settings.Sandbox.Enabled = true
	settings.Sandbox.AutoAllowBashIfSandboxed = false
	settings.Sandbox.AllowUnsandboxedCommands = !verify
	settings.Sandbox.Filesystem.DenyRead = denyRead
	settings.Sandbox.Filesystem.AllowWrite = append([]string(nil), allowWritePaths...)
	if privateTurnDir != "" {
		turnDir, err := filepath.Abs(privateTurnDir)
		if err != nil {
			return "", err
		}
		if hasGlobMeta(turnDir) {
			log.Printf("sandbox settings rejected: reason=glob_metacharacters turn_dir=%q", turnDir)
			return "", fmt.Errorf("sandbox: private turn directory contains glob metacharacters")
		}
		settings.Sandbox.Filesystem.AllowRead = append(settings.Sandbox.Filesystem.AllowRead, turnDir)
		settings.Sandbox.Filesystem.DenyWrite = append(settings.Sandbox.Filesystem.DenyWrite, turnDir)
		if resolved, e := filepath.EvalSymlinks(turnDir); e == nil && resolved != turnDir {
			settings.Sandbox.Filesystem.AllowRead = append(settings.Sandbox.Filesystem.AllowRead, resolved)
			settings.Sandbox.Filesystem.DenyWrite = append(settings.Sandbox.Filesystem.DenyWrite, resolved)
		}
	}
	if wrapper != nil {
		turnDir, err := filepath.Abs(wrapper.dir)
		if err != nil {
			return "", err
		}
		if hasGlobMeta(turnDir) {
			log.Printf("sandbox settings rejected: reason=glob_metacharacters turn_dir=%q", turnDir)
			return "", fmt.Errorf("sandbox: turn directory contains glob metacharacters")
		}
		settings.Sandbox.Filesystem.AllowRead = append(settings.Sandbox.Filesystem.AllowRead, turnDir)
		settings.Sandbox.Filesystem.DenyWrite = append(settings.Sandbox.Filesystem.DenyWrite, turnDir)
		if resolved, e := filepath.EvalSymlinks(turnDir); e == nil && resolved != turnDir {
			settings.Sandbox.Filesystem.AllowRead = append(settings.Sandbox.Filesystem.AllowRead, resolved)
			settings.Sandbox.Filesystem.DenyWrite = append(settings.Sandbox.Filesystem.DenyWrite, resolved)
		}
		for _, info := range wrapper.info {
			if !info.Available || info.Path == "" {
				continue
			}
			denyRead = append(denyRead, cliBinaryDenyReadPaths(info)...)
		}
		settings.Sandbox.Filesystem.DenyRead = denyRead
		if runtime.GOOS == "darwin" {
			socket, err := filepath.Abs(wrapper.path)
			if err != nil {
				return "", err
			}
			settings.Sandbox.Network.AllowUnixSockets = append(settings.Sandbox.Network.AllowUnixSockets, socket)
			if resolved, e := filepath.EvalSymlinks(socket); e == nil && resolved != socket {
				settings.Sandbox.Network.AllowUnixSockets = append(settings.Sandbox.Network.AllowUnixSockets, resolved)
			}
		}
	}
	settings.Sandbox.Network.AllowedDomains = []string{
		"registry.npmjs.org", "registry.yarnpkg.com", "pypi.org", "files.pythonhosted.org",
		"proxy.golang.org", "sum.golang.org", "index.crates.io", "static.crates.io",
	}
	file, err := os.CreateTemp("", "agents-yard-sandbox-*.json")
	if err != nil {
		return "", err
	}
	path := file.Name()
	// O denyRead do sandbox só vale para o Bash; Read e Grep obedecem à regra de permissão (`//` = caminho absoluto).
	if len(extra) > 0 {
		settings.Permissions = &claudePermissionSettings{}
		for _, denied := range extra {
			denied = filepath.Clean(denied)
			settings.Permissions.Deny = append(settings.Permissions.Deny, "Read(/"+denied+")", "Read(/"+denied+"/**)")
		}
	}
	if hookSecret != "" {
		secretPaths := []string{path}
		if resolved, e := filepath.EvalSymlinks(path); e == nil && resolved != path {
			secretPaths = append(secretPaths, resolved)
		}
		if settings.Permissions == nil {
			settings.Permissions = &claudePermissionSettings{}
		}
		for _, secretPath := range secretPaths {
			settings.Sandbox.Filesystem.DenyRead = append(settings.Sandbox.Filesystem.DenyRead, secretPath)
			settings.Permissions.Deny = append(settings.Permissions.Deny, "Read(/"+secretPath+")")
		}
	}
	contents, err := json.Marshal(settings)
	if err != nil {
		file.Close()
		os.Remove(path)
		return "", err
	}
	if err := file.Chmod(0600); err != nil {
		file.Close()
		os.Remove(path)
		return "", err
	}
	if _, err := file.Write(contents); err != nil {
		file.Close()
		os.Remove(path)
		return "", err
	}
	if err := file.Close(); err != nil {
		os.Remove(path)
		return "", err
	}
	return path, nil
}

func prepareTaskDirs(addDirs []string) ([]string, error) {
	if len(addDirs) == 0 {
		return nil, nil
	}
	home := os.Getenv("RUNNER_HOME")
	if home == "" {
		home = filepath.Join(userHome(), ".agents-yard-runner")
	}
	home, err := filepath.Abs(home)
	if err != nil {
		return nil, err
	}
	home, err = filepath.EvalSymlinks(home)
	if err != nil {
		return nil, fmt.Errorf("task directory: runner home is unavailable")
	}
	tasksRoot := filepath.Join(home, "tasks")
	if err := os.Mkdir(tasksRoot, 0700); err != nil && !errors.Is(err, os.ErrExist) {
		return nil, err
	}
	tasksInfo, err := os.Lstat(tasksRoot)
	if err != nil || tasksInfo.Mode()&os.ModeSymlink != 0 || !tasksInfo.IsDir() {
		return nil, fmt.Errorf("task directory: tasks root must be a real directory")
	}
	if err := os.Chmod(tasksRoot, 0700); err != nil {
		return nil, err
	}
	tasksRootReal, err := filepath.EvalSymlinks(tasksRoot)
	if err != nil {
		return nil, err
	}
	resolved := make([]string, 0, len(addDirs))
	seen := make(map[string]struct{}, len(addDirs))
	for _, addDir := range addDirs {
		parts := strings.Split(addDir, "/")
		if len(parts) != 2 || parts[0] != "tasks" || !regexp.MustCompile(`^[a-zA-Z0-9_-]{1,64}$`).MatchString(parts[1]) {
			return nil, fmt.Errorf("task directory must be a relative tasks/<id> path")
		}
		if _, exists := seen[parts[1]]; exists {
			continue
		}
		seen[parts[1]] = struct{}{}
		candidate := filepath.Join(tasksRootReal, parts[1])
		if err := os.Mkdir(candidate, 0700); err != nil && !errors.Is(err, os.ErrExist) {
			return nil, err
		}
		info, err := os.Lstat(candidate)
		if err != nil || info.Mode()&os.ModeSymlink != 0 || !info.IsDir() {
			return nil, fmt.Errorf("task directory must be a real directory")
		}
		if err := os.Chmod(candidate, 0700); err != nil {
			return nil, err
		}
		realPath, err := filepath.EvalSymlinks(candidate)
		if err != nil {
			return nil, err
		}
		rel, err := filepath.Rel(tasksRootReal, realPath)
		if err != nil || rel == "." || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
			return nil, fmt.Errorf("resolved task directory escapes tasks root")
		}
		resolved = append(resolved, realPath)
	}
	return resolved, nil
}

func turnHasWriteTools(tools []string) bool {
	if tools == nil {
		return true
	}
	for _, tool := range tools {
		switch tool {
		case "Bash", "Edit", "Write", "NotebookEdit":
			return true
		}
	}
	return false
}

func agentWorkDir(agent brainAgentWire) (string, error) {
	if !validHandle.MatchString(agent.Handle) || len(agent.ID) < 8 || !validAgentIDPrefix(agent.ID[:8]) {
		return "", fmt.Errorf("invalid agent identity")
	}
	home := os.Getenv("RUNNER_HOME")
	if home == "" {
		home = filepath.Join(userHome(), ".agents-yard-runner")
	}
	agents := filepath.Join(home, "agents")
	target := filepath.Join(agents, agent.Handle+"-"+agent.ID[:8])
	agentsAbs, err := filepath.Abs(agents)
	if err != nil {
		return "", err
	}
	targetAbs, err := filepath.Abs(target)
	if err != nil {
		return "", err
	}
	rel, err := filepath.Rel(agentsAbs, targetAbs)
	if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return "", fmt.Errorf("agent directory escapes agents root")
	}
	if err := os.MkdirAll(agentsAbs, 0700); err != nil {
		return "", err
	}
	rootInfo, err := os.Lstat(agentsAbs)
	if err != nil {
		return "", err
	}
	if rootInfo.Mode()&os.ModeSymlink != 0 || !rootInfo.IsDir() {
		return "", fmt.Errorf("agents root must be a real directory")
	}
	rootReal, err := filepath.EvalSymlinks(agentsAbs)
	if err != nil {
		return "", err
	}
	targetInfo, err := os.Lstat(targetAbs)
	if err == nil {
		if targetInfo.Mode()&os.ModeSymlink != 0 || !targetInfo.IsDir() {
			return "", fmt.Errorf("agent work directory must be a real directory")
		}
	} else if errors.Is(err, os.ErrNotExist) {
		if err := os.Mkdir(targetAbs, 0700); err != nil && !errors.Is(err, os.ErrExist) {
			return "", err
		}
	} else {
		return "", err
	}
	targetReal, err := filepath.EvalSymlinks(targetAbs)
	if err != nil {
		return "", err
	}
	realRel, err := filepath.Rel(rootReal, targetReal)
	if err != nil || realRel == "." || realRel == ".." || strings.HasPrefix(realRel, ".."+string(filepath.Separator)) {
		return "", fmt.Errorf("resolved agent directory escapes agents root")
	}
	return targetReal, nil
}

func userHome() string {
	home, err := os.UserHomeDir()
	if err != nil {
		return "."
	}
	return home
}

func streamText(raw json.RawMessage) string {
	var event struct {
		Type  string `json:"type"`
		Delta struct {
			Type string `json:"type"`
			Text string `json:"text"`
		} `json:"delta"`
	}
	if json.Unmarshal(raw, &event) != nil || event.Type != "content_block_delta" || event.Delta.Type != "text_delta" {
		return ""
	}
	return event.Delta.Text
}

func boolField(raw json.RawMessage) bool {
	var value bool
	_ = json.Unmarshal(raw, &value)
	return value
}

func stringField(raw json.RawMessage) string {
	var value string
	_ = json.Unmarshal(raw, &value)
	return value
}

func toolOutput(content any) string {
	switch value := content.(type) {
	case string:
		return value
	case []any:
		var parts []string
		for _, item := range value {
			if block, ok := item.(map[string]any); ok && block["type"] == "text" {
				if text, ok := block["text"].(string); ok {
					parts = append(parts, text)
				}
			}
		}
		return strings.Join(parts, "\n")
	default:
		if value == nil {
			return ""
		}
		data, _ := json.Marshal(value)
		return string(data)
	}
}

func classifyCLIError(message, stderr string) turnResult {
	text := strings.ToLower(message + " " + stderr)
	switch {
	case strings.Contains(text, "not logged in"), strings.Contains(text, "please log in"), strings.Contains(text, "authentication required"):
		return failTurn("cli_not_logged_in", "Claude Code is not logged in", false)
	case strings.Contains(text, "usage limit"), strings.Contains(text, "plan limit"), strings.Contains(text, "rate limit"), strings.Contains(text, "hit your limit"), strings.Contains(text, "limit reached"):
		return failTurn("plan_limit", "Claude plan limit reached", true)
	case strings.Contains(text, "session") && (strings.Contains(text, "not found") || strings.Contains(text, "does not exist") || strings.Contains(text, "could not be found")):
		return failTurn("session_lost", "Claude session was not found", true)
	case strings.Contains(text, "no conversation found"):
		return failTurn("session_lost", "Claude session was not found", true)
	default:
		fmt.Fprintf(os.Stderr, "runner: unrecognized Claude Code error: message=%q stderr=%q\n", truncateToolOutput(message), truncateToolOutput(stderr))
		return failTurn("unknown", "Claude Code returned an unrecognized error", false)
	}
}

func rateLimitDenied(raw map[string]json.RawMessage) bool {
	var info struct {
		Status string `json:"status"`
	}
	_ = json.Unmarshal(raw["rate_limit_info"], &info)
	return info.Status == "rejected" || info.Status == "limited"
}

func rateReset(raw map[string]json.RawMessage) *string {
	var info struct {
		ResetsAt int64 `json:"resetsAt"`
	}
	_ = json.Unmarshal(raw["rate_limit_info"], &info)
	if info.ResetsAt == 0 {
		return nil
	}
	value := time.Unix(info.ResetsAt, 0).UTC().Format(time.RFC3339)
	return &value
}

func killProcessGroup(pid int) {
	_ = syscall.Kill(-pid, syscall.SIGTERM)
	time.AfterFunc(5*time.Second, func() {
		if err := syscall.Kill(-pid, 0); err == nil {
			_ = syscall.Kill(-pid, syscall.SIGKILL)
		}
	})
}

func failTurn(code brainErrorCode, message string, retryable bool) turnResult {
	return turnResult{OK: false, Error: &turnError{Code: code, Message: message, Retryable: retryable}}
}

func truncateResult(text string) string {
	const max = 512 * 1024
	marker := "…[truncado]"
	if len(text) <= max {
		return text
	}
	cutIndex := max - len(marker)
	for cutIndex > 0 && !utf8.RuneStart(text[cutIndex]) {
		cutIndex--
	}
	return text[:cutIndex] + marker
}

// truncateToolOutput corta em 16 KiB sem partir um caractere UTF-8 (o hub recusa evento maior).
func truncateToolOutput(out string) string {
	const max = 16 * 1024
	if len(out) <= max {
		return out
	}
	cut := max
	for cut > 0 && !utf8.RuneStart(out[cut]) {
		cut--
	}
	return out[:cut]
}
