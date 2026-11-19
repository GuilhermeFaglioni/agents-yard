package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
)

func TestV7FilesystemOperationsUseAuthenticatedOrganizationRoots(t *testing.T) {
	runnerHome := t.TempDir()
	t.Setenv("RUNNER_HOME", runnerHome)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := websocket.Accept(w, r, nil)
		if err != nil {
			return
		}
		defer conn.Close(websocket.StatusNormalClosure, "test complete")
		_ = runConnection(r.Context(), conn)
	}))
	defer server.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	conn, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(server.URL, "http"), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close(websocket.StatusNormalClosure, "test complete")

	writeFSRequest(t, conn, map[string]any{
		"type": "fs.write", "id": "write-1", "orgId": "org-1",
		"root": map[string]string{"kind": "workspace"}, "path": "notes.txt",
		"contentBase64": "c2hhcmVk",
	})
	writeResult := readFSResult(t, conn)
	if writeResult.ID != "write-1" || !writeResult.OK {
		t.Fatalf("workspace write failed: %+v", writeResult)
	}

	writeFSRequest(t, conn, map[string]any{
		"type": "fs.read", "id": "read-1", "orgId": "org-1",
		"root": map[string]string{"kind": "workspace"}, "path": "notes.txt",
	})
	readResult := readFSResult(t, conn)
	if readResult.ID != "read-1" || !readResult.OK {
		t.Fatalf("workspace read failed: %+v", readResult)
	}
	var readPayload struct {
		ContentBase64 string `json:"contentBase64"`
		Size          int    `json:"size"`
	}
	if err := json.Unmarshal(readResult.Result, &readPayload); err != nil || readPayload.ContentBase64 != "c2hhcmVk" || readPayload.Size != 6 {
		t.Fatalf("unexpected read result: %s (%v)", readResult.Result, err)
	}

	writeFSRequest(t, conn, map[string]any{
		"type": "fs.read", "id": "isolated-1", "orgId": "org-2",
		"root": map[string]string{"kind": "workspace"}, "path": "notes.txt",
	})
	isolatedResult := readFSResult(t, conn)
	if isolatedResult.ID != "isolated-1" || isolatedResult.OK || isolatedResult.Error == nil || isolatedResult.Error.Code != "not_found" {
		t.Fatalf("organization two must not read organization one's file: %+v", isolatedResult)
	}
}

type fsTestResult struct {
	Type   string          `json:"type"`
	ID     string          `json:"id"`
	OK     bool            `json:"ok"`
	Result json.RawMessage `json:"result"`
	Error  *struct {
		Code    string `json:"code"`
		Message string `json:"message"`
	} `json:"error"`
}

func writeFSRequest(t *testing.T, conn *websocket.Conn, frame map[string]any) {
	t.Helper()
	data, err := json.Marshal(frame)
	if err != nil {
		t.Fatal(err)
	}
	if err := conn.Write(context.Background(), websocket.MessageText, data); err != nil {
		t.Fatal(err)
	}
}

func readFSResult(t *testing.T, conn *websocket.Conn) fsTestResult {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	for {
		_, data, err := conn.Read(ctx)
		if err != nil {
			t.Fatal(err)
		}
		var result fsTestResult
		if err := json.Unmarshal(data, &result); err != nil {
			t.Fatal(err)
		}
		if result.Type == "fs.result" {
			return result
		}
	}
}
