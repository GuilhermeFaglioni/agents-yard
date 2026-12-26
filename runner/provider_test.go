package main

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// Passo 15 · 02 (docs/specs/passo-15/02-provedores-de-ia.md)

const providerKey = "sk-chave-do-provedor-123"

func TestA9ProviderEnvironmentByKind(t *testing.T) {
	inherited := []string{
		"PATH=/bin", "ANTHROPIC_API_KEY=herdada", "ANTHROPIC_AUTH_TOKEN=herdada", "ANTHROPIC_BASE_URL=https://herdada",
		"ANTHROPIC_MODEL=herdado", "CLAUDE_CODE_OAUTH_TOKEN=herdado", "CLAUDE_CODE_USE_BEDROCK=1", "CLAUDE_CODE_SUBAGENT_MODEL=herdado",
	}
	cases := []struct {
		name     string
		provider modelProviderWire
		want     []string
	}{
		{"anthropic", modelProviderWire{Kind: "anthropic", Key: providerKey}, []string{"PATH=/bin", "ANTHROPIC_API_KEY=" + providerKey}},
		{"assinatura", modelProviderWire{Kind: "claude_subscription", Key: providerKey}, []string{"PATH=/bin", "CLAUDE_CODE_OAUTH_TOKEN=" + providerKey}},
		{"compatível", modelProviderWire{Kind: "anthropic_compatible", Key: providerKey, BaseURL: "https://x.test", Model: "m1"}, []string{
			"PATH=/bin", "ANTHROPIC_BASE_URL=https://x.test", "ANTHROPIC_AUTH_TOKEN=" + providerKey, "ANTHROPIC_API_KEY=",
			"ANTHROPIC_MODEL=m1", "ANTHROPIC_DEFAULT_FABLE_MODEL=m1", "ANTHROPIC_DEFAULT_OPUS_MODEL=m1",
			"ANTHROPIC_DEFAULT_SONNET_MODEL=m1", "ANTHROPIC_DEFAULT_HAIKU_MODEL=m1", "CLAUDE_CODE_SUBAGENT_MODEL=m1",
		}},
		{"compatível sem chave", modelProviderWire{Kind: "anthropic_compatible", BaseURL: "http://localhost:11434", Model: "m1"}, nil},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := providerEnv(inherited, &tc.provider)
			if tc.want == nil {
				if !slices.Contains(got, "ANTHROPIC_AUTH_TOKEN=none") {
					t.Fatalf("sem chave o Claude Code ainda precisa de um token: %v", got)
				}
				return
			}
			if !slices.Equal(got, tc.want) {
				t.Fatalf("ambiente errado:\n got %v\nwant %v", got, tc.want)
			}
		})
	}
	if got := providerEnv(inherited, nil); !slices.Equal(got, inherited) {
		t.Fatalf("sem provedor o ambiente não muda: %v", got)
	}
}

func runProviderTurn(t *testing.T, provider *modelProviderWire, fixture string) (turnResult, []brainEvent, string, map[string]any) {
	t.Helper()
	base := t.TempDir()
	fake := filepath.Join(base, "claude")
	script := "#!/bin/sh\ncat >/dev/null\nenv > '" + base + "/env'\n" +
		"while [ $# -gt 0 ]; do [ \"$1\" = --settings ] && cp \"$2\" '" + base + "/settings'; shift; done\n" +
		"[ -z \"$FAKE_STDERR\" ] || echo \"$FAKE_STDERR\" >&2\n" +
		"printf '%s' '" + strings.ReplaceAll(fixture, "'", "'\\''") + "'\n"
	if err := os.WriteFile(fake, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLAUDE_BIN", fake)
	t.Setenv("RUNNER_HOME", t.TempDir())
	t.Setenv("CLAUDE_CODE_OAUTH_TOKEN", "login-do-computador")
	var events []brainEvent
	result := runTurn(context.Background(), brainTurnWire{
		RunID: "run-1", Agent: brainAgentWire{ID: "agent-12345678", Handle: "helper", Name: "Helper"},
		SessionKey: "agent-12345678:channel-1", Provider: provider,
	}, func(event brainEvent) error {
		events = append(events, event)
		return nil
	})
	env, err := os.ReadFile(filepath.Join(base, "env"))
	if err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(filepath.Join(base, "settings"))
	if err != nil {
		t.Fatal(err)
	}
	var settings map[string]any
	if err := json.Unmarshal(data, &settings); err != nil {
		t.Fatal(err)
	}
	return result, events, string(env), settings
}

func TestA9ProviderTurnHidesKeyAndReportsCost(t *testing.T) {
	const fixture = `{"type":"system","subtype":"init","session_id":"s1","model":"m"}
{"type":"result","subtype":"success","is_error":false,"result":"a chave é ` + providerKey + `","session_id":"s1","total_cost_usd":0.25,"usage":{"input_tokens":1,"output_tokens":2}}
`
	for _, tc := range []struct {
		kind   string
		source string
		cost   float64
	}{{"anthropic", "api", 0.25}, {"anthropic_compatible", "api", 0}, {"claude_subscription", "plan", 0}} {
		t.Run(tc.kind, func(t *testing.T) {
			result, events, env, settings := runProviderTurn(t, &modelProviderWire{Kind: tc.kind, Key: providerKey, BaseURL: "https://x.test", Model: "m1"}, fixture)
			if !result.OK || result.Text != "a chave é [redacted]" {
				t.Fatalf("a chave vazou ou o turno falhou: %+v", result)
			}
			usage := events[len(events)-1]
			if usage.Type != "usage" || usage.Source != tc.source || usage.CostUSD != tc.cost {
				t.Fatalf("custo errado: %+v", usage)
			}
			if !strings.Contains(env, providerKey) || strings.Contains(env, "login-do-computador") {
				t.Fatalf("credencial errada no ambiente:\n%s", env)
			}
			sandbox := settings["sandbox"].(map[string]any)
			if sandbox["enabled"] != true || sandbox["filesystem"] == nil {
				t.Fatalf("o resto do sandbox foi perdido: %v", sandbox)
			}
			data, _ := json.Marshal(sandbox["credentials"])
			for _, name := range []string{"ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN"} {
				if !strings.Contains(string(data), `{"mode":"deny","name":"`+name+`"}`) {
					t.Fatalf("%s não foi negada aos comandos: %s", name, data)
				}
			}
		})
	}
}

func TestA9WithoutProviderNothingChanges(t *testing.T) {
	const fixture = `{"type":"system","subtype":"init","session_id":"s1"}
{"type":"result","subtype":"success","is_error":false,"result":"oi","session_id":"s1","total_cost_usd":0.25}
`
	result, events, env, settings := runProviderTurn(t, nil, fixture)
	usage := events[len(events)-1]
	if !result.OK || usage.Source != "plan" || usage.CostUSD != 0 {
		t.Fatalf("turno sem provedor mudou: %+v %+v", result, usage)
	}
	if !strings.Contains(env, "login-do-computador") {
		t.Fatal("o login do computador sumiu do ambiente")
	}
	if settings["sandbox"].(map[string]any)["credentials"] != nil {
		t.Fatal("sem provedor o sandbox não muda")
	}
}

func TestA9ProviderRefusalIsClassified(t *testing.T) {
	provider := &modelProviderWire{Kind: "anthropic", Key: providerKey}
	for _, message := range []string{
		"Invalid API key · Fix external API key",
		"Credit balance is too low",
		`API Error: 401 {"type":"error","error":{"type":"authentication_error","message":"bad ` + providerKey + `"}}`,
		"API Error: 403 forbidden",
		"There's an issue with the selected model (x). It may not exist or you may not have access to it.",
		"Not logged in · Please run /login",
	} {
		text, _ := json.Marshal(message)
		result, _, _, _ := runProviderTurn(t, provider, `{"type":"system","session_id":"s1"}
{"type":"result","is_error":true,"result":`+string(text)+`,"session_id":"s1"}
`)
		if result.OK || result.Error.Code != "provider_rejected" || result.Error.Retryable {
			t.Fatalf("%q classificado como %+v", message, result.Error)
		}
		if strings.Contains(result.Error.Message, providerKey) {
			t.Fatalf("a chave vazou: %s", result.Error.Message)
		}
	}
	result, _, _, _ := runProviderTurn(t, nil, `{"type":"system","session_id":"s1"}
{"type":"result","is_error":true,"result":"Not logged in · Please run /login","session_id":"s1"}
`)
	if result.Error.Code != "cli_not_logged_in" {
		t.Fatalf("sem provedor o login do computador continua sendo o motivo: %+v", result.Error)
	}
}

func TestA9ModelNameAndStderrAreCovered(t *testing.T) {
	provider := &modelProviderWire{Kind: "anthropic_compatible", Key: providerKey, BaseURL: "https://x.test", Model: "m1"}
	_, events, _, _ := runProviderTurn(t, provider, `{"type":"system","session_id":"s1"}
{"type":"result","subtype":"success","is_error":false,"result":"oi","model":"m-`+providerKey+`","session_id":"s1"}
`)
	if usage := events[len(events)-1]; usage.Model != "m-[redacted]" {
		t.Fatalf("a chave vazou no nome do modelo: %+v", usage)
	}
	t.Setenv("FAKE_STDERR", "API Error: 401 authentication_error "+providerKey)
	result, _, _, _ := runProviderTurn(t, provider, `{"type":"system","session_id":"s1"}
`)
	if result.OK || result.Error.Code != "provider_rejected" || strings.Contains(result.Error.Message, providerKey) {
		t.Fatalf("recusa sem resultado não foi reconhecida: %+v", result)
	}
	if refused := classifyProviderError(provider, "error", "API Error: 401 authentication_error"); refused == nil || refused.Error.Code != "provider_rejected" {
		t.Fatalf("recusa só no stderr não foi reconhecida: %+v", refused)
	}
}

// O Claude Code repete 401 até dez vezes, por minutos: o turno falha na segunda recusa, sem esperar.
func TestA9ProviderRefusalDoesNotWaitForRetries(t *testing.T) {
	retry := func(attempt, status string) string {
		return `{"type":"system","subtype":"api_retry","attempt":` + attempt + `,"error_status":` + status + `,"error":"authentication_failed","session_id":"s1"}` + "\n"
	}
	provider := &modelProviderWire{Kind: "anthropic", Key: providerKey}
	const ok = `{"type":"result","subtype":"success","is_error":false,"result":"oi","session_id":"s1"}` + "\n"
	result, _, _, _ := runProviderTurn(t, provider, retry("1", "401")+retry("2", "401")+ok)
	if result.OK || result.Error.Code != "provider_rejected" || result.Error.Retryable {
		t.Fatalf("recusa repetida não encerrou o turno: %+v", result)
	}
	for name, tc := range map[string]struct {
		provider *modelProviderWire
		fixture  string
	}{
		"uma recusa só":       {provider, retry("1", "401") + ok},
		"provedor ocupado":    {provider, retry("1", "529") + retry("2", "529") + ok},
		"login do computador": {nil, retry("1", "401") + retry("2", "401") + ok},
	} {
		if result, _, _, _ := runProviderTurn(t, tc.provider, tc.fixture); !result.OK {
			t.Fatalf("%s: o turno devia seguir: %+v", name, result)
		}
	}
}
