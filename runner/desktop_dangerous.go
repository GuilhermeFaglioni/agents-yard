package main

import (
	"regexp"
	"strings"
	"time"
	"unicode"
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
		"cmd+down":          "Atalho cmd+seta para baixo (abrir item)",
		"cmd+o":             "Atalho cmd+o (abrir arquivo)",
		"cmd+shift+g":       "Atalho cmd+shift+g (ir para a pasta)",
		"ctrl+cmd+space":    "Atalho ctrl+cmd+espaço (emojis e símbolos)",
	} {
		out[mustCanon(k)] = summary
	}
	return out
}()

// Padrões de comando perigoso, aplicados ao texto normalizado (minúsculas, sem aspas nem barras, espaços colapsados).
var dangerousPatterns = func() []*regexp.Regexp {
	var out []*regexp.Regexp
	for _, p := range []string{
		`\b(sudo|killall|shutdown|reboot|diskutil|osascript|pbcopy|pbpaste|eval|chmod|chown|launchctl|csrutil|nvram|networksetup|mkfs(\.\w+)?)\b`,
		`\bdd (if|of)=`,
		`\bopen -a\b`,
		`\bsecurity (find|add|delete|import|export|dump|unlock|lock|list|set|create|authorizationdb|-\w)`,
		`\bdefaults (write|delete|import)\b`,
		`\b(sh|bash|zsh|fish|dash)( -\w*)? -\w*c\b`,
		`\b(python[0-9.]*|perl|ruby|node|php) -\w*[ce]\b`,
		`\|\s*(sudo )?(sh|bash|zsh|fish|dash|python[0-9.]*|perl|ruby|node)\b`,
		`\b(curl|wget)\b.*\|`,
		"[`$\\{]", // substituição de comando, variáveis e expansões de shell
	} {
		out = append(out, regexp.MustCompile(p))
	}
	return out
}()

// normalizeCommand tira aspas, barras invertidas e caracteres invisíveis e colapsa espaços.
func normalizeCommand(text string) string {
	text = strings.Map(func(r rune) rune {
		switch {
		case r == '"' || r == '\'' || r == '\\' || r == '\u200b' || r == '\u200c' || r == '\u200d' || r == '\ufeff' || r == '\u00ad':
			return -1
		}
		return unicode.ToLower(r)
	}, text)
	text = strings.Join(strings.Fields(text), " ")
	// /bin/rm, ./rm, ~/bin/rm -> rm
	return cmdPathRE.ReplaceAllString(text, "${1}${2}")
}

var cmdPathRE = regexp.MustCompile(`(^|[\s|;&(])(?:~|\.{1,2})?(?:/[^\s/|;&()]+)*/([^\s/|;&()]+)`)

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

// browserApps: Enter num campo de texto de navegador envia formulários, então sempre pede aprovação.
var browserApps = map[string]bool{
	"com.google.Chrome": true, "com.google.Chrome.canary": true, "com.apple.Safari": true, "com.apple.SafariTechnologyPreview": true,
	"org.mozilla.firefox": true, "com.microsoft.edgemac": true, "com.brave.Browser": true, "company.thebrowser.Browser": true,
	"com.operasoftware.Opera": true, "com.vivaldi.Vivaldi": true,
}

const finderBundle = "com.apple.finder"

// dangerousKey devolve o resumo (vazio = não é perigoso).
func dangerousKey(c KeyCombo) string {
	if isPaste(c) {
		return "Colar: o conteúdo da área de transferência foi colocado pelo agente (não é exibido aqui)"
	}
	return dangerousKeys[c.canon()]
}

// isPaste: qualquer combinação com cmd+v ou ctrl+v.
func isPaste(c KeyCombo) bool { return c.Key == "v" && (c.has("cmd") || c.has("ctrl")) }

func isCmdW(c KeyCombo) bool { return c.canon() == "cmd+w" }

// dangerousText devolve um resumo sem o texto digitado (vazio = não é perigoso).
func dangerousText(text string) string {
	norm := normalizeCommand(text)
	if hasRecursiveRM(norm) {
		return "Texto com comando sensível"
	}
	for _, re := range dangerousPatterns {
		if re.MatchString(norm) {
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

// hasRecursiveRM acha `rm` recursivo (-r, -R, -rf, --recursive) com as flags em qualquer posição dos argumentos,
// até o próximo separador de comando. Usa o texto normalizado.
func hasRecursiveRM(norm string) bool {
	tokens := strings.Fields(norm)
	for i, tok := range tokens {
		if tok != "rm" {
			continue
		}
		for _, f := range tokens[i+1:] {
			if strings.ContainsAny(f, ";|&") {
				break
			}
			if f == "--recursive" || (strings.HasPrefix(f, "-") && !strings.HasPrefix(f, "--") && strings.Contains(f, "r")) {
				return true
			}
		}
	}
	return false
}
