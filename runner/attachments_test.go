package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"

	"golang.org/x/sys/unix"
)

// Passo 15 · 03 (docs/specs/passo-15/03-logo-e-anexos.md)

type inputBlock struct {
	Type   string `json:"type"`
	Text   string `json:"text"`
	Source struct {
		Type      string `json:"type"`
		MediaType string `json:"media_type"`
		Data      string `json:"data"`
	} `json:"source"`
}

func attachment(id, name, mediaType, content string, inline bool) attachmentWire {
	return attachmentWire{ID: id, Name: name, MediaType: mediaType, ContentBase64: base64.StdEncoding.EncodeToString([]byte(content)), Inline: inline}
}

func runAttachmentTurn(t *testing.T, home string, attachments ...attachmentWire) (turnResult, []inputBlock) {
	t.Helper()
	fixture, err := os.ReadFile(filepath.Join("testdata", "claude-2.1.323-success.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	base := t.TempDir()
	fake := filepath.Join(base, "claude")
	script := "#!/bin/sh\ncat > '" + base + "/input'\nprintf '%s' '" + strings.ReplaceAll(string(fixture), "'", "'\\''") + "'\n"
	if err := os.WriteFile(fake, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLAUDE_BIN", fake)
	t.Setenv("RUNNER_HOME", home)
	result := runTurnWithTimeout(context.Background(), brainTurnWire{
		OrgID: "org-1", RunID: "run-1", Agent: brainAgentWire{ID: "12345678-agent", Handle: "helper", Name: "Helper"},
		SessionKey: "s", Prompt: "veja", CWD: "orgs/org-1/agents/12345678-agent", AddDirs: []string{"orgs/org-1/agents/12345678-agent"},
		Attachments: attachments,
	}, func(brainEvent) error { return nil }, 20*time.Second)
	var frame struct {
		Message struct {
			Content []inputBlock `json:"content"`
		} `json:"message"`
	}
	data, err := os.ReadFile(base + "/input")
	if err != nil {
		t.Fatalf("o Claude Code não rodou: %+v", result.Error)
	}
	if err := json.Unmarshal(data, &frame); err != nil {
		t.Fatal(err)
	}
	return result, frame.Message.Content
}

func TestA8AttachmentsReachClaudeAsBlocksAndFiles(t *testing.T) {
	home := t.TempDir()
	// maior que o buffer do pipe: a entrada não pode travar o turno
	big := strings.Repeat("x", 9<<20)
	result, blocks := runAttachmentTurn(t, home,
		attachment("0193-aaaa11112222", "planta.png", "image/png", "png", true),
		attachment("0193-aaaa33334444", "contrato.pdf", "application/pdf", big, true),
		attachment("0193-aaaa55556666", "antiga.jpg", "image/jpeg", "jpg", false),
	)
	if !result.OK {
		t.Fatalf("turno falhou: %+v", result.Error)
	}
	if len(blocks) != 5 || blocks[0].Type != "text" || blocks[1].Text != "Anexo: planta.png" || blocks[2].Type != "image" ||
		blocks[3].Text != "Anexo: contrato.pdf" || blocks[4].Type != "document" {
		t.Fatalf("blocos errados: %d %+v", len(blocks), blocks[0])
	}
	if blocks[2].Source.Type != "base64" || blocks[2].Source.MediaType != "image/png" || blocks[2].Source.Data != base64.StdEncoding.EncodeToString([]byte("png")) {
		t.Fatalf("imagem errada: %+v", blocks[2])
	}
	if blocks[4].Source.MediaType != "application/pdf" || len(blocks[4].Source.Data) != base64.StdEncoding.EncodedLen(len(big)) {
		t.Fatal("PDF errado")
	}
	dir := filepath.Join(home, "orgs", "org-1", "agents", "12345678-agent", "anexos")
	for name, content := range map[string]string{"aaaa11112222-planta.png": "png", "aaaa33334444-contrato.pdf": big, "aaaa55556666-antiga.jpg": "jpg"} {
		got, err := os.ReadFile(filepath.Join(dir, name))
		if err != nil || string(got) != content {
			t.Fatalf("%s não foi gravado: %v", name, err)
		}
		if !strings.Contains(blocks[0].Text, "agents/12345678-agent/anexos/"+name) {
			t.Fatalf("o prompt não cita %s: %s", name, blocks[0].Text)
		}
	}
	if entries, _ := os.ReadDir(dir); len(entries) != 3 {
		t.Fatalf("sobrou arquivo temporário: %v", entries)
	}
}

func TestA8AttachmentsKeepTheAgentCopy(t *testing.T) {
	home := t.TempDir()
	file := attachment("0193-aaaa11112222", "a.png", "image/png", "original", false)
	runAttachmentTurn(t, home, file)
	path := filepath.Join(home, "orgs", "org-1", "agents", "12345678-agent", "anexos", "aaaa11112222-a.png")
	if err := os.WriteFile(path, []byte("editado"), 0600); err != nil {
		t.Fatal(err)
	}
	runAttachmentTurn(t, home, file)
	if got, _ := os.ReadFile(path); string(got) != "editado" {
		t.Fatalf("o arquivo que o agente editou foi trocado: %q", got)
	}
}

func TestA8AttachmentsStayInsideTheAgentFolder(t *testing.T) {
	home := t.TempDir()
	outside := t.TempDir()
	agent := filepath.Join(home, "orgs", "org-1", "agents", "12345678-agent")
	result, blocks := runAttachmentTurn(t, home, attachment("0193-aaaa11112222", "../../../fora.png", "image/png", "png", true))
	if !result.OK || len(blocks) != 3 {
		t.Fatalf("nome malicioso derrubou o turno: %+v", result.Error)
	}
	if entries, _ := os.ReadDir(filepath.Join(agent, "anexos")); len(entries) != 1 || strings.Contains(entries[0].Name(), "/") {
		t.Fatalf("arquivo fora do lugar: %v", entries)
	}
	if err := os.RemoveAll(filepath.Join(agent, "anexos")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(agent, "anexos")); err != nil {
		t.Fatal(err)
	}
	result, blocks = runAttachmentTurn(t, home, attachment("0193-aaaa11112222", "a.png", "image/png", "png", true))
	if !result.OK || len(blocks) != 3 || !strings.Contains(blocks[0].Text, "não foi possível gravar") {
		t.Fatalf("sem a cópia em disco o turno segue com a imagem: %+v %+v", result.Error, blocks)
	}
	if entries, _ := os.ReadDir(outside); len(entries) != 0 {
		t.Fatalf("escreveu pelo link simbólico: %v", entries)
	}
}

func TestA8AttachmentInputRespectsTheTimeout(t *testing.T) {
	fake := filepath.Join(t.TempDir(), "claude")
	if err := os.WriteFile(fake, []byte("#!/bin/sh\nexec sleep 30\n"), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLAUDE_BIN", fake)
	t.Setenv("RUNNER_HOME", t.TempDir())
	started := time.Now()
	result := runTurnWithTimeout(context.Background(), brainTurnWire{
		OrgID: "org-1", RunID: "run-1", Agent: brainAgentWire{ID: "12345678-agent", Handle: "helper", Name: "Helper"},
		SessionKey: "s", Prompt: "veja", CWD: "orgs/org-1/agents/12345678-agent",
		Attachments: []attachmentWire{attachment("0193-aaaa11112222", "a.pdf", "application/pdf", strings.Repeat("x", 1<<20), true)},
	}, func(brainEvent) error { return nil }, 500*time.Millisecond)
	if result.OK || result.Error == nil || result.Error.Code != "timeout" || time.Since(started) > 15*time.Second {
		t.Fatalf("a entrada travou o turno: %+v em %s", result.Error, time.Since(started))
	}
}

func TestA8AttachmentLongNameFitsTheFileSystem(t *testing.T) {
	home := t.TempDir()
	result, blocks := runAttachmentTurn(t, home, attachment("0193-aaaa11112222", strings.Repeat("設", 90)+".pdf", "application/pdf", "x", true))
	entries, _ := os.ReadDir(filepath.Join(home, "orgs", "org-1", "agents", "12345678-agent", "anexos"))
	if !result.OK || len(entries) != 1 || !strings.HasSuffix(entries[0].Name(), "設.pdf") || !strings.Contains(blocks[0].Text, entries[0].Name()) {
		t.Fatalf("nome longo não foi gravado: %v", entries)
	}
}

func TestA8AttachmentsOwnOnlyWhatTheRunnerCreated(t *testing.T) {
	home := t.TempDir()
	kept := attachment("0193-aaaa11112222", "a.png", "image/png", "novo", true)
	folder := filepath.Join(home, "anexos")
	if err := os.Mkdir(folder, 0700); err != nil {
		t.Fatal(err)
	}
	shared := filepath.Join(home, "compartilhado")
	if err := os.WriteFile(shared, []byte("de outro"), 0600); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{attachmentFileName(kept), "outro"} {
		if err := os.Link(shared, filepath.Join(folder, name)); err != nil {
			t.Fatal(err)
		}
	}
	root, _ := filepath.EvalSymlinks(home)
	sharedInfo, _ := os.Stat(shared)
	owned := 0
	own := func(fd int) error {
		owned++
		var stat unix.Stat_t
		if err := unix.Fstat(fd, &stat); err != nil {
			return err
		}
		if uint64(stat.Ino) == uint64(sharedInfo.Sys().(*syscall.Stat_t).Ino) {
			t.Fatal("entregou ao agente um arquivo que o runner não criou")
		}
		return nil
	}
	files := []attachmentWire{kept, attachment("0193-aaaa33334444", "b.png", "image/png", "b", true)}
	if err := saveAttachments(root, nil, files, own); err != nil {
		t.Fatal(err)
	}
	if owned != 2 { // a pasta e b.png
		t.Fatalf("entregas: %d", owned)
	}
	if got, _ := os.ReadFile(shared); string(got) != "de outro" {
		t.Fatalf("sobrescreveu: %q", got)
	}
}

func TestA8AttachmentPublishNeverReplaces(t *testing.T) {
	folder := t.TempDir()
	dir, err := unix.Open(folder, unix.O_RDONLY|unix.O_DIRECTORY, 0)
	if err != nil {
		t.Fatal(err)
	}
	defer unix.Close(dir)
	// outro turno grava o mesmo arquivo entre a conferência e a publicação
	own := func(int) error { return os.WriteFile(filepath.Join(folder, "a.png"), []byte("primeiro"), 0600) }
	if err := writeAttachment(dir, "a.png", []byte("segundo"), own); err != nil {
		t.Fatal(err)
	}
	entries, _ := os.ReadDir(folder)
	if got, _ := os.ReadFile(filepath.Join(folder, "a.png")); string(got) != "primeiro" || len(entries) != 1 {
		t.Fatalf("trocou o arquivo: %q %v", got, entries)
	}
}
