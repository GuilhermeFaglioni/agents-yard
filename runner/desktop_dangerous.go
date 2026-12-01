package main

import (
	"strings"
	"time"
)

// Lista fixa de ações que pedem `desktop_dangerous` (contrato R11a).

func mustCanon(s string) string {
	c, err := parseKeyCombo(s)
	if err != nil {
		panic(err)
	}
	return c.canon()
}

var dangerousKeys = func() map[string]string {
	out := map[string]string{}
	for k, summary := range map[string]string{
		"cmd+q":             "Atalho cmd+q (fechar app)",
		"cmd+shift+q":       "Atalho cmd+shift+q (encerrar sessão)",
		"ctrl+cmd+q":        "Atalho ctrl+cmd+q (bloquear tela)",
		"cmd+option+escape": "Atalho cmd+option+esc (forçar encerrar)",
		"cmd+space":         "Atalho cmd+space (Spotlight)",
		"cmd+c":             "Atalho cmd+c (área de transferência)",
		"cmd+x":             "Atalho cmd+x (área de transferência)",
		"cmd+v":             "Atalho cmd+v (área de transferência)",
	} {
		out[mustCanon(k)] = summary
	}
	return out
}()

var dangerousTerms = []string{"sudo", "rm -rf", "killall", "shutdown", "reboot", "diskutil", "osascript", "pbcopy", "pbpaste", "open -a"}

var terminalApps = map[string]bool{
	"com.apple.Terminal": true, "com.googlecode.iterm2": true, "dev.warp.Warp-Stable": true, "dev.warp.Warp": true,
}

// alwaysDangerousApps pedem aprovação a cada ação, mesmo estando na lista do agente.
var alwaysDangerousApps = map[string]bool{
	"com.apple.systempreferences": true, "com.apple.Terminal": true, "com.googlecode.iterm2": true,
	"dev.warp.Warp-Stable": true, "dev.warp.Warp": true, "com.apple.ScriptEditor2": true,
	"com.apple.Automator": true, "com.apple.Spotlight": true,
}

// passwordApps: gerenciadores de senhas. Pedem aprovação a cada ação e suspendem captura e frames.
var passwordApps = map[string]bool{
	"com.apple.Passwords": true, "com.apple.keychainaccess": true,
	"com.1password.1password": true, "com.agilebits.onepassword7": true, "com.agilebits.onepassword-osx": true, "com.1password.1password7": true,
	"com.bitwarden.desktop": true, "org.keepassxc.keepassxc": true, "com.lastpass.LastPass": true, "com.dashlane.dashlanephonefinal": true,
}

// documentApps: apps onde Enter numa área de texto é só quebra de linha. IDEs e terminais nunca entram aqui.
var documentApps = map[string]bool{"com.apple.TextEdit": true, "com.apple.Notes": true, "com.apple.iWork.Pages": true}

func init() {
	for id := range passwordApps {
		alwaysDangerousApps[id] = true
	}
}

// systemUIApps: cliques sob o Dock e o SystemUIServer/Central de Controle passam por aprovação.
var systemUIApps = map[string]string{
	"com.apple.dock": "Dock", "com.apple.systemuiserver": "barra de menus", "com.apple.controlcenter": "Central de Controle",
}

var messagingApps = map[string]bool{
	"com.apple.MobileSMS": true, "com.apple.mail": true, "com.tinyspeck.slackmacgap": true,
	"net.whatsapp.WhatsApp": true, "ru.keepcoder.Telegram": true, "com.hnc.Discord": true,
}

const finderBundle = "com.apple.finder"

// dangerousKey devolve o resumo (vazio = não é perigoso).
func dangerousKey(c KeyCombo) string { return dangerousKeys[c.canon()] }

func isCmdW(c KeyCombo) bool { return c.canon() == "cmd+w" }

// dangerousText devolve um resumo sem o texto digitado (vazio = não é perigoso).
func dangerousText(text string) string {
	norm := strings.Join(strings.Fields(strings.ToLower(text)), " ")
	for _, term := range dangerousTerms {
		if strings.Contains(norm, term) {
			return "Texto com comando sensível"
		}
	}
	return ""
}

// cmdWHistory conta ocorrências de cmd+w na janela de 5 s.
type cmdWHistory struct{ at []time.Time }

func (h *cmdWHistory) record(now time.Time) int {
	kept := h.at[:0]
	for _, t := range h.at {
		if now.Sub(t) <= desktopDangerWindow {
			kept = append(kept, t)
		}
	}
	h.at = append(kept, now)
	return len(h.at)
}
