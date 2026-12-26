package main

import (
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"syscall"
	"unicode/utf8"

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
	if len(id) > 12 { // a parte só aleatória do UUID
		id = id[len(id)-12:]
	}
	name := unsafeAttachmentChar.ReplaceAllString(file.Name, "_")
	extension := filepath.Ext(name)
	stem := strings.TrimSuffix(name, extension)
	// o sistema de arquivos conta bytes (255 por nome), e um ideograma ocupa três
	for len(stem)+len(extension) > 200 && stem != "" {
		_, size := utf8.DecodeLastRuneInString(stem)
		stem = stem[:len(stem)-size]
	}
	return id + "-" + stem + extension
}

// saveAttachments grava os arquivos por descritor, sem seguir link simbólico: a pasta é do agente, que pode trocá-la
// enquanto o runner escreve. Arquivo já gravado fica como está, porque o agente pode tê-lo editado. `own` entrega ao
// agente só o que o runner acabou de criar: o que já estava na pasta pode ser um link para arquivo de outro dono.
func saveAttachments(root string, parts []string, files []attachmentWire, own func(fd int) error) error {
	dir, err := openOrCreateSafeDir(root, append(append([]string(nil), parts...), attachmentsFolder))
	if err != nil {
		return err
	}
	defer unix.Close(dir)
	var folder unix.Stat_t
	if err := unix.Fstat(dir, &folder); err != nil {
		return err
	}
	if int(folder.Uid) == os.Geteuid() {
		if err := own(dir); err != nil {
			return err
		}
	}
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
		if err := writeAttachment(dir, name, content, own); err != nil {
			return err
		}
	}
	return nil
}

// writeAttachment publica o arquivo inteiro de uma vez e nunca por cima de outro: se um turno paralelo do mesmo agente
// gravou antes, a cópia dele vale.
func writeAttachment(dir int, name string, content []byte, own func(fd int) error) error {
	random := make([]byte, 8)
	if _, err := rand.Read(random); err != nil {
		return err
	}
	temporary := fmt.Sprintf(".%x.tmp", random)
	fd, err := unix.Openat(dir, temporary, unix.O_CREAT|unix.O_EXCL|unix.O_WRONLY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0600)
	if err != nil {
		return err
	}
	defer func() { _ = unix.Unlinkat(dir, temporary, 0) }()
	file := os.NewFile(uintptr(fd), name)
	_, err = file.Write(content)
	if err == nil {
		err = own(fd)
	}
	if err := errors.Join(err, file.Close()); err != nil {
		return err
	}
	if err := unix.Linkat(dir, temporary, dir, name, 0); err != nil && !errors.Is(err, syscall.EEXIST) {
		return err
	}
	return nil
}

// prepareAttachments grava os anexos do turno e devolve o trecho do prompt que os cita. Sem a cópia em disco o turno
// segue: o que vai embutido o agente ainda vê.
func prepareAttachments(home, orgID, agentID string, files []attachmentWire, isolated *turnIsolation) string {
	if len(files) == 0 {
		return ""
	}
	own := func(int) error { return nil }
	if isolated != nil {
		own = func(fd int) error { return unix.Fchown(fd, isolated.UID, isolated.GID) }
	}
	root, err := filepath.EvalSymlinks(home)
	if err == nil {
		err = saveAttachments(root, []string{"orgs", orgID, "agents", agentID}, files, own)
	}
	if err != nil {
		log.Printf("could not save attachments for agent %s: %v", agentID, err)
		return "\n\nAnexos da conversa: não foi possível gravar os arquivos na sua pasta neste turno."
	}
	folder := filepath.Join(home, "orgs", orgID, "agents", agentID, attachmentsFolder)
	var text strings.Builder
	text.WriteString("\n\nAnexos da conversa, gravados na sua pasta. Os marcados \"abra o arquivo\" não estão nesta mensagem: use Read se precisar do conteúdo (em PDF longo, leia por páginas).")
	for _, file := range files {
		hint := "incluído nesta mensagem"
		if !file.Inline {
			hint = "abra o arquivo"
		}
		fmt.Fprintf(&text, "\n- %s (%s): %s", unsafeAttachmentChar.ReplaceAllString(file.Name, "_"), hint, filepath.Join(folder, attachmentFileName(file)))
	}
	return text.String()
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
