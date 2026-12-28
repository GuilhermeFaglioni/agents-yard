package main

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"
)

func TestA2CodexTurnStartsAndResumesWithPlanUsageAndDeltas(t *testing.T) {
	home := t.TempDir()
	setupCodexFixture(t, home)
	bin, capture := fakeCodexAppServer(t, "success")
	t.Setenv("CODEX_BIN", bin)
	t.Setenv("RUNNER_HOME", home)
	turn := codexTestTurn()
	var events []brainEvent
	result := runTurnWithTimeout(context.Background(), turn, func(event brainEvent) error {
		events = append(events, event)
		return nil
	}, 3*time.Second)
	if !result.OK || result.SessionID != "thread-new" || result.Text != "olá" {
		t.Fatalf("A2: new Codex thread result=%+v", result)
	}
	if len(events) < 3 || events[0].Type != "session" || events[1].Type != "text_delta" || events[1].Text != "olá" {
		t.Fatalf("A2: Codex session/text events=%+v", events)
	}
	usage := events[len(events)-1]
	if usage.Type != "usage" || usage.Source != "plan" || usage.CostUSD != 0 || usage.InputTokens != 3 || usage.OutputTokens != 2 {
		t.Fatalf("A2: Codex plan usage=%+v", usage)
	}
	resume := "thread-existing"
	turn.ResumeSessionID = &resume
	result = runTurnWithTimeout(context.Background(), turn, func(brainEvent) error { return nil }, 3*time.Second)
	if !result.OK || result.SessionID != "thread-existing" {
		t.Fatalf("A2: resumed Codex thread result=%+v", result)
	}
	requests, err := os.ReadFile(capture)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(requests), `"method":"thread/start"`) || !strings.Contains(string(requests), `"method":"thread/resume"`) {
		t.Fatalf("A2: expected fresh and resumed app-server calls, got %s", requests)
	}
}

func TestA3CodexTimeoutKillsTheWholeProcessGroup(t *testing.T) {
	home := t.TempDir()
	setupCodexFixture(t, home)
	marker := filepath.Join(t.TempDir(), "child-survived")
	bin, _ := fakeCodexAppServer(t, "stall|"+marker)
	t.Setenv("CODEX_BIN", bin)
	t.Setenv("RUNNER_HOME", home)
	result := runTurnWithTimeout(context.Background(), codexTestTurn(), func(brainEvent) error { return nil }, 120*time.Millisecond)
	if result.Error == nil || result.Error.Code != "timeout" {
		t.Fatalf("A3: timed out Codex turn result=%+v error=%+v", result, result.Error)
	}
	time.Sleep(450 * time.Millisecond)
	if _, err := os.Stat(marker); !os.IsNotExist(err) {
		t.Fatalf("A3: child process escaped process-group cancellation, stat=%v", err)
	}
}

func TestA4CodexFailuresAreClassified(t *testing.T) {
	cases := []struct {
		mode, code string
		resume     bool
	}{
		{mode: "plan-limit", code: "plan_limit"},
		{mode: "session-lost", code: "session_lost", resume: true},
		{mode: "provider-rejected", code: "provider_rejected"},
		{mode: "crashed", code: "crashed"},
	}
	for _, tc := range cases {
		t.Run(tc.mode, func(t *testing.T) {
			home := t.TempDir()
			setupCodexFixture(t, home)
			bin, _ := fakeCodexAppServer(t, tc.mode)
			t.Setenv("CODEX_BIN", bin)
			t.Setenv("RUNNER_HOME", home)
			turn := codexTestTurn()
			if tc.resume {
				id := "gone-thread"
				turn.ResumeSessionID = &id
			}
			result := runTurnWithTimeout(context.Background(), turn, func(brainEvent) error { return nil }, 2*time.Second)
			if result.Error == nil || string(result.Error.Code) != tc.code {
				t.Fatalf("A4: expected %s, got %+v", tc.code, result)
			}
		})
	}
	t.Setenv("CODEX_BIN", filepath.Join(t.TempDir(), "missing-codex"))
	if result := runTurnWithTimeout(context.Background(), codexTestTurn(), func(brainEvent) error { return nil }, time.Second); result.Error == nil || result.Error.Code != "cli_missing" {
		t.Fatalf("A4: missing Codex should be cli_missing, got %+v", result)
	}

	home := t.TempDir()
	t.Setenv("RUNNER_HOME", home)
	bin, _ := fakeCodexAppServer(t, "success")
	t.Setenv("CODEX_BIN", bin)
	turn := codexTestTurn()
	turn.Provider = &modelProviderWire{Kind: "chatgpt_subscription", ID: "provider-1"}
	if result := runTurnWithTimeout(context.Background(), turn, func(brainEvent) error { return nil }, time.Second); result.Error == nil || result.Error.Code != "provider_rejected" {
		t.Fatalf("A4: missing login should be provider_rejected, got %+v", result)
	}
}

func TestA5CodexToolRequiresPermissionAndRunsOnlyUpdatedInput(t *testing.T) {
	turn := codexTestTurn()
	turn.Tools = []string{"Bash"}
	var executed any
	result, err := invokeCodexTool(context.Background(), turn, "/work", "Bash", map[string]any{"command": "old"}, func(_ context.Context, kind, name string, input any, _ string) (json.RawMessage, error) {
		if kind != "permission" || name != "Bash" || input.(map[string]any)["command"] != "old" {
			t.Fatalf("A5: permission exchange got %s %s %#v", kind, name, input)
		}
		return json.RawMessage(`{"behavior":"allow","updatedInput":{"command":"approved"}}`), nil
	}, func(_ context.Context, name string, input any) (map[string]any, error) {
		executed = input
		return map[string]any{"content": []any{map[string]any{"type": "text", "text": name}}}, nil
	})
	if err != nil || result == nil || executed.(map[string]any)["command"] != "approved" {
		t.Fatalf("A5: updated input was not used: result=%v executed=%v err=%v", result, executed, err)
	}

	for _, tc := range []struct {
		name string
		call func(context.Context, string, string, any, string) (json.RawMessage, error)
	}{
		{"deny", func(context.Context, string, string, any, string) (json.RawMessage, error) {
			return json.RawMessage(`{"behavior":"deny"}`), nil
		}},
		{"invalid", func(context.Context, string, string, any, string) (json.RawMessage, error) {
			return json.RawMessage(`not-json`), nil
		}},
		{"error", func(context.Context, string, string, any, string) (json.RawMessage, error) {
			return nil, fmt.Errorf("offline")
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			called := false
			_, err := invokeCodexTool(context.Background(), turn, "/work", "Bash", map[string]any{"command": "old"}, tc.call, func(context.Context, string, any) (map[string]any, error) {
				called = true
				return map[string]any{}, nil
			})
			if err == nil || called {
				t.Fatalf("A5: denied/invalid permission executed the tool: called=%v err=%v", called, err)
			}
		})
	}
	canceled, cancelPermission := context.WithCancel(context.Background())
	cancelPermission()
	calledAfterCancel := false
	_, err = invokeCodexTool(canceled, turn, "/work", "Bash", map[string]any{"command": "old"}, func(context.Context, string, string, any, string) (json.RawMessage, error) {
		return json.RawMessage(`{"behavior":"allow","updatedInput":{"command":"approved"}}`), nil
	}, func(context.Context, string, any) (map[string]any, error) {
		calledAfterCancel = true
		return map[string]any{}, nil
	})
	if err == nil || calledAfterCancel {
		t.Fatalf("A5: canceled permission executed the tool: called=%v err=%v", calledAfterCancel, err)
	}
	turn.Tools = []string{"Read"}
	called := false
	_, err = invokeCodexTool(context.Background(), turn, "/work", "Bash", map[string]any{"command": "old"}, func(context.Context, string, string, any, string) (json.RawMessage, error) {
		called = true
		return json.RawMessage(`{"behavior":"allow"}`), nil
	}, func(context.Context, string, any) (map[string]any, error) { return map[string]any{}, nil })
	if err == nil || called {
		t.Fatalf("A5: turn.Tools must hide and reject tools outside the turn: called=%v err=%v", called, err)
	}
}

func TestA6CodexFileToolsRejectSymlinkEscapeAndReturnImages(t *testing.T) {
	root := t.TempDir()
	outside := t.TempDir()
	if err := os.WriteFile(filepath.Join(outside, "secret.txt"), []byte("secret"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(root, "escape")); err != nil {
		t.Skipf("symlink unavailable: %v", err)
	}
	for _, tc := range []struct {
		name  string
		input map[string]any
	}{
		{"Read", map[string]any{"file_path": filepath.Join(root, "escape", "secret.txt")}},
		{"Write", map[string]any{"file_path": filepath.Join(root, "escape", "new.txt"), "content": "bad"}},
	} {
		if _, err := executeCodexTool(context.Background(), tc.name, tc.input, root, []string{root}, []string{root}); err == nil {
			t.Fatalf("A6: %s through symlink should fail closed", tc.name)
		}
	}
	for _, tool := range []string{"Glob", "Grep"} {
		if _, err := executeCodexTool(context.Background(), tool, map[string]any{"pattern": "*", "path": filepath.Join(root, "escape")}, root, []string{root}, []string{root}); err == nil {
			t.Fatalf("A6: %s through symlink should fail closed", tool)
		}
	}

	image := filepath.Join(root, "image.png")
	if err := os.WriteFile(image, []byte("image bytes"), 0600); err != nil {
		t.Fatal(err)
	}
	result, err := executeCodexTool(context.Background(), "Read", map[string]any{"file_path": image}, root, []string{root}, nil)
	if err != nil {
		t.Fatal(err)
	}
	encoded, _ := json.Marshal(result)
	if !strings.Contains(string(encoded), `"type":"image"`) || !strings.Contains(string(encoded), `"mimeType":"image/png"`) {
		t.Fatalf("A11: Read image should return an MCP image block: %s", encoded)
	}
}

func TestA6CodexInstalledSandboxDeniesOutsideFilesAndInheritedSecrets(t *testing.T) {
	bin := os.Getenv("CODEX_BIN")
	if bin == "" {
		bin = "codex"
	}
	binary, err := exec.LookPath(bin)
	if err != nil {
		t.Skip("Codex is not installed")
	}
	if binary, err = filepath.EvalSymlinks(binary); err != nil {
		t.Fatal(err)
	}
	root, outside, codexHome, runnerHome := t.TempDir(), t.TempDir(), t.TempDir(), t.TempDir()
	commandHome := filepath.Join(root, ".yard-command-home")
	if err := os.Mkdir(commandHome, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(filepath.Join(commandHome, "tmp"), 0700); err != nil {
		t.Fatal(err)
	}
	secretFile := filepath.Join(outside, "secret.txt")
	writePath := filepath.Join(outside, "write.txt")
	if err := os.WriteFile(secretFile, []byte("OUTSIDE_SECRET_MARKER"), 0600); err != nil {
		t.Fatal(err)
	}
	privateSkillsRoot := filepath.Join(runnerHome, "run", "skills", "org-1", "agent-12345678", "session-test")
	if err := os.MkdirAll(privateSkillsRoot, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(privateSkillsRoot, "SKILL.md"), []byte("PRIVATE_SKILL_MARKER"), 0600); err != nil {
		t.Fatal(err)
	}
	denyRead, err := sandboxDenyReadPaths(runnerHome, "org-1", "agent-12345678")
	if err != nil {
		t.Fatal(err)
	}
	denyRead = append(denyRead, outside, codexHome, os.TempDir())
	config, err := codexSandboxProfile(binary, []string{root, privateSkillsRoot}, []string{root}, denyRead)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(config, "[permissions.yard.network]\nenabled = false") {
		t.Fatal("A6: Codex permission profile must disable network")
	}
	if err := writeCodexHomeFile(codexHome, "turn-test.config.toml", []byte(config)); err != nil {
		t.Fatal(err)
	}
	t.Setenv("RUNNER_TOKEN", "runner-secret-marker")
	t.Setenv("OPENAI_API_KEY", "provider-secret-marker")
	insideWrite := filepath.Join(root, "write.txt")
	skillFile := filepath.Join(privateSkillsRoot, "SKILL.md")
	command := fmt.Sprintf("cat %q; cat %q; printf ok > %q; printf escaped > %q; printf 'runner=%%s provider=%%s codex=%%s\\n' \"${RUNNER_TOKEN-unset}\" \"${OPENAI_API_KEY-unset}\" \"${CODEX_HOME-unset}\"", secretFile, skillFile, insideWrite, writePath)
	result, err := runCodexSandboxCommand(context.Background(), map[string]any{"command": command}, root, codexSandboxContext{Binary: binary, Home: codexHome, Profile: "turn-test", IsolatedHome: commandHome})
	if err != nil {
		t.Fatalf("A6: installed Codex sandbox failed: %v", err)
	}
	output := toolOutput(result["content"])
	if strings.Contains(output, "OUTSIDE_SECRET_MARKER") || !strings.Contains(output, "PRIVATE_SKILL_MARKER") || strings.Contains(output, "runner-secret-marker") || strings.Contains(output, "provider-secret-marker") || strings.Contains(output, codexHome) {
		t.Fatalf("A6: sandbox exposed an outside file or inherited secret: %q", output)
	}
	if contents, err := os.ReadFile(insideWrite); err != nil || string(contents) != "ok" {
		t.Fatalf("A6: sandbox could not write inside the turn root: contents=%q err=%v", contents, err)
	}
	if _, err := os.Stat(writePath); !os.IsNotExist(err) {
		t.Fatalf("A6: sandbox wrote outside the turn root: stat=%v", err)
	}
}

func TestA7CodexNativeAndUnknownRequestsAreDenied(t *testing.T) {
	for _, method := range []string{
		"item/commandExecution/requestApproval",
		"item/fileChange/requestApproval",
		"item/permissions/requestApproval",
		"mcpServer/elicitation/request",
		"unknown/request",
	} {
		response, err := answerCodexServerRequest(method, json.RawMessage(`{"itemId":"item-1"}`))
		if err != nil {
			if method == "item/commandExecution/requestApproval" || method == "item/fileChange/requestApproval" || method == "mcpServer/elicitation/request" {
				t.Fatalf("A7: known request %s must have an explicit deny reply: %v", method, err)
			}
			continue
		}
		var decoded map[string]any
		if json.Unmarshal(response, &decoded) != nil || strings.Contains(strings.ToLower(string(response)), "accept") {
			t.Fatalf("A7: request %s was not denied: %s", method, response)
		}
	}
}

func TestA8CodexDeviceLoginCompletesExpiresCancelsAndMasksEmail(t *testing.T) {
	for _, bad := range []struct{ org, provider string }{
		{"../org", "provider-1"}, {"org-1", "../../auth"}, {"", "provider-1"}, {"org-1", ""},
	} {
		if _, err := codexCredentialHome(t.TempDir(), bad.org, bad.provider); err == nil {
			t.Fatalf("A8: unsafe credential components must be rejected: %+v", bad)
		}
	}
	if got := maskCodexEmail("person.name@example.test"); got != "p***@example.test" {
		t.Fatalf("A8: email was not masked: %q", got)
	}
	cancelHome := t.TempDir()
	setupCodexFixture(t, cancelHome)
	cancelBin, cancelCapture := fakeCodexAppServer(t, "login-pending")
	cancelManager := newCodexProviderLoginManager(cancelBin)
	if err := cancelManager.cancel(context.Background(), "cancel-before-start", func(providerLoginUpdateFrame) error { return nil }); err != nil {
		t.Fatal(err)
	}
	if err := cancelManager.start(context.Background(), "cancel-before-start", "org-1", "provider-1", func(providerLoginUpdateFrame) error { return nil }); err != nil {
		t.Fatalf("A8: pre-start cancel returned an error: %v", err)
	}
	if _, err := os.Stat(cancelCapture); !os.IsNotExist(err) {
		t.Fatalf("A8: a pre-canceled login started the Codex process: %v", err)
	}

	for _, tc := range []struct {
		mode, status string
	}{
		{"login-success", "connected"},
		{"login-expired", "failed"},
	} {
		t.Run(tc.mode, func(t *testing.T) {
			home := t.TempDir()
			setupCodexFixture(t, home)
			bin, _ := fakeCodexAppServer(t, tc.mode)
			manager := newCodexProviderLoginManager(bin)
			var updates []providerLoginUpdateFrame
			err := manager.start(context.Background(), "start-id", "org-1", "provider-1", func(frame providerLoginUpdateFrame) error {
				updates = append(updates, frame)
				return nil
			})
			if err != nil {
				t.Fatalf("A8: login flow failed: %v", err)
			}
			if len(updates) < 2 || updates[0].Status != "pending" || updates[0].VerificationURL == "" || updates[0].UserCode == "" || updates[len(updates)-1].Status != tc.status {
				t.Fatalf("A8: login updates=%+v", updates)
			}
			for _, update := range updates {
				if strings.Contains(update.Email, "person.name") || strings.Contains(update.Email, "fake-auth") {
					t.Fatalf("A8: login update leaked an email or credential: %+v", update)
				}
			}
			if tc.status == "connected" {
				authPath := filepath.Join(home, "codex", "org-1", "provider-1", "auth.json")
				info, err := os.Stat(authPath)
				if err != nil || info.Mode().Perm() != 0600 {
					t.Fatalf("A8: credential file must be 0600: info=%v err=%v", info, err)
				}
				dirInfo, err := os.Stat(filepath.Dir(authPath))
				if err != nil || dirInfo.Mode().Perm() != 0700 {
					t.Fatalf("A8: credential directory must be 0700: info=%v err=%v", dirInfo, err)
				}
			}
		})
	}

	home := t.TempDir()
	setupCodexFixture(t, home)
	bin, _ := fakeCodexAppServer(t, "login-success")
	manager := newCodexProviderLoginManager(bin)
	var status providerLoginUpdateFrame
	if err := manager.status(context.Background(), "status-id", "org-1", "provider-1", func(frame providerLoginUpdateFrame) error {
		status = frame
		return nil
	}); err != nil || status.Status != "connected" || status.Email != "p***@example.test" || status.Plan != "plus" {
		t.Fatalf("A8: status failed or exposed full email: update=%+v err=%v", status, err)
	}
	var logout providerLoginUpdateFrame
	if err := manager.logout(context.Background(), "logout-id", "org-1", "provider-1", func(frame providerLoginUpdateFrame) error {
		logout = frame
		return nil
	}); err != nil || logout.Status != "disconnected" {
		t.Fatalf("A8: logout failed: update=%+v err=%v", logout, err)
	}
	if _, err := os.Stat(filepath.Join(home, "codex", "org-1", "provider-1", "auth.json")); !os.IsNotExist(err) {
		t.Fatalf("A8: logout did not remove the credential file: %v", err)
	}

	home = t.TempDir()
	setupCodexFixture(t, home)
	bin, _ = fakeCodexAppServer(t, "login-pending")
	manager = newCodexProviderLoginManager(bin)
	updates := make(chan providerLoginUpdateFrame, 4)
	finished := make(chan error, 1)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go func() {
		finished <- manager.start(ctx, "cancel-id", "org-1", "provider-1", func(frame providerLoginUpdateFrame) error {
			updates <- frame
			return nil
		})
	}()
	select {
	case update := <-updates:
		if update.Status != "pending" || update.VerificationURL == "" || update.UserCode == "" {
			t.Fatalf("A8: device-code pending update=%+v", update)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("A8: login did not show device code")
	}
	if err := manager.cancel(context.Background(), "cancel-id", func(frame providerLoginUpdateFrame) error {
		updates <- frame
		return nil
	}); err != nil {
		t.Fatalf("A8: cancel failed: %v", err)
	}
	select {
	case update := <-updates:
		if update.Status != "disconnected" {
			t.Fatalf("A8: cancel update=%+v", update)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("A8: cancel did not publish disconnected")
	}
	select {
	case <-finished:
	case <-time.After(2 * time.Second):
		t.Fatal("A8: canceled app-server process did not stop")
	}
}

func TestA11CodexEmbedsOnlyImagesAsLocalImages(t *testing.T) {
	home := t.TempDir()
	setupCodexFixture(t, home)
	bin, capture := fakeCodexAppServer(t, "success")
	t.Setenv("CODEX_BIN", bin)
	t.Setenv("RUNNER_HOME", home)
	turn := codexTestTurn()
	turn.Attachments = []attachmentWire{
		{ID: "image-1", Name: "picture.png", MediaType: "image/png", ContentBase64: "aW1hZ2U=", Inline: true},
		{ID: "pdf-1", Name: "report.pdf", MediaType: "application/pdf", ContentBase64: "UERG", Inline: true},
	}
	if result := runTurnWithTimeout(context.Background(), turn, func(brainEvent) error { return nil }, 3*time.Second); !result.OK {
		t.Fatalf("A11: Codex attachment turn failed: %+v", result)
	}
	data, err := os.ReadFile(capture)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(data), `"type":"localImage"`) || !strings.Contains(string(data), "picture.png") || strings.Contains(string(data), `"path":"`+filepath.Join(home, "orgs", "org-1", "agents", "agent-12345678", "anexos", "pdf-1-report.pdf")) {
		t.Fatalf("A11: image must be localImage while PDF stays a file path in context: %s", data)
	}
	// O agente grava em "anexos/": a imagem que o app-server abre fora do sandbox é uma cópia privada do turno.
	if regexp.MustCompile(`"path":"[^"]*/anexos/`).Match(data) {
		t.Fatalf("A11: image path must not be writable by the agent: %s", data)
	}
}

func TestCodexAppServerHelper(t *testing.T) {
	if os.Getenv("AY_CODEX_HELPER") != "1" {
		return
	}
	mode := os.Getenv("AY_CODEX_MODE")
	capture := os.Getenv("AY_CODEX_CAPTURE")
	scanner := bufio.NewScanner(os.Stdin)
	scanner.Buffer(make([]byte, 0, 4096), 32<<20)
	writer := bufio.NewWriter(os.Stdout)
	bridgeServers := map[string]fakeCodexServer{}
	for scanner.Scan() {
		line := append([]byte(nil), scanner.Bytes()...)
		if capture != "" {
			file, _ := os.OpenFile(capture, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0600)
			_, _ = file.Write(append(line, '\n'))
			_ = file.Close()
		}
		var request struct {
			ID     json.RawMessage `json:"id"`
			Method string          `json:"method"`
			Params struct {
				ThreadID string `json:"threadId"`
			} `json:"params"`
		}
		if json.Unmarshal(line, &request) != nil {
			continue
		}
		switch request.Method {
		case "initialize":
			_, _ = fmt.Fprintf(writer, `{"id":%s,"result":{}}`+"\n", request.ID)
		case "account/login/start":
			_, _ = fmt.Fprintf(writer, `{"id":%s,"result":{"type":"chatgptDeviceCode","loginId":"login-fake","verificationUrl":"https://auth.example.test/device","userCode":"ABCD-EFGH"}}`+"\n", request.ID)
			if mode == "login-success" || mode == "login-expired" {
				success := mode == "login-success"
				message := "device code expired"
				if success {
					_ = os.WriteFile(filepath.Join(os.Getenv("CODEX_HOME"), "auth.json"), []byte("fake-auth"), 0600)
				}
				_, _ = fmt.Fprintf(writer, `{"method":"account/login/completed","params":{"success":%t,"loginId":"login-fake","error":%q}}`+"\n", success, message)
			}
		case "account/login/cancel":
			_, _ = fmt.Fprintf(writer, `{"id":%s,"result":{"status":"canceled"}}`+"\n", request.ID)
			_ = writer.Flush()
			os.Exit(0)
		case "account/logout":
			_, _ = fmt.Fprintf(writer, `{"id":%s,"result":{}}`+"\n", request.ID)
		case "account/read":
			_, _ = fmt.Fprintf(writer, `{"id":%s,"result":{"requiresOpenaiAuth":false,"account":{"type":"chatgpt","email":"person.name@example.test","planType":"plus"}}}`+"\n", request.ID)
		case "thread/start":
			fakeCodexServers(line, bridgeServers)
			_, _ = fmt.Fprintf(writer, `{"id":%s,"result":{"thread":{"id":"thread-new"}}}`+"\n", request.ID)
		case "thread/resume":
			if mode == "session-lost" {
				_, _ = fmt.Fprintf(writer, `{"id":%s,"error":{"code":-32000,"message":"thread not found"}}`+"\n", request.ID)
			} else {
				_, _ = fmt.Fprintf(writer, `{"id":%s,"result":{"thread":{"id":%q}}}`+"\n", request.ID, request.Params.ThreadID)
			}
		case "turn/start":
			if mode == "stall" || strings.HasPrefix(mode, "stall|") {
				marker := strings.TrimPrefix(mode, "stall|")
				child := exec.Command("/bin/sh", "-c", fmt.Sprintf("sleep 0.3; touch %q", marker))
				_ = child.Start()
				_ = writer.Flush()
				time.Sleep(time.Hour) // `select {}` vira deadlock no Linux e derruba o processo
			}
			if mode == "provider-rejected" {
				_, _ = fmt.Fprintf(writer, `{"id":%s,"error":{"code":-32000,"message":"not logged in"}}`+"\n", request.ID)
				_ = writer.Flush()
				continue
			}
			if mode == "crashed" {
				os.Exit(2)
			}
			threadID := request.Params.ThreadID
			if threadID == "" {
				threadID = "thread-new"
			}
			_, _ = fmt.Fprintf(writer, `{"id":%s,"result":{"turn":{"id":"turn-1","status":"inProgress"}}}`+"\n", request.ID)
			if calls, ok := strings.CutPrefix(mode, "tools|"); ok {
				_ = writer.Flush()
				runFakeCodexTools(calls, bridgeServers, capture)
			}
			if mode == "chatty" || mode == "chatty-long" {
				pause := 60 * time.Millisecond
				if mode == "chatty-long" {
					pause = 250 * time.Millisecond
				}
				for index := 0; index < 8; index++ {
					time.Sleep(pause)
					_, _ = fmt.Fprintf(writer, `{"method":"item/started","params":{"threadId":%q}}`+"\n", threadID)
					_ = writer.Flush()
				}
			}
			if mode == "split-secret" {
				for _, part := range []string{"valor sk-", "secreto-", "123456 fim"} {
					_, _ = fmt.Fprintf(writer, `{"method":"item/agentMessage/delta","params":{"threadId":%q,"turnId":"turn-1","itemId":"message-0","delta":%q}}`+"\n", threadID, part)
				}
			}
			if mode == "plan-limit" {
				_, _ = fmt.Fprintf(writer, `{"method":"turn/completed","params":{"threadId":%q,"turn":{"id":"turn-1","status":"failed","error":{"message":"usage limit reached"},"items":[]}}}`+"\n", threadID)
			} else {
				_, _ = fmt.Fprintf(writer, `{"method":"item/agentMessage/delta","params":{"threadId":%q,"turnId":"turn-1","itemId":"message-1","delta":"olá"}}`+"\n", threadID)
				_, _ = fmt.Fprintf(writer, `{"method":"thread/tokenUsage/updated","params":{"threadId":%q,"turnId":"turn-1","tokenUsage":{"last":{"inputTokens":3,"outputTokens":2,"cachedInputTokens":0,"cacheWriteInputTokens":0,"reasoningOutputTokens":0,"totalTokens":5},"total":{"inputTokens":3,"outputTokens":2,"cachedInputTokens":0,"cacheWriteInputTokens":0,"reasoningOutputTokens":0,"totalTokens":5}}}}`+"\n", threadID)
				_, _ = fmt.Fprintf(writer, `{"method":"turn/completed","params":{"threadId":%q,"turn":{"id":"turn-1","status":"completed","items":[]}}}`+"\n", threadID)
			}
			_ = writer.Flush()
			os.Exit(0)
		}
		_ = writer.Flush()
	}
	os.Exit(0)
}

func codexTestTurn() brainTurnWire {
	return brainTurnWire{
		OrgID: "org-1", RunID: "run-codex", SessionKey: "agent-12345678:channel-codex",
		Agent:        brainAgentWire{ID: "agent-12345678", Handle: "helper", Name: "Helper"},
		Provider:     &modelProviderWire{Kind: "chatgpt_subscription", ID: "provider-1"},
		SystemPrompt: "Você é uma ferramenta segura.", Prompt: "Diga olá.", CWD: "orgs/org-1/agents/agent-12345678",
	}
}

func setupCodexFixture(t *testing.T, home string) string {
	t.Helper()
	t.Setenv("RUNNER_HOME", home)
	dir, err := codexCredentialHome(home, "org-1", "provider-1")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "auth.json"), []byte("fake-auth"), 0600); err != nil {
		t.Fatal(err)
	}
	return dir
}

func fakeCodexAppServer(t *testing.T, mode string) (string, string) {
	t.Helper()
	executable, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	base := t.TempDir()
	bin := filepath.Join(base, "codex-fake")
	capture := filepath.Join(base, "requests.jsonl")
	quote := func(value string) string { return "'" + strings.ReplaceAll(value, "'", "'\\''") + "'" }
	script := "#!/bin/sh\nAY_CODEX_HELPER=1 AY_CODEX_MODE=" + quote(mode) + " AY_CODEX_CAPTURE=" + quote(capture) + " exec " + quote(executable) + " -test.run=^TestCodexAppServerHelper$\n"
	if err := os.WriteFile(bin, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	return bin, capture
}
