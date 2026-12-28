package main

import (
	"encoding/json"
	"fmt"
	"os"
	"strings"
)

// Passo 15 · 02: provedor de IA do turno. Sem ele, vale o login do Claude no computador.
type modelProviderWire struct {
	ID      string `json:"id,omitempty"`
	Kind    string `json:"kind"`
	Key     string `json:"key,omitempty"`
	BaseURL string `json:"baseUrl,omitempty"`
	Model   string `json:"model,omitempty"`
}

// Variáveis com credencial: o processo do Claude Code precisa delas, os comandos do Bash não.
var providerSecretEnv = []string{"ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN"}

func inheritedModelEnv(entry string) bool {
	name, _, _ := strings.Cut(entry, "=")
	return strings.HasPrefix(name, "ANTHROPIC_") || strings.HasPrefix(name, "CLAUDE_CODE_USE_") ||
		name == "CLAUDE_CODE_OAUTH_TOKEN" || name == "CLAUDE_CODE_API_BASE_URL" || name == "CLAUDE_CODE_SUBAGENT_MODEL"
}

// providerEnv troca as credenciais herdadas do runner pelas do provedor, para o turno nunca gastar outra conta.
func providerEnv(inherited []string, provider *modelProviderWire) []string {
	if provider == nil {
		return inherited
	}
	env := make([]string, 0, len(inherited)+10)
	for _, entry := range inherited {
		if !inheritedModelEnv(entry) {
			env = append(env, entry)
		}
	}
	switch provider.Kind {
	case "claude_subscription":
		return append(env, "CLAUDE_CODE_OAUTH_TOKEN="+provider.Key)
	case "anthropic_compatible":
		token := provider.Key
		if token == "" {
			token = "none" // servidor local sem chave: sem um token o Claude Code pede login
		}
		// ANTHROPIC_API_KEY vazia impede o Claude Code de tentar a Anthropic direto. Os apelidos (opus, haiku…) e as
		// tarefas de fundo apontam para o modelo do provedor, que não conhece os nomes do Claude.
		env = append(env, "ANTHROPIC_BASE_URL="+provider.BaseURL, "ANTHROPIC_AUTH_TOKEN="+token, "ANTHROPIC_API_KEY=")
		for _, name := range []string{"ANTHROPIC_MODEL", "ANTHROPIC_DEFAULT_FABLE_MODEL", "ANTHROPIC_DEFAULT_OPUS_MODEL",
			"ANTHROPIC_DEFAULT_SONNET_MODEL", "ANTHROPIC_DEFAULT_HAIKU_MODEL", "CLAUDE_CODE_SUBAGENT_MODEL"} {
			env = append(env, name+"="+provider.Model)
		}
		return env
	default:
		return append(env, "ANTHROPIC_API_KEY="+provider.Key)
	}
}

// denyProviderEnv acrescenta ao arquivo de configurações a negação das credenciais aos comandos do sandbox.
func denyProviderEnv(settingsPath string) error {
	data, err := os.ReadFile(settingsPath)
	if err != nil {
		return err
	}
	var settings map[string]any
	if err := json.Unmarshal(data, &settings); err != nil {
		return err
	}
	sandbox, _ := settings["sandbox"].(map[string]any)
	if sandbox == nil {
		sandbox = map[string]any{}
		settings["sandbox"] = sandbox
	}
	denied := make([]map[string]string, 0, len(providerSecretEnv))
	for _, name := range providerSecretEnv {
		denied = append(denied, map[string]string{"name": name, "mode": "deny"})
	}
	sandbox["credentials"] = map[string]any{"envVars": denied}
	if data, err = json.Marshal(settings); err != nil {
		return err
	}
	return os.WriteFile(settingsPath, data, 0600)
}

// providerUsage diz de onde sai o gasto. O custo calculado pelo Claude Code só vale para a API da Anthropic: em
// endereço compatível ele usaria os preços do Claude.
func providerUsage(provider *modelProviderWire, row map[string]json.RawMessage) (string, float64) {
	if provider == nil || provider.Kind == "claude_subscription" || provider.Kind == "chatgpt_subscription" {
		return "plan", 0
	}
	if provider.Kind != "anthropic" {
		return "api", 0
	}
	var cost float64
	_ = json.Unmarshal(row["total_cost_usd"], &cost)
	if cost < 0 {
		cost = 0
	}
	return "api", cost
}

// classifyProviderError separa a recusa do provedor (chave, crédito, modelo) do login do computador.
// `message` e `stderr` já chegam sem a chave.
func classifyProviderError(provider *modelProviderWire, message, stderr string) *turnResult {
	if provider == nil {
		return nil
	}
	if message == "" {
		message = stderr
	}
	text := strings.ToLower(message + "\n" + stderr)
	for _, mark := range []string{
		"invalid api key", "credit balance", "api error: 401", "api error: 402", "api error: 403", "authentication_error",
		"permission_error", "invalid bearer token", "oauth token", "not logged in", "please run /login",
		"issue with the selected model",
	} {
		if strings.Contains(text, mark) {
			result := failTurn("provider_rejected", "Model provider refused the request: "+truncateToolOutput(message), false)
			return &result
		}
	}
	return nil
}

// providerRetryRefused encerra o turno na segunda recusa seguida: o Claude Code repetiria a chamada por minutos.
func providerRetryRefused(provider *modelProviderWire, row map[string]json.RawMessage) *turnResult {
	if provider == nil || stringField(row["subtype"]) != "api_retry" {
		return nil
	}
	var attempt, status int
	_ = json.Unmarshal(row["attempt"], &attempt)
	_ = json.Unmarshal(row["error_status"], &status)
	if attempt < 2 || (status != 401 && status != 402 && status != 403) {
		return nil
	}
	result := failTurn("provider_rejected", fmt.Sprintf("Model provider refused the request: HTTP %d", status), false)
	return &result
}
