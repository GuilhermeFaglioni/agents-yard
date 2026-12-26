package main

import (
	"encoding/base64"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"syscall"

	"golang.org/x/sys/unix"
)

// Passo 15 · 03: imagens e PDFs da conversa chegam no turno, entram na mensagem do Claude Code e ficam em `anexos/`,
// na pasta do agente.

type attachmentWire struct {
	ID            string `json:"id"`
	Name          string `json:"name"`
	MediaType     string `json:"mediaType"`
	ContentBase64 string `json:"contentBase64"`
	Inline        bool   `json:"inline"`
}

const attachmentsFolder = "anexos"

var unsafeAttachmentChar = regexp.MustCompile(`[/\\\x00-\x1f\x7f]+`)

func attachmentFileName(file attachmentWire) string {
	id := unsafeAttachmentChar.ReplaceAllString(file.ID, "_")
	if len(id) > 8 {
		id = id[len(id)-8:]
	}
	return id + "-" + unsafeAttachmentChar.ReplaceAllString(file.Name, "_")
}

// saveAttachments grava os arquivos por descritor, sem seguir link simbólico: a pasta é do agente, que pode trocá-la
// enquanto o runner escreve. Arquivo já gravado fica como está, porque o agente pode tê-lo editado.
func saveAttachments(root string, parts []string, files []attachmentWire) error {
	dir, err := openOrCreateSafeDir(root, append(append([]string(nil), parts...), attachmentsFolder))
	if err != nil {
		return err
	}
	defer unix.Close(dir)
	for _, file := range files {
		content, err := base64.StdEncoding.DecodeString(file.ContentBase64)
		if err != nil {
			return err
		}
		name := attachmentFileName(file)
		var stat unix.Stat_t
		if err := unix.Fstatat(dir, name, &stat, unix.AT_SYMLINK_NOFOLLOW); err == nil {
			if stat.Mode&unix.S_IFMT != unix.S_IFREG {
				return fmt.Errorf("%s is not a regular file", name)
			}
			continue
		} else if !errors.Is(err, syscall.ENOENT) {
			return err
		}
		if err := writeAttachment(dir, name, content); err != nil {
			return err
		}
	}
	return nil
}

func writeAttachment(dir int, name string, content []byte) error {
	temporary := fmt.Sprintf(".%s.%d.tmp", name[:min(8, len(name))], os.Getpid())
	_ = unix.Unlinkat(dir, temporary, 0)
	fd, err := unix.Openat(dir, temporary, unix.O_CREAT|unix.O_EXCL|unix.O_WRONLY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0600)
	if err != nil {
		return err
	}
	file := os.NewFile(uintptr(fd), name)
	_, writeErr := file.Write(content)
	if err := errors.Join(writeErr, file.Close()); err != nil {
		_ = unix.Unlinkat(dir, temporary, 0)
		return err
	}
	if err := unix.Renameat(dir, temporary, dir, name); err != nil {
		_ = unix.Unlinkat(dir, temporary, 0)
		return err
	}
	return nil
}

// prepareAttachments grava os anexos do turno e devolve o trecho do prompt que os cita. Sem a cópia em disco o turno
// segue: o que vai embutido o agente ainda vê.
func prepareAttachments(home, orgID, agentID string, files []attachmentWire) (note, folder string) {
	if len(files) == 0 {
		return "", ""
	}
	root, err := filepath.EvalSymlinks(home)
	if err == nil {
		err = saveAttachments(root, []string{"orgs", orgID, "agents", agentID}, files)
	}
	if err != nil {
		log.Printf("could not save attachments for agent %s: %v", agentID, err)
		return "\n\nAnexos da conversa: não foi possível gravar os arquivos na sua pasta neste turno.", ""
	}
	folder = filepath.Join(home, "orgs", orgID, "agents", agentID, attachmentsFolder)
	var text strings.Builder
	text.WriteString("\n\nAnexos da conversa, gravados na sua pasta. Os marcados \"abra o arquivo\" não estão nesta mensagem: use Read se precisar do conteúdo (em PDF longo, leia por páginas).")
	for _, file := range files {
		hint := "incluído nesta mensagem"
		if !file.Inline {
			hint = "abra o arquivo"
		}
		fmt.Fprintf(&text, "\n- %s (%s): %s", unsafeAttachmentChar.ReplaceAllString(file.Name, "_"), hint, filepath.Join(folder, attachmentFileName(file)))
	}
	return text.String(), folder
}

// userContent monta a mensagem do turno: o texto e, em seguida, cada anexo embutido com o nome antes.
func userContent(prompt string, files []attachmentWire) []any {
	content := []any{map[string]any{"type": "text", "text": prompt}}
	for _, file := range files {
		if !file.Inline {
			continue
		}
		kind := "image"
		if file.MediaType == "application/pdf" {
			kind = "document"
		}
		content = append(content,
			map[string]any{"type": "text", "text": "Anexo: " + unsafeAttachmentChar.ReplaceAllString(file.Name, "_")},
			map[string]any{"type": kind, "source": map[string]any{"type": "base64", "media_type": file.MediaType, "data": file.ContentBase64}},
		)
	}
	return content
}
