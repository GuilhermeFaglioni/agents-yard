package main

import (
	"errors"
	"strings"
	"unicode/utf8"
)

var keyModAliases = map[string]string{
	"cmd": "cmd", "command": "cmd", "meta": "cmd", "super": "cmd",
	"ctrl": "ctrl", "control": "ctrl",
	"option": "option", "opt": "option", "alt": "option",
	"shift": "shift",
}

var keyNameAliases = map[string]string{
	"esc": "escape", "escape": "escape", "return": "return", "enter": "enter", "tab": "tab", "space": "space",
	"delete": "delete", "backspace": "delete", "forwarddelete": "forwarddelete",
	"up": "up", "down": "down", "left": "left", "right": "right",
	"home": "home", "end": "end", "pageup": "pageup", "pagedown": "pagedown", "plus": "+",
}

var modOrder = []string{"ctrl", "option", "shift", "cmd"}

func isFunctionKey(k string) bool {
	if len(k) < 2 || len(k) > 3 || k[0] != 'f' {
		return false
	}
	n := 0
	for _, c := range k[1:] {
		if c < '0' || c > '9' {
			return false
		}
		n = n*10 + int(c-'0')
	}
	return n >= 1 && n <= 20
}

// parseKeyCombo normaliza `cmd+shift+4`, `Return`, `esc`… Uma única combinação por chamada.
func parseKeyCombo(in string) (KeyCombo, error) {
	in = strings.ToLower(strings.TrimSpace(in))
	if in == "" || len(in) > 64 {
		return KeyCombo{}, errors.New("keys inválido")
	}
	tokens := strings.Split(in, "+")
	var combo KeyCombo
	seen := map[string]bool{}
	for i, raw := range tokens {
		tok := strings.TrimSpace(raw)
		if tok == "" {
			return KeyCombo{}, errors.New("tecla vazia")
		}
		last := i == len(tokens)-1
		if mod, ok := keyModAliases[tok]; ok {
			if last {
				return KeyCombo{}, errors.New("falta a tecla")
			}
			if !seen[mod] {
				seen[mod] = true
				combo.Mods = append(combo.Mods, mod)
			}
			continue
		}
		if !last {
			return KeyCombo{}, errors.New("modificador desconhecido")
		}
		if name, ok := keyNameAliases[tok]; ok {
			combo.Key = name
		} else if isFunctionKey(tok) {
			combo.Key = tok
		} else if utf8.RuneCountInString(tok) == 1 && tok != " " {
			combo.Key = tok
		} else {
			return KeyCombo{}, errors.New("tecla desconhecida")
		}
	}
	return combo, nil
}

func (c KeyCombo) has(mod string) bool {
	for _, m := range c.Mods {
		if m == mod {
			return true
		}
	}
	return false
}

// canon devolve a forma canônica (modificadores em ordem fixa) para comparar com listas.
func (c KeyCombo) canon() string {
	var parts []string
	for _, m := range modOrder {
		if c.has(m) {
			parts = append(parts, m)
		}
	}
	return strings.Join(append(parts, c.Key), "+")
}

// isPrintableKey diz se a tecla digita um caractere (cmd e ctrl a tornam atalho, não digitação).
func isPrintableKey(c KeyCombo) bool {
	if c.has("cmd") || c.has("ctrl") {
		return false
	}
	return c.Key == "space" || utf8.RuneCountInString(c.Key) == 1
}

// isSubmitKey: return/enter (com qualquer modificador) e os equivalentes de terminal ctrl+j e ctrl+m.
func isSubmitKey(c KeyCombo) bool {
	if c.Key == "return" || c.Key == "enter" {
		return true
	}
	return c.has("ctrl") && (c.Key == "j" || c.Key == "m")
}

// isLineBreak: caracteres que o terminal ou o app tratam como Enter.
func isLineBreak(r rune) bool {
	switch r {
	case '\r', '\n', '\v', '\f', '\u0085', '\u2028', '\u2029':
		return true
	}
	return false
}

func hasLineBreak(s string) bool { return strings.ContainsFunc(s, isLineBreak) }

// keyChar é o caractere que uma tecla imprimível digita (vazio se não imprime).
func keyChar(c KeyCombo) string {
	if !isPrintableKey(c) {
		return ""
	}
	if c.Key == "space" {
		return " "
	}
	if c.has("shift") {
		return strings.ToUpper(c.Key)
	}
	return c.Key
}
