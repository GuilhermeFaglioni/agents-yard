package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"syscall"
	"time"

	"golang.org/x/sys/unix"
)

type codexToolExecute func(context.Context, string, any) (map[string]any, error)
type codexToolExchange func(context.Context, string, string, any, string) (json.RawMessage, error)

func codexToolsForTurn(turn brainTurnWire) []string {
	known := []string{"Bash", "Read", "Write", "Edit", "Glob", "Grep"}
	if turn.Tools != nil {
		allowed := make(map[string]bool, len(turn.Tools))
		for _, name := range turn.Tools {
			allowed[name] = true
		}
		known = slicesDeleteUnless(known, allowed)
	}
	if turn.Verify {
		known = slicesDeleteUnless(known, map[string]bool{"Bash": true, "Read": true, "Glob": true, "Grep": true})
	}
	return known
}

func slicesDeleteUnless(names []string, allowed map[string]bool) []string {
	result := make([]string, 0, len(names))
	for _, name := range names {
		if allowed[name] {
			result = append(result, name)
		}
	}
	return result
}

func invokeCodexTool(ctx context.Context, turn brainTurnWire, workDir, name string, input any, exchange codexToolExchange, execute codexToolExecute) (map[string]any, error) {
	allowed := false
	for _, tool := range codexToolsForTurn(turn) {
		allowed = allowed || tool == name
	}
	if !allowed {
		return nil, fmt.Errorf("tool is not enabled for this turn")
	}
	if exchange == nil {
		return nil, fmt.Errorf("permission service is unavailable")
	}
	permissionCtx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	permission, err := exchange(permissionCtx, "permission", name, input, workDir)
	if err != nil {
		return nil, fmt.Errorf("permission request failed")
	}
	if ctx.Err() != nil || permissionCtx.Err() != nil {
		return nil, context.Canceled
	}
	var decision struct {
		Behavior     string          `json:"behavior"`
		UpdatedInput json.RawMessage `json:"updatedInput"`
	}
	if json.Unmarshal(permission, &decision) != nil || decision.Behavior != "allow" || len(decision.UpdatedInput) == 0 || string(decision.UpdatedInput) == "null" {
		return nil, fmt.Errorf("tool permission was not approved")
	}
	var updatedInput map[string]any
	if json.Unmarshal(decision.UpdatedInput, &updatedInput) != nil || updatedInput == nil {
		return nil, fmt.Errorf("approved tool input is invalid")
	}
	if updatedInput["dangerouslyDisableSandbox"] == true {
		return nil, fmt.Errorf("Codex tools cannot disable the sandbox")
	}
	if execute == nil {
		return nil, fmt.Errorf("tool executor is unavailable")
	}
	return execute(ctx, name, updatedInput)
}

type codexMCPRequest struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Method  string          `json:"method"`
	Params  struct {
		Name      string `json:"name"`
		Arguments any    `json:"arguments"`
	} `json:"params"`
}

func startCodexMCP(toolNames []string, invoke func(context.Context, string, any) (map[string]any, error)) (*localMCP, string, string, error) {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, "", "", err
	}
	secretBytes := make([]byte, 32)
	if _, err := rand.Read(secretBytes); err != nil {
		_ = listener.Close()
		return nil, "", "", err
	}
	secret := hex.EncodeToString(secretBytes)
	bridge := &localMCP{listener: listener, secret: secret}
	toolSet := map[string]bool{}
	for _, name := range toolNames {
		if !isCodexTool(name) || toolSet[name] {
			_ = listener.Close()
			return nil, "", "", fmt.Errorf("invalid Codex tool set")
		}
		toolSet[name] = true
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/mcp", func(w http.ResponseWriter, r *http.Request) {
		provided, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
		providedHash, expectedHash := sha256.Sum256([]byte(provided)), sha256.Sum256([]byte(secret))
		if !ok || subtle.ConstantTimeCompare(providedHash[:], expectedHash[:]) != 1 {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		if r.Method != http.MethodPost {
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		body, err := io.ReadAll(io.LimitReader(r.Body, 2<<20))
		if err != nil || len(body) >= 2<<20 {
			http.Error(w, "bad request", http.StatusBadRequest)
			return
		}
		var request codexMCPRequest
		if json.Unmarshal(body, &request) != nil || request.JSONRPC != "2.0" || request.Method == "" {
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
		case "tools/list":
			tools := make([]map[string]any, 0, len(toolNames))
			for _, name := range toolNames {
				tools = append(tools, codexMCPToolDefinition(name))
			}
			result = map[string]any{"tools": tools}
		case "tools/call":
			if !toolSet[request.Params.Name] {
				writeMCPError(w, request.ID, fmt.Errorf("tool unavailable"))
				return
			}
			callCtx, cancel := context.WithTimeout(r.Context(), 10*time.Minute)
			toolResult, callErr := invoke(callCtx, request.Params.Name, request.Params.Arguments)
			cancel()
			if callErr != nil {
				result = codexToolFailure(callErr)
			} else {
				result = toolResult
			}
		case "ping":
			result = map[string]any{}
		default:
			writeMCPError(w, request.ID, fmt.Errorf("method not found"))
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"jsonrpc": "2.0", "id": request.ID, "result": result})
	})
	bridge.server = &http.Server{Handler: mux, ReadHeaderTimeout: 5 * time.Second}
	go func() { _ = bridge.server.Serve(listener) }()
	return bridge, fmt.Sprintf("http://127.0.0.1:%d/mcp", listener.Addr().(*net.TCPAddr).Port), secret, nil
}

func isCodexTool(name string) bool {
	switch name {
	case "Bash", "Read", "Write", "Edit", "Glob", "Grep":
		return true
	default:
		return false
	}
}

func codexMCPToolDefinition(name string) map[string]any {
	properties := map[string]any{}
	required := []string{}
	addString := func(key, description string, isRequired bool) {
		properties[key] = map[string]any{"type": "string", "description": description}
		if isRequired {
			required = append(required, key)
		}
	}
	switch name {
	case "Bash":
		addString("command", "Shell command to execute", true)
		addString("description", "Short command description", false)
		properties["timeout"] = map[string]any{"type": "number"}
		properties["dangerouslyDisableSandbox"] = map[string]any{"type": "boolean"}
	case "Read":
		addString("file_path", "Absolute or turn-relative file path", true)
		properties["offset"] = map[string]any{"type": "integer"}
		properties["limit"] = map[string]any{"type": "integer"}
	case "Write":
		addString("file_path", "Absolute or turn-relative file path", true)
		addString("content", "Complete file contents", true)
	case "Edit":
		addString("file_path", "Absolute or turn-relative file path", true)
		addString("old_string", "Exact text to replace", true)
		addString("new_string", "Replacement text", true)
		properties["replace_all"] = map[string]any{"type": "boolean"}
	case "Glob":
		addString("pattern", "File glob pattern", true)
		addString("path", "Directory to search", false)
	case "Grep":
		addString("pattern", "Regular expression to search", true)
		addString("path", "File or directory to search", false)
		addString("glob", "Optional file glob filter", false)
		properties["output_mode"] = map[string]any{"type": "string", "enum": []string{"content", "files_with_matches", "count"}}
		properties["context_lines"] = map[string]any{"type": "integer"}
		properties["case_sensitive"] = map[string]any{"type": "boolean"}
	}
	return map[string]any{
		"name":        name,
		"description": "Agents Yard " + name + " tool. All access is checked by the runner.",
		"inputSchema": map[string]any{"type": "object", "properties": properties, "required": required, "additionalProperties": false},
	}
}

func codexToolFailure(err error) map[string]any {
	message := err.Error()
	if message == "" {
		message = "tool request failed"
	}
	return map[string]any{"content": []any{map[string]any{"type": "text", "text": message}}, "isError": true}
}

func executeCodexTool(ctx context.Context, name string, input any, workDir string, readRoots, writeRoots []string, sandbox ...codexSandboxContext) (map[string]any, error) {
	arguments, ok := input.(map[string]any)
	if !ok {
		return nil, fmt.Errorf("tool input must be an object")
	}
	switch name {
	case "Bash":
		if len(sandbox) == 0 {
			return nil, fmt.Errorf("Codex sandbox is unavailable")
		}
		return runCodexSandboxCommand(ctx, arguments, workDir, sandbox[0])
	case "Read":
		return codexRead(arguments, workDir, readRoots)
	case "Write":
		return codexWrite(arguments, workDir, writeRoots)
	case "Edit":
		return codexEdit(arguments, workDir, writeRoots)
	case "Glob":
		return codexGlob(arguments, workDir, readRoots)
	case "Grep":
		return codexGrep(arguments, workDir, readRoots)
	default:
		return nil, fmt.Errorf("unsupported Codex tool")
	}
}

type codexSandboxContext struct {
	Binary       string
	Home         string
	Profile      string
	IsolatedHome string
	Verify       bool
}

var codexImageExt = map[string]string{".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp"}
var codexGrepLimit = 1 << 20
var codexMIMEImagePattern = regexp.MustCompile(`^image/(png|jpeg|gif|webp)$`)

func codexRead(input map[string]any, workDir string, roots []string) (map[string]any, error) {
	filePath, ok := input["file_path"].(string)
	if !ok || filePath == "" {
		return nil, fmt.Errorf("file_path is required")
	}
	contents, absolute, err := readCodexFile(filePath, workDir, roots)
	if err != nil {
		return nil, err
	}
	if len(contents) > 10<<20 {
		return nil, fmt.Errorf("file exceeds 10 MiB")
	}
	extension := strings.ToLower(filepath.Ext(absolute))
	if mime := codexImageExt[extension]; mime != "" {
		return map[string]any{"content": []any{map[string]any{"type": "image", "data": base64.StdEncoding.EncodeToString(contents), "mimeType": mime}}}, nil
	}
	text := string(contents)
	if strings.IndexByte(text, 0) >= 0 {
		return nil, fmt.Errorf("binary file is not a supported image")
	}
	lines := strings.Split(text, "\n")
	start := integerArg(input["offset"], 1)
	if start < 1 {
		start = 1
	}
	limit := integerArg(input["limit"], len(lines))
	if limit < 1 {
		return nil, fmt.Errorf("limit must be positive")
	}
	if start > len(lines) {
		return map[string]any{"content": []any{map[string]any{"type": "text", "text": ""}}}, nil
	}
	end := start - 1 + limit
	if end > len(lines) {
		end = len(lines)
	}
	var output strings.Builder
	for index := start - 1; index < end; index++ {
		fmt.Fprintf(&output, "%d\t%s", index+1, lines[index])
		if index+1 < end {
			output.WriteByte('\n')
		}
	}
	return map[string]any{"content": []any{map[string]any{"type": "text", "text": output.String()}}}, nil
}

func codexWrite(input map[string]any, workDir string, roots []string) (map[string]any, error) {
	filePath, _ := input["file_path"].(string)
	contents, ok := input["content"].(string)
	if filePath == "" || !ok || len(contents) > 10<<20 {
		return nil, fmt.Errorf("file_path and content are required; file limit is 10 MiB")
	}
	if err := writeCodexFile(filePath, workDir, roots, []byte(contents)); err != nil {
		return nil, err
	}
	return map[string]any{"content": []any{map[string]any{"type": "text", "text": "File written successfully."}}}, nil
}

func codexEdit(input map[string]any, workDir string, roots []string) (map[string]any, error) {
	filePath, _ := input["file_path"].(string)
	oldText, oldOK := input["old_string"].(string)
	newText, newOK := input["new_string"].(string)
	if filePath == "" || !oldOK || !newOK || oldText == "" {
		return nil, fmt.Errorf("file_path, old_string, and new_string are required")
	}
	contents, _, err := readCodexFile(filePath, workDir, roots)
	if err != nil {
		return nil, err
	}
	text := string(contents)
	count := strings.Count(text, oldText)
	replaceAll, _ := input["replace_all"].(bool)
	if count == 0 || (!replaceAll && count != 1) {
		return nil, fmt.Errorf("old_string must match exactly once unless replace_all is true")
	}
	if replaceAll {
		text = strings.ReplaceAll(text, oldText, newText)
	} else {
		text = strings.Replace(text, oldText, newText, 1)
	}
	if len(text) > 10<<20 {
		return nil, fmt.Errorf("file exceeds 10 MiB")
	}
	if err := writeCodexFile(filePath, workDir, roots, []byte(text)); err != nil {
		return nil, err
	}
	return map[string]any{"content": []any{map[string]any{"type": "text", "text": "File edited successfully."}}}, nil
}

func integerArg(value any, fallback int) int {
	switch typed := value.(type) {
	case float64:
		return int(typed)
	case int:
		return typed
	default:
		return fallback
	}
}

func resolveCodexPath(filePath, workDir string, roots []string) (string, string, error) {
	if filePath == "" || strings.IndexByte(filePath, 0) >= 0 {
		return "", "", fmt.Errorf("invalid file path")
	}
	absolute := filePath
	if !filepath.IsAbs(absolute) {
		absolute = filepath.Join(workDir, absolute)
	}
	absolute, err := filepath.Abs(absolute)
	if err != nil {
		return "", "", err
	}
	absolute = filepath.Clean(absolute)
	for _, root := range roots {
		rootAbs, err := filepath.Abs(root)
		if err != nil {
			continue
		}
		rootAbs = filepath.Clean(rootAbs)
		if !withinPath(rootAbs, absolute) {
			continue
		}
		relative, err := filepath.Rel(rootAbs, absolute)
		if err != nil || relative == ".." || strings.HasPrefix(relative, ".."+string(filepath.Separator)) {
			continue
		}
		return rootAbs, relative, nil
	}
	return "", "", fmt.Errorf("path is outside the turn's allowed roots")
}

func openCodexDir(root, relative string) (int, error) {
	fd, err := unix.Open(root, unix.O_RDONLY|unix.O_DIRECTORY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
	if err != nil {
		return -1, err
	}
	if relative == "." || relative == "" {
		return fd, nil
	}
	parts := strings.Split(filepath.Clean(relative), string(filepath.Separator))
	for _, part := range parts {
		if part == "" || part == "." || part == ".." {
			unix.Close(fd)
			return -1, fmt.Errorf("invalid path component")
		}
		next, openErr := unix.Openat(fd, part, unix.O_RDONLY|unix.O_DIRECTORY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
		unix.Close(fd)
		if openErr != nil {
			return -1, openErr
		}
		fd = next
	}
	return fd, nil
}

func codexPathStat(root, relative string) (unix.Stat_t, error) {
	if relative == "." || relative == "" {
		fd, err := openCodexDir(root, ".")
		if err != nil {
			return unix.Stat_t{}, err
		}
		defer unix.Close(fd)
		var info unix.Stat_t
		if err := unix.Fstat(fd, &info); err != nil {
			return unix.Stat_t{}, err
		}
		return info, nil
	}
	dirFD, err := openCodexDir(root, filepath.Dir(relative))
	if err != nil {
		return unix.Stat_t{}, err
	}
	defer unix.Close(dirFD)
	var info unix.Stat_t
	if err := unix.Fstatat(dirFD, filepath.Base(relative), &info, unix.AT_SYMLINK_NOFOLLOW); err != nil {
		return unix.Stat_t{}, err
	}
	if info.Mode&unix.S_IFMT == unix.S_IFLNK {
		return unix.Stat_t{}, fmt.Errorf("symlinks cannot be searched")
	}
	return info, nil
}

func walkCodexFiles(root, relative string, visit func(string) error) error {
	fd, err := openCodexDir(root, relative)
	if err != nil {
		return err
	}
	return walkCodexFilesFD(fd, ".", visit)
}

func walkCodexFilesFD(fd int, prefix string, visit func(string) error) error {
	directory := os.NewFile(uintptr(fd), "")
	defer directory.Close()
	names, err := directory.Readdirnames(-1)
	if err != nil {
		return err
	}
	sort.Strings(names)
	for _, name := range names {
		if name == "" || name == "." || name == ".." || strings.ContainsAny(name, "/\\\x00") {
			continue
		}
		childFD, err := unix.Openat(fd, name, unix.O_RDONLY|unix.O_NOFOLLOW|unix.O_NONBLOCK|unix.O_CLOEXEC, 0)
		if err != nil {
			continue
		}
		var info unix.Stat_t
		if err := unix.Fstat(childFD, &info); err != nil {
			_ = unix.Close(childFD)
			continue
		}
		childRelative := name
		if prefix != "." && prefix != "" {
			childRelative = filepath.Join(prefix, name)
		}
		switch info.Mode & unix.S_IFMT {
		case unix.S_IFDIR:
			if err := walkCodexFilesFD(childFD, childRelative, visit); err != nil {
				return err
			}
		case unix.S_IFREG:
			_ = unix.Close(childFD)
			if err := visit(childRelative); err != nil {
				return err
			}
		default:
			_ = unix.Close(childFD)
		}
	}
	return nil
}

func openCodexFile(root, relative string) (*os.File, error) {
	if relative == "." || relative == "" {
		return nil, fmt.Errorf("a file path is required")
	}
	parent, base := filepath.Dir(relative), filepath.Base(relative)
	if base == "." || base == ".." || base == string(filepath.Separator) {
		return nil, fmt.Errorf("invalid file path")
	}
	dirFD, err := openCodexDir(root, parent)
	if err != nil {
		return nil, err
	}
	defer unix.Close(dirFD)
	fd, err := unix.Openat(dirFD, base, unix.O_RDONLY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
	if err != nil {
		return nil, err
	}
	var info unix.Stat_t
	if err := unix.Fstat(fd, &info); err != nil {
		unix.Close(fd)
		return nil, err
	}
	if info.Mode&unix.S_IFMT != unix.S_IFREG {
		unix.Close(fd)
		return nil, fmt.Errorf("path is not a regular file")
	}
	return os.NewFile(uintptr(fd), base), nil
}

func readCodexFile(filePath, workDir string, roots []string) ([]byte, string, error) {
	root, relative, err := resolveCodexPath(filePath, workDir, roots)
	if err != nil {
		return nil, "", err
	}
	file, err := openCodexFile(root, relative)
	if err != nil {
		return nil, "", err
	}
	defer file.Close()
	contents, err := io.ReadAll(io.LimitReader(file, 10<<20+1))
	if err != nil {
		return nil, "", err
	}
	if len(contents) > 10<<20 {
		return nil, "", fmt.Errorf("file exceeds 10 MiB")
	}
	return contents, filepath.Join(root, relative), nil
}

func writeCodexFile(filePath, workDir string, roots []string, contents []byte) error {
	if len(contents) > 10<<20 {
		return fmt.Errorf("file exceeds 10 MiB")
	}
	root, relative, err := resolveCodexPath(filePath, workDir, roots)
	if err != nil {
		return err
	}
	if relative == "." || relative == "" {
		return fmt.Errorf("a file path is required")
	}
	parent, base := filepath.Dir(relative), filepath.Base(relative)
	dirFD, err := openCodexDir(root, parent)
	if err != nil {
		return err
	}
	defer unix.Close(dirFD)
	var stat unix.Stat_t
	if err := unix.Fstatat(dirFD, base, &stat, unix.AT_SYMLINK_NOFOLLOW); err == nil {
		if stat.Mode&unix.S_IFMT != unix.S_IFREG {
			return fmt.Errorf("target is not a regular file")
		}
	} else if !errors.Is(err, syscall.ENOENT) {
		return err
	}
	var random [8]byte
	if _, err := rand.Read(random[:]); err != nil {
		return err
	}
	temporary := fmt.Sprintf(".yard-%x.tmp", random[:])
	fd, err := unix.Openat(dirFD, temporary, unix.O_CREAT|unix.O_EXCL|unix.O_WRONLY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0600)
	if err != nil {
		return err
	}
	file := os.NewFile(uintptr(fd), temporary)
	_, writeErr := file.Write(contents)
	if writeErr == nil {
		writeErr = file.Sync()
	}
	closeErr := file.Close()
	if err := errors.Join(writeErr, closeErr); err != nil {
		_ = unix.Unlinkat(dirFD, temporary, 0)
		return err
	}
	if err := unix.Renameat(dirFD, temporary, dirFD, base); err != nil {
		_ = unix.Unlinkat(dirFD, temporary, 0)
		return err
	}
	return nil
}

func codexGlob(input map[string]any, workDir string, roots []string) (map[string]any, error) {
	pattern, _ := input["pattern"].(string)
	if pattern == "" || len(pattern) > 1024 || strings.Contains(pattern, "\x00") {
		return nil, fmt.Errorf("pattern is required")
	}
	requestedPath, _ := input["path"].(string)
	if requestedPath == "" {
		requestedPath = workDir
	}
	root, relative, err := resolveCodexPath(requestedPath, workDir, roots)
	if err != nil {
		return nil, err
	}
	info, err := codexPathStat(root, relative)
	if err != nil || info.Mode&unix.S_IFMT != unix.S_IFDIR {
		if err == nil {
			err = fmt.Errorf("glob path is not a directory")
		}
		return nil, err
	}
	matcher, err := compileCodexGlob(pattern)
	if err != nil {
		return nil, err
	}
	var matches []string
	err = walkCodexFiles(root, relative, func(fileRelative string) error {
		if matcher.MatchString(filepath.ToSlash(fileRelative)) {
			matches = append(matches, filepath.Join(root, relative, fileRelative))
			if len(matches) > 1000 {
				return errCodexWalkLimit
			}
		}
		return nil
	})
	if errors.Is(err, errCodexWalkLimit) {
		err = nil
	}
	if err != nil {
		return nil, err
	}
	sort.Strings(matches)
	if len(matches) > 1000 {
		matches = matches[:1000]
	}
	output := make([]string, 0, len(matches))
	for _, match := range matches {
		output = append(output, match)
	}
	return map[string]any{"content": []any{map[string]any{"type": "text", "text": strings.Join(output, "\n")}}}, nil
}

func compileCodexGlob(pattern string) (*regexp.Regexp, error) {
	var expression strings.Builder
	expression.WriteByte('^')
	for index := 0; index < len(pattern); index++ {
		char := pattern[index]
		switch char {
		case '*':
			if index+1 < len(pattern) && pattern[index+1] == '*' {
				index++
				if index+1 < len(pattern) && pattern[index+1] == '/' {
					index++
					expression.WriteString("(?:.*/)?")
				} else {
					expression.WriteString(".*")
				}
			} else {
				expression.WriteString("[^/]*")
			}
		case '?':
			expression.WriteString("[^/]")
		default:
			expression.WriteString(regexp.QuoteMeta(string(char)))
		}
	}
	expression.WriteByte('$')
	return regexp.Compile(expression.String())
}

func codexGrep(input map[string]any, workDir string, roots []string) (map[string]any, error) {
	pattern, _ := input["pattern"].(string)
	if pattern == "" || len(pattern) > 4096 {
		return nil, fmt.Errorf("pattern is required")
	}
	caseSensitive, _ := input["case_sensitive"].(bool)
	if !caseSensitive {
		pattern = "(?i)" + pattern
	}
	matcher, err := regexp.Compile(pattern)
	if err != nil {
		return nil, fmt.Errorf("invalid regular expression")
	}
	requestedPath, _ := input["path"].(string)
	if requestedPath == "" {
		requestedPath = workDir
	}
	root, relative, err := resolveCodexPath(requestedPath, workDir, roots)
	if err != nil {
		return nil, err
	}
	info, err := codexPathStat(root, relative)
	if err != nil {
		return nil, err
	}
	globPattern, _ := input["glob"].(string)
	var glob *regexp.Regexp
	if globPattern != "" {
		glob, err = compileCodexGlob(globPattern)
		if err != nil {
			return nil, err
		}
	}
	mode, _ := input["output_mode"].(string)
	if mode == "" {
		mode = "content"
	}
	contextLines := integerArg(input["context_lines"], 0)
	if contextLines < 0 || contextLines > 100 {
		return nil, fmt.Errorf("context_lines out of range")
	}
	var files []string
	searchRoot := filepath.Join(root, relative)
	switch info.Mode & unix.S_IFMT {
	case unix.S_IFREG:
		files = append(files, searchRoot)
	case unix.S_IFDIR:
		err = walkCodexFiles(root, relative, func(fileRelative string) error {
			if glob == nil || glob.MatchString(filepath.ToSlash(fileRelative)) {
				files = append(files, filepath.Join(searchRoot, fileRelative))
			}
			if len(files) > 1000 {
				return errCodexWalkLimit
			}
			return nil
		})
		if errors.Is(err, errCodexWalkLimit) {
			err = nil
		}
	default:
		return nil, fmt.Errorf("search path is not a regular file or directory")
	}
	if err != nil {
		return nil, err
	}
	sort.Strings(files)
	var output []string
	total := 0
	for _, filePath := range files {
		contents, _, err := readCodexFile(filePath, workDir, roots)
		if err != nil || len(contents) > codexGrepLimit || strings.IndexByte(string(contents), 0) >= 0 {
			continue
		}
		lines := strings.Split(string(contents), "\n")
		found := false
		for index, line := range lines {
			if !matcher.MatchString(line) {
				continue
			}
			found = true
			switch mode {
			case "files_with_matches":
				continue
			case "count":
				continue
			case "content":
				first, last := index-contextLines, index+contextLines
				if first < 0 {
					first = 0
				}
				if last >= len(lines) {
					last = len(lines) - 1
				}
				for lineNumber := first; lineNumber <= last; lineNumber++ {
					marker := "-"
					if lineNumber == index {
						marker = ":"
					}
					output = append(output, fmt.Sprintf("%s%s%d%s%s", filePath, marker, lineNumber+1, marker, lines[lineNumber]))
				}
			default:
				return nil, fmt.Errorf("unsupported grep output_mode")
			}
		}
		if found && mode == "files_with_matches" {
			output = append(output, filePath)
		}
		if mode == "count" {
			count := 0
			for _, line := range lines {
				if matcher.MatchString(line) {
					count++
				}
			}
			if count > 0 {
				output = append(output, fmt.Sprintf("%s:%d", filePath, count))
			}
		}
		total += len(output)
		if total > 2000 {
			break
		}
	}
	return map[string]any{"content": []any{map[string]any{"type": "text", "text": strings.Join(output, "\n")}}}, nil
}

var errCodexWalkLimit = errors.New("Codex file search limit reached")

func runCodexSandboxCommand(ctx context.Context, input map[string]any, workDir string, sandbox codexSandboxContext) (map[string]any, error) {
	commandText, _ := input["command"].(string)
	if strings.TrimSpace(commandText) == "" {
		return nil, fmt.Errorf("command is required")
	}
	if input["dangerouslyDisableSandbox"] == true {
		return nil, fmt.Errorf("sandbox bypass is not available")
	}
	timeout := 2 * time.Minute
	if raw, ok := input["timeout"].(float64); ok && raw > 0 {
		timeout = time.Duration(raw * float64(time.Second))
	}
	if timeout > 10*time.Minute {
		timeout = 10 * time.Minute
	}
	commandCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	if sandbox.Binary == "" || sandbox.Profile == "" || sandbox.Home == "" {
		return nil, fmt.Errorf("Codex sandbox is unavailable")
	}
	if sandbox.Profile != "yard" {
		return nil, fmt.Errorf("Codex permission profile is unavailable")
	}
	cmd := exec.CommandContext(commandCtx, sandbox.Binary, "sandbox", "-P", sandbox.Profile, "--", "/usr/bin/env", "-u", "CODEX_HOME", "-u", "RUNNER_HOME", "-u", "RUNNER_URL", "-u", "RUNNER_TOKEN", "-u", "ANTHROPIC_API_KEY", "-u", "ANTHROPIC_AUTH_TOKEN", "-u", "CLAUDE_CODE_OAUTH_TOKEN", "-u", "OPENAI_API_KEY", "/bin/sh", "-lc", commandText)
	cmd.Dir = workDir
	cmd.Env = cleanCodexEnvironment(sandbox.Binary, sandbox.Home, sandbox.IsolatedHome)
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	var stdout, stderr synchronizedBuffer
	cmd.Stdout, cmd.Stderr = &stdout, &stderr
	if err := cmd.Start(); err != nil {
		if errors.Is(err, exec.ErrNotFound) {
			return nil, fmt.Errorf("Codex sandbox is unavailable")
		}
		return nil, fmt.Errorf("could not start sandboxed command")
	}
	wait := make(chan error, 1)
	go func() { wait <- cmd.Wait() }()
	select {
	case err := <-wait:
		if err != nil {
			return codexToolOutput(stdout.String(), stderr.String()), nil
		}
	case <-commandCtx.Done():
		killProcessGroup(cmd.Process.Pid)
		<-wait
		if errors.Is(commandCtx.Err(), context.DeadlineExceeded) {
			return codexToolOutput(stdout.String()+"\nCommand timed out.", stderr.String()), nil
		}
		return nil, commandCtx.Err()
	}
	return codexToolOutput(stdout.String(), stderr.String()), nil
}

func codexToolOutput(stdout, stderr string) map[string]any {
	text := stdout
	if stderr != "" {
		if text != "" && !strings.HasSuffix(text, "\n") {
			text += "\n"
		}
		text += stderr
	}
	if len(text) > 1<<20 {
		text = text[:1<<20] + "\n[output truncated]"
	}
	return map[string]any{"content": []any{map[string]any{"type": "text", "text": text}}}
}
