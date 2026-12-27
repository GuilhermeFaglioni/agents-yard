package main

import (
	"encoding/json"
	"errors"
	wireprotocol "github.com/agents-yard/runner/protocol"
	"os"
	"reflect"
	"slices"
	"testing"
)

func TestA13GoV10FramesMatchProtocolSchema(t *testing.T) {
	effort := "low"
	turn := brainTurnWire{OrgID: "org-1", RunID: "run-1", Agent: brainAgentWire{ID: "agent-1", Handle: "helper", Name: "Helper", Effort: &effort}, SessionKey: "agent-1:channel-1", SystemPrompt: "system", Prompt: "prompt", ToolToken: "turn-secret", CWD: "orgs/org-1/agents/agent-1", Tools: []string{"Read", "Glob", "Grep"}, AddDirs: []string{"orgs/org-1/workspace", "tasks/0193abcd1234"}, Rules: []ruleWire{{ID: "rule-1", Text: "Preserve exports"}}, Skills: []skillWire{{ID: "skill-1", Name: "review", WhenToUse: "Reviews", Files: []skillFileWire{{Path: "SKILL.md", Content: "# Review"}}}}, FollowUp: followUpWire{Mode: "checkups", IntervalMinutes: 15}}
	samples := []struct {
		name  string
		value any
		keys  []string
	}{
		{"hello", helloFrame{Type: "hello", Token: "secret", ProtocolVersion: protocolVersion, OS: "darwin", Arch: "arm64", RunnerVersion: "test", Executors: helloExecutors(executorInfo{Available: true, Version: stringPtr("2.1.323")})}, []string{"type", "token", "protocolVersion", "os", "arch", "runnerVersion", "executors", "capabilities"}},
		{"welcome", welcomeFrame{Type: "welcome", ProtocolVersion: protocolVersion, MachineID: "machine-1"}, []string{"type", "protocolVersion", "machineId"}},
		{"ping", pingFrame{Type: "ping", Ts: 1}, []string{"type", "ts"}},
		{"pong", pongFrame{Type: "pong", Ts: 1}, []string{"type", "ts"}},
		{"request", requestFrame{Type: "request", ID: "id-1", Op: "brain.turn", Turn: turn}, []string{"type", "id", "op", "turn"}},
		{"mcp.call", mcpCallFrame{Type: "mcp.call", ID: "mcp-1", TurnID: "id-1", ToolToken: "secret", Kind: "list", Workdir: "/tmp/work", Home: "/tmp/home"}, []string{"type", "id", "turnId", "toolToken", "kind", "workdir", "home"}},
		{"mcp.result", mcpResultFrame{Type: "mcp.result", ID: "mcp-1", OK: true, Result: json.RawMessage(`{"tools":[]}`)}, []string{"type", "id", "ok", "result"}},
		{"event", eventFrame{Type: "event", ID: "id-1", Event: brainEvent{Type: "session", SessionID: "session-1"}}, []string{"type", "id", "event"}},
		{"result success", resultSuccessFrame{Type: "result", ID: "id-1", Ok: true, Text: "done", SessionID: stringPtr("session-1")}, []string{"type", "id", "ok", "text", "sessionId"}},
		{"result failure", resultFailureFrame{Type: "result", ID: "id-1", Ok: false, Error: turnError{Code: "crashed", Message: "exited", Retryable: true}}, []string{"type", "id", "ok", "error"}},
		{"cancel", cancelFrame{Type: "cancel", ID: "id-1"}, []string{"type", "id"}},
	}
	for _, sample := range samples {
		t.Run(sample.name, func(t *testing.T) {
			data, err := json.Marshal(sample.value)
			if err != nil {
				t.Fatal(err)
			}
			var actual map[string]json.RawMessage
			if err := json.Unmarshal(data, &actual); err != nil {
				t.Fatal(err)
			}
			if len(actual) != len(sample.keys) {
				t.Fatalf("A8: %s has keys %v, expected %v", sample.name, keys(actual), sample.keys)
			}
			for _, key := range sample.keys {
				if _, ok := actual[key]; !ok {
					t.Errorf("A8: %s missing key %q", sample.name, key)
				}
			}
			if sample.name == "request" {
				var request struct {
					Turn struct {
						Agent    map[string]json.RawMessage `json:"agent"`
						OrgID    string                     `json:"orgId"`
						CWD      string                     `json:"cwd"`
						Tools    []string                   `json:"tools"`
						Rules    []ruleWire                 `json:"rules"`
						Skills   []skillWire                `json:"skills"`
						FollowUp followUpWire               `json:"followUp"`
					} `json:"turn"`
				}
				if err := json.Unmarshal(data, &request); err != nil {
					t.Fatal(err)
				}
				for _, key := range []string{"id", "handle", "name", "model", "effort"} {
					if _, ok := request.Turn.Agent[key]; !ok {
						t.Errorf("A8: request turn agent missing %q", key)
					}
				}
				if string(request.Turn.Agent["effort"]) != `"low"` {
					t.Errorf("A8: request effort does not match the TypeScript contract: %s", request.Turn.Agent["effort"])
				}
				if request.Turn.OrgID != "org-1" || request.Turn.CWD != "orgs/org-1/agents/agent-1" {
					t.Errorf("A8: request organization paths do not match v8: %+v", request.Turn)
				}
				if !reflect.DeepEqual(request.Turn.Tools, []string{"Read", "Glob", "Grep"}) {
					t.Errorf("A8: request tools do not match the TypeScript contract: %v", request.Turn.Tools)
				}
				if !reflect.DeepEqual(request.Turn.Rules, turn.Rules) || !reflect.DeepEqual(request.Turn.Skills, turn.Skills) || request.Turn.FollowUp != turn.FollowUp {
					t.Errorf("A13: v10 learning/follow-up fields did not round-trip: %+v", request.Turn)
				}
			}
			if _, old := actual["version"]; old {
				t.Errorf("A8: v1 version field remains in %s", sample.name)
			}
		})
	}
}

func TestCliAuthorizeGeneratedFrameIncludesHome(t *testing.T) {
	if _, ok := reflect.TypeOf(wireprotocol.CliAuthorize{}).FieldByName("Home"); !ok {
		t.Fatal("generated cli.authorize frame is missing home")
	}
}

func TestA8TurnToolsAndAddDirsMatchV8ProtocolSchemaFields(t *testing.T) {
	data, err := os.ReadFile("../packages/protocol/schema/frames.schema.json")
	if err != nil {
		t.Fatal(err)
	}
	var schema struct {
		Title string `json:"title"`
		Defs  struct {
			BrainTurnWire struct {
				Properties map[string]json.RawMessage `json:"properties"`
				Required   []string                   `json:"required"`
			} `json:"brainTurnWire"`
		} `json:"$defs"`
	}
	if err := json.Unmarshal(data, &schema); err != nil {
		t.Fatal(err)
	}
	var tools struct {
		Type  string `json:"type"`
		Items struct {
			Type string `json:"type"`
		} `json:"items"`
	}
	var addDirs struct {
		Type  string `json:"type"`
		Items struct {
			Type string `json:"type"`
		} `json:"items"`
	}
	property, ok := schema.Defs.BrainTurnWire.Properties["tools"]
	if ok {
		if err := json.Unmarshal(property, &tools); err != nil {
			t.Fatal(err)
		}
	}
	addDirsProperty, addDirsOK := schema.Defs.BrainTurnWire.Properties["addDirs"]
	if addDirsOK {
		if err := json.Unmarshal(addDirsProperty, &addDirs); err != nil {
			t.Fatal(err)
		}
	}
	if schema.Title != "Agents Yard runner protocol v14" || !ok || tools.Type != "array" || tools.Items.Type != "string" || slices.Contains(schema.Defs.BrainTurnWire.Required, "tools") || !addDirsOK || addDirs.Type != "array" || addDirs.Items.Type != "string" || slices.Contains(schema.Defs.BrainTurnWire.Required, "addDirs") || !slices.Contains(schema.Defs.BrainTurnWire.Required, "orgId") || !slices.Contains(schema.Defs.BrainTurnWire.Required, "cwd") || !slices.Contains(schema.Defs.BrainTurnWire.Required, "followUp") {
		t.Fatalf("A13: Go turn fields differ from the v14 schema: %+v", schema)
	}

	encoded, err := json.Marshal(brainTurnWire{OrgID: "org-1", CWD: "orgs/org-1/workspace", Tools: []string{"Read", "Glob", "Grep"}, AddDirs: []string{"orgs/org-1/workspace", "tasks/0193abcd1234"}})
	if err != nil {
		t.Fatal(err)
	}
	generated, err := json.Marshal(wireprotocol.BrainTurnWire{OrgId: "org-1", Cwd: "orgs/org-1/workspace", Tools: []string{"Read", "Glob", "Grep"}, AddDirs: []string{"orgs/org-1/workspace", "tasks/0193abcd1234"}})
	if err != nil {
		t.Fatal(err)
	}
	var manualWire, generatedWire map[string]any
	if err := json.Unmarshal(encoded, &manualWire); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(generated, &generatedWire); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(manualWire, generatedWire) {
		t.Fatalf("A8: generated and runner Go turn types differ: %s != %s", encoded, generated)
	}
	var wire struct {
		OrgID   string   `json:"orgId"`
		CWD     string   `json:"cwd"`
		Tools   []string `json:"tools"`
		AddDirs []string `json:"addDirs"`
	}
	if err := json.Unmarshal(encoded, &wire); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(wire.Tools, []string{"Read", "Glob", "Grep"}) {
		t.Fatalf("A8: Go turn tools did not round-trip: %s", encoded)
	}
	if wire.OrgID != "org-1" || wire.CWD != "orgs/org-1/workspace" {
		t.Fatalf("A8: Go turn organization paths did not round-trip: %s", encoded)
	}
	if !reflect.DeepEqual(wire.AddDirs, []string{"orgs/org-1/workspace", "tasks/0193abcd1234"}) {
		t.Fatalf("A8: Go turn addDirs did not round-trip: %s", encoded)
	}

	encoded, err = json.Marshal(brainTurnWire{})
	if err != nil {
		t.Fatal(err)
	}
	var absent map[string]json.RawMessage
	if err := json.Unmarshal(encoded, &absent); err != nil {
		t.Fatal(err)
	}
	if _, ok := absent["tools"]; ok {
		t.Fatalf("A8: omitted tools must preserve the default: %s", encoded)
	}
	if _, ok := absent["addDirs"]; ok {
		t.Fatalf("A8: omitted addDirs must preserve the default: %s", encoded)
	}
}

func TestGitWorktreeFramesUseV8WireNames(t *testing.T) {
	frames := []struct {
		value    any
		required []string
	}{
		{gitWorktreeCreateFrame{ID: "i", OrgID: "o", TeamID: "t", RepoURL: "https://example.test/r.git", BaseBranch: "main", RootTaskID: "r"}, []string{"id", "orgId", "teamId", "repoUrl", "baseBranch", "rootTaskId"}},
		{gitWorktreeRemoveFrame{ID: "i", OrgID: "o", TeamID: "t", RootTaskID: "r"}, []string{"id", "orgId", "teamId", "rootTaskId"}},
		{gitWorktreeResultFrame{Type: "git.worktree.result", ID: "i", OK: false, Error: gitWorktreeErrorResponse(errors.New("unsafe_git_path"))}, []string{"type", "id", "ok", "error"}},
	}
	for _, frame := range frames {
		encoded, err := json.Marshal(frame.value)
		if err != nil {
			t.Fatal(err)
		}
		var values map[string]json.RawMessage
		if err := json.Unmarshal(encoded, &values); err != nil {
			t.Fatal(err)
		}
		for _, key := range frame.required {
			if _, ok := values[key]; !ok {
				t.Errorf("frame %T missing %q: %s", frame.value, key, encoded)
			}
		}
	}
}

func TestVerifyTurnFieldsMatchProtocolSchemaAndGeneratedGoTypes(t *testing.T) {
	data, err := os.ReadFile("../packages/protocol/schema/frames.schema.json")
	if err != nil {
		t.Fatal(err)
	}
	var schema struct {
		Defs struct {
			BrainTurnWire struct {
				Properties map[string]json.RawMessage `json:"properties"`
			} `json:"brainTurnWire"`
		} `json:"$defs"`
	}
	if err := json.Unmarshal(data, &schema); err != nil {
		t.Fatal(err)
	}
	for _, field := range []string{"verify", "verifyRoots"} {
		if _, ok := schema.Defs.BrainTurnWire.Properties[field]; !ok {
			t.Fatalf("protocol schema is missing verify field %q", field)
		}
	}
	wantRoots := []any{"orgs/org-1/teams/team-1", "tasks/012345abcdef"}
	manual, err := json.Marshal(brainTurnWire{
		OrgID: "org-1", Verify: true,
		VerifyRoots: []string{"orgs/org-1/teams/team-1", "tasks/012345abcdef"},
	})
	if err != nil {
		t.Fatal(err)
	}
	verify := true
	generated, err := json.Marshal(wireprotocol.BrainTurnWire{
		OrgId: "org-1", Verify: &verify,
		VerifyRoots: []string{"orgs/org-1/teams/team-1", "tasks/012345abcdef"},
	})
	if err != nil {
		t.Fatal(err)
	}
	var manualWire, generatedWire map[string]any
	if err := json.Unmarshal(manual, &manualWire); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(generated, &generatedWire); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(manualWire, generatedWire) {
		t.Fatalf("verify runner and generated Go fields differ: %s / %s", manual, generated)
	}
	if manualWire["orgId"] != "org-1" || manualWire["verify"] != true || !reflect.DeepEqual(manualWire["verifyRoots"], wantRoots) {
		t.Fatalf("verify wire fields differ from the v8 contract: %s", manual)
	}
}

func TestA15GoBrainEventUnionCoversAllContractEvents(t *testing.T) {
	events := []brainEvent{
		{Type: "session", SessionID: "session-1"},
		{Type: "text_delta", Text: "hi"},
		{Type: "usage", Source: "plan", Model: "claude", InputTokens: 1, OutputTokens: 2, CacheReadTokens: 3, CacheWriteTokens: 4, CostUSD: 0, Partial: false},
		{Type: "limit", ResetsAt: nil},
		{Type: "done", Text: "finished", SessionID: "session-1"},
		{Type: "error", Code: "timeout", Message: "idle", Retryable: true},
		{Type: "tool_call", ToolUseID: "t1", Name: "Read", Input: map[string]any{"file_path": "a"}, Origin: "cli"},
		{Type: "tool_result", ToolUseID: "t1", OK: true, Output: "ok"},
	}
	for _, event := range events {
		data, err := json.Marshal(event)
		if err != nil {
			t.Errorf("A8: marshal %s: %v", event.Type, err)
			continue
		}
		var fields map[string]json.RawMessage
		if err := json.Unmarshal(data, &fields); err != nil {
			t.Errorf("A8: decode %s: %v", event.Type, err)
			continue
		}
		if string(fields["type"]) != `"`+event.Type+`"` {
			t.Errorf("A8: unexpected encoded event %s: %s", event.Type, data)
		}
	}
}

func TestA15GoBrainErrorCodesMatchSchema(t *testing.T) {
	data, err := os.ReadFile("../packages/protocol/schema/frames.schema.json")
	if err != nil {
		t.Fatal(err)
	}
	var schema struct {
		Definitions map[string]struct {
			Enum []string `json:"enum"`
		} `json:"$defs"`
	}
	if err := json.Unmarshal(data, &schema); err != nil {
		t.Fatal(err)
	}
	want := schema.Definitions["brainErrorCode"].Enum
	got := []string{string(brainErrorMachineOffline), string(brainErrorCLIMissing), string(brainErrorCLINotLoggedIn), string(brainErrorPlanLimit), string(brainErrorSessionLost), string(brainErrorTimeout), string(brainErrorCrashed), string(brainErrorCanceled), string(brainErrorProtocol), string(brainErrorEmptyReply), string(brainErrorUnknown), string(brainErrorCLIEnvConflict), string(brainErrorGitCredentialsRequired), string(brainErrorGitOperationFailed), string(brainErrorInvalidRepoURL), string(brainErrorInvalidGitRequest), string(brainErrorUnsafeGitPath), string(brainErrorProviderRejected)}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("A8: Go error codes differ from schema: %v != %v", got, want)
	}
}

func keys(values map[string]json.RawMessage) []string {
	result := make([]string, 0, len(values))
	for key := range values {
		result = append(result, key)
	}
	return result
}

func helloExecutors(claude executorInfo) helloExecutorsWire {
	return helloExecutorsWire{Claude: claude}
}

func TestA1CodexProtocolFramesMatchV14Schema(t *testing.T) {
	codex := executorInfo{Available: true, Version: stringPtr("0.179.0")}
	executorsJSON, err := json.Marshal(helloExecutorsWire{Claude: executorInfo{}, Codex: codex})
	if err != nil {
		t.Fatal(err)
	}
	var executors wireprotocol.HelloExecutors
	if err := json.Unmarshal(executorsJSON, &executors); err != nil || executors.Codex == nil || !executors.Codex.Available || executors.Codex.Version == nil || *executors.Codex.Version != "0.179.0" {
		t.Fatalf("A1: generated hello executors rejected Codex metadata: %s (%v)", executorsJSON, err)
	}

	providerJSON, err := json.Marshal(modelProviderWire{Kind: "chatgpt_subscription", ID: "provider-1"})
	if err != nil {
		t.Fatal(err)
	}
	var provider wireprotocol.ModelProviderWire
	if err := json.Unmarshal(providerJSON, &provider); err != nil || provider.Id == nil || *provider.Id != "provider-1" || provider.Kind != wireprotocol.ModelProviderWireKindChatgptSubscription {
		t.Fatalf("A1: generated model provider rejected Codex subscription: %s (%v)", providerJSON, err)
	}

	frames := []struct {
		name   string
		value  any
		target any
	}{
		{"provider.login.start", providerLoginRequestFrame{Type: "provider.login.start", ID: "login-1", OrgID: "org-1", ProviderID: "provider-1"}, &wireprotocol.ProviderLoginStart{}},
		{"provider.login.cancel", providerLoginCancelFrame{Type: "provider.login.cancel", ID: "login-1"}, &wireprotocol.ProviderLoginCancel{}},
		{"provider.logout", providerLoginRequestFrame{Type: "provider.logout", ID: "logout-1", OrgID: "org-1", ProviderID: "provider-1"}, &wireprotocol.ProviderLogout{}},
		{"provider.status", providerLoginRequestFrame{Type: "provider.status", ID: "status-1", OrgID: "org-1", ProviderID: "provider-1"}, &wireprotocol.ProviderStatus{}},
		{"provider.login.update", providerLoginUpdateFrame{Type: "provider.login.update", ID: "login-1", OrgID: "org-1", ProviderID: "provider-1", Status: "connected", Email: "p***@example.test"}, &wireprotocol.ProviderLoginUpdate{}},
	}
	for _, frame := range frames {
		t.Run(frame.name, func(t *testing.T) {
			data, err := json.Marshal(frame.value)
			if err != nil {
				t.Fatal(err)
			}
			if err := json.Unmarshal(data, frame.target); err != nil {
				t.Fatalf("A1: generated Go frame rejected %s: %s (%v)", frame.name, data, err)
			}
		})
	}

	var invalid wireprotocol.ProviderLoginStart
	if err := json.Unmarshal([]byte(`{"type":"provider.login.start","id":"login-1","orgId":"../org","providerId":"provider-1"}`), &invalid); err == nil {
		t.Fatal("A1: generated Go frame accepted an unsafe org path component")
	}
	var invalidStatus wireprotocol.ProviderLoginUpdate
	if err := json.Unmarshal([]byte(`{"type":"provider.login.update","id":"login-1","orgId":"org-1","providerId":"provider-1","status":"accepted"}`), &invalidStatus); err == nil {
		t.Fatal("A1: generated Go frame accepted an unknown login status")
	}
}
