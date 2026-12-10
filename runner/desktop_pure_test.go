package main

import (
	"strings"
	"testing"
)

func TestA25_ParseKeys(t *testing.T) {
	ok := map[string]KeyCombo{
		"a":               {Key: "a"},
		"Return":          {Key: "return"},
		"enter":           {Key: "enter"},
		"esc":             {Key: "escape"},
		"Command+Shift+Q": {Mods: []string{"cmd", "shift"}, Key: "q"},
		"control+cmd+q":   {Mods: []string{"ctrl", "cmd"}, Key: "q"},
		"alt+tab":         {Mods: []string{"option"}, Key: "tab"},
		"cmd+option+esc":  {Mods: []string{"cmd", "option"}, Key: "escape"},
		"cmd + space":     {Mods: []string{"cmd"}, Key: "space"},
		"f5":              {Key: "f5"},
		"cmd+1":           {Mods: []string{"cmd"}, Key: "1"},
		"shift+/":         {Mods: []string{"shift"}, Key: "/"},
		"DELETE":          {Key: "delete"},
		"cmd+shift+cmd+a": {Mods: []string{"cmd", "shift"}, Key: "a"},
	}
	for in, want := range ok {
		got, err := parseKeyCombo(in)
		if err != nil || got.Key != want.Key || strings.Join(got.Mods, ",") != strings.Join(want.Mods, ",") {
			t.Fatalf("%q: %+v %v (esperado %+v)", in, got, err, want)
		}
	}
	for _, bad := range []string{"", " ", "cmd+", "+a", "cmd+naoexiste", "a b", "cmd+shift", "ab", strings.Repeat("a", 65)} {
		if _, err := parseKeyCombo(bad); err == nil {
			t.Fatalf("%q devia falhar", bad)
		}
	}
	for key, want := range map[string]bool{"a": true, "space": true, "1": true, "/": true, "return": false, "tab": false, "escape": false, "up": false, "f1": false, "delete": false} {
		if isPrintableKey(KeyCombo{Key: key}) != want {
			t.Fatalf("imprimível %q = %v", key, !want)
		}
	}
	if !isPrintableKey(KeyCombo{Mods: []string{"shift"}, Key: "a"}) || isPrintableKey(KeyCombo{Mods: []string{"cmd"}, Key: "a"}) || isPrintableKey(KeyCombo{Mods: []string{"ctrl"}, Key: "a"}) {
		t.Fatal("cmd/ctrl não contam como digitação")
	}
}

func TestA25_DangerText(t *testing.T) {
	for _, s := range []string{"sudo x", "SUDO x", "rm -rf /", "rm  -rf x", "killall x", "shutdown", "reboot", "diskutil", "osascript", "pbcopy", "pbpaste", "open -a Foo"} {
		if dangerousText(s) == "" {
			t.Fatalf("%q devia ser perigoso", s)
		}
	}
	for _, s := range []string{"olá mundo", "pseudocódigo", "transformar", "abra a porta"} {
		if dangerousText(s) != "" {
			t.Fatalf("%q não é perigoso", s)
		}
	}
	if !isSubmitKey(KeyCombo{Key: "return"}) || !isSubmitKey(KeyCombo{Key: "enter"}) || !isSubmitKey(KeyCombo{Mods: []string{"cmd"}, Key: "return"}) || isSubmitKey(KeyCombo{Key: "tab"}) {
		t.Fatal("teclas de envio")
	}
}

func TestA26_HopTrackerPerChain(t *testing.T) {
	var h hopTracker
	// duas cadeias intercaladas, 15 saltos cada: 30 no total, nenhuma passa de 20
	a, b := "https://a.exemplo/0", "https://b.exemplo/0"
	for i := 1; i <= 15; i++ {
		na := "https://a.exemplo/" + string(rune('a'+i))
		nb := "https://b.exemplo/" + string(rune('a'+i))
		if n, many := h.Advance(a, na); many || n != i {
			t.Fatalf("cadeia A salto %d: %d %v", i, n, many)
		}
		if n, many := h.Advance(b, nb); many || n != i {
			t.Fatalf("cadeia B salto %d: %d %v", i, n, many)
		}
		a, b = na, nb
	}
	// uma cadeia que passa de 20 estoura
	var g hopTracker
	cur := "https://c.exemplo/0"
	for i := 1; i <= maxRedirectHops; i++ {
		next := cur + "x"
		if _, many := g.Advance(cur, next); many {
			t.Fatalf("salto %d ainda vale", i)
		}
		cur = next
	}
	if _, many := g.Advance(cur, cur+"x"); !many {
		t.Fatal("o salto 21 estoura")
	}
	// fim da cadeia e reset liberam a contagem
	var k hopTracker
	k.Advance("u1", "u2")
	k.Done("u2")
	if n, _ := k.Advance("u2", "u3"); n != 1 {
		t.Fatalf("depois de Done, nova cadeia: %d", n)
	}
	k.Reset()
	if n, _ := k.Advance("u3", "u4"); n != 1 {
		t.Fatalf("depois de Reset: %d", n)
	}
}
