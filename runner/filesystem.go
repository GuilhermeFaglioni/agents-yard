package main

import (
	"encoding/base64"
	"errors"
	"os"
	"path/filepath"

	"github.com/agents-yard/runner/workspace"
)

type fsOperationFrame struct {
	Type  string `json:"type"`
	ID    string `json:"id"`
	OrgID string `json:"orgId"`
	Root  struct {
		Kind string `json:"kind"`
		ID   string `json:"id,omitempty"`
	} `json:"root"`
	Path          string `json:"path"`
	From          string `json:"from"`
	To            string `json:"to"`
	ContentBase64 string `json:"contentBase64"`
}

type fsOperationResult struct {
	Type   string          `json:"type"`
	ID     string          `json:"id"`
	OK     bool            `json:"ok"`
	Result any             `json:"result,omitempty"`
	Error  *fsOperationErr `json:"error,omitempty"`
}

type fsOperationErr struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

type fsEntryWire struct {
	Name       string `json:"name"`
	Kind       string `json:"kind"`
	Size       int64  `json:"size"`
	ModifiedAt string `json:"modifiedAt"`
}

func handleFSOperation(request fsOperationFrame) fsOperationResult {
	response := fsOperationResult{Type: "fs.result", ID: request.ID}
	if request.OrgID == "" {
		return fsFailure(response, "invalid_path", "organization id is required")
	}
	root := workspace.Root{Kind: request.Root.Kind, ID: request.Root.ID}
	home := runnerHome()
	switch request.Type {
	case "fs.list":
		entries, err := workspace.List(home, request.OrgID, root, request.Path)
		if err != nil {
			return fsError(response, err)
		}
		wireEntries := make([]fsEntryWire, 0, len(entries))
		for _, entry := range entries {
			wireEntries = append(wireEntries, wireEntry(entry))
		}
		response.OK = true
		response.Result = map[string]any{"entries": wireEntries}
	case "fs.read":
		contents, err := workspace.Read(home, request.OrgID, root, request.Path)
		if err != nil {
			return fsError(response, err)
		}
		response.OK = true
		response.Result = map[string]any{
			"contentBase64": base64.StdEncoding.EncodeToString(contents),
			"size":          len(contents),
		}
	case "fs.write":
		if len(request.ContentBase64) > 13_981_016 {
			return fsFailure(response, "too_large", "file exceeds 10 MiB")
		}
		contents, err := base64.StdEncoding.Strict().DecodeString(request.ContentBase64)
		if err != nil {
			return fsFailure(response, "invalid_path", "contentBase64 is invalid")
		}
		entry, err := workspace.Write(home, request.OrgID, root, request.Path, contents)
		if err != nil {
			return fsError(response, err)
		}
		response.OK = true
		response.Result = map[string]any{"file": wireEntry(entry)}
	case "fs.delete":
		if err := workspace.Delete(home, request.OrgID, root, request.Path); err != nil {
			return fsError(response, err)
		}
		response.OK = true
		response.Result = map[string]any{}
	case "fs.mkdir":
		entry, err := workspace.Mkdir(home, request.OrgID, root, request.Path)
		if err != nil {
			return fsError(response, err)
		}
		response.OK = true
		response.Result = map[string]any{"entry": wireEntry(entry)}
	case "fs.move":
		if err := workspace.Move(home, request.OrgID, root, request.From, request.To); err != nil {
			return fsError(response, err)
		}
		response.OK = true
		response.Result = map[string]string{"from": request.From, "to": request.To}
	default:
		return fsFailure(response, "invalid_path", "unsupported filesystem operation")
	}
	return response
}

func runnerHome() string {
	if home := os.Getenv("RUNNER_HOME"); home != "" {
		return home
	}
	return filepath.Join(userHome(), ".agents-yard-runner")
}

func wireEntry(entry workspace.Entry) fsEntryWire {
	return fsEntryWire{
		Name:       entry.Name,
		Kind:       entry.Kind,
		Size:       entry.Size,
		ModifiedAt: entry.ModifiedAt,
	}
}

func fsError(response fsOperationResult, err error) fsOperationResult {
	var fileError *workspace.Error
	if errors.As(err, &fileError) {
		return fsFailure(response, fileError.Code, fileError.Message)
	}
	return fsFailure(response, "internal", "filesystem operation failed")
}

func fsFailure(response fsOperationResult, code, message string) fsOperationResult {
	response.OK = false
	response.Error = &fsOperationErr{Code: code, Message: message}
	return response
}
