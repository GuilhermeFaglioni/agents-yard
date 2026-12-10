//go:build darwin && cgo

package main

/*
#cgo CFLAGS: -fobjc-arc
#cgo LDFLAGS: -framework AppKit -framework ApplicationServices -framework CoreGraphics -framework Foundation
#include <stdlib.h>
#include "desktop_darwin.h"
*/
import "C"

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf16"
	"unsafe"
)

// Driver real do macOS: cgo (CoreGraphics, ApplicationServices, AppKit) e `screencapture` só para a imagem
// (CGWindowListCreateImage é obsoleta desde o macOS 15). Nunca é usado pelos testes unitários.

type darwinDesktop struct {
	mu      sync.Mutex
	held    map[int]bool // teclas pressionadas
	buttons map[int]bool // botões pressionados
	lastX   float64
	lastY   float64
}

func newDesktopDriver() DesktopDriver {
	return &darwinDesktop{held: map[int]bool{}, buttons: map[int]bool{}}
}

func (d *darwinDesktop) Platform() string { return "darwin" }
func (d *darwinDesktop) Supported() bool  { return true }

func state(ok C.int) string {
	if ok != 0 {
		return "granted"
	}
	return "denied"
}

func (d *darwinDesktop) Permissions() DesktopPermissions {
	return DesktopPermissions{Accessibility: state(C.yd_ax_trusted()), ScreenRecording: state(C.yd_screen_access())}
}

// HostApp é o app que inicia o runner: o primeiro ancestral dentro de um `.app`; senão o binário do runner.
func (d *darwinDesktop) HostApp() string {
	pid := os.Getpid()
	for i := 0; i < 12 && pid > 1; i++ {
		out, err := exec.Command("/bin/ps", "-o", "ppid=,comm=", "-p", strconv.Itoa(pid)).Output()
		if err != nil {
			break
		}
		fields := strings.Fields(strings.TrimSpace(string(out)))
		if len(fields) < 2 {
			break
		}
		comm := strings.Join(fields[1:], " ")
		if idx := strings.Index(comm, ".app/Contents/MacOS/"); idx >= 0 {
			return strings.TrimSuffix(filepath.Base(comm[:idx+4]), ".app")
		}
		next, err := strconv.Atoi(fields[0])
		if err != nil {
			break
		}
		pid = next
	}
	return filepath.Base(os.Args[0])
}

func (d *darwinDesktop) ScreenSize() (float64, float64, error) {
	var w, h C.double
	if C.yd_screen_size(&w, &h) != 0 {
		return 0, 0, errDesktopFatal
	}
	return float64(w), float64(h), nil
}

func (d *darwinDesktop) Capture(ctx context.Context) ([]byte, error) {
	dir, err := os.MkdirTemp("", "yard-shot-")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(dir)
	path := filepath.Join(dir, "s.jpg")
	cctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	if err := exec.CommandContext(cctx, "/usr/sbin/screencapture", "-x", "-m", "-t", "jpg", path).Run(); err != nil {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return nil, fmt.Errorf("%w: captura: %v", errDesktopFatal, err)
	}
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("%w: captura: %v", errDesktopFatal, err)
	}
	return b, nil
}

// evErr: falha ao criar ou postar um evento é erro da plataforma e encerra a sessão com `error`.
func evErr(rc C.int) error {
	if rc != 0 {
		return errDesktopFatal
	}
	return nil
}

func cstr(buf []C.char) string { return C.GoString(&buf[0]) }

func (d *darwinDesktop) Frontmost() (AppInfo, error) {
	var b, n [256]C.char
	if C.yd_frontmost(&b[0], 256, &n[0], 256) != 0 {
		return AppInfo{}, errors.New("sem app em primeiro plano")
	}
	return AppInfo{BundleID: cstr(b[:]), Name: cstr(n[:])}, nil
}

func (d *darwinDesktop) WindowOwnerAt(x, y float64) (AppInfo, bool, error) {
	var b, n [256]C.char
	switch C.yd_window_owner(C.double(x), C.double(y), &b[0], 256, &n[0], 256) {
	case 1:
		return AppInfo{BundleID: cstr(b[:]), Name: cstr(n[:])}, true, nil
	case 0:
		return AppInfo{}, false, nil
	}
	return AppInfo{}, false, errors.New("lista de janelas indisponível")
}

func (d *darwinDesktop) Focus() FocusInfo {
	var secure C.int
	var role [128]C.char
	if C.yd_focus(&secure, &role[0], 128) != 0 {
		return FocusInfo{Known: false, Secure: secure != 0}
	}
	return FocusInfo{Known: true, Secure: secure != 0, Role: cstr(role[:])}
}

func buttonCode(b string) C.int {
	switch b {
	case "right":
		return 1
	case "middle":
		return 2
	}
	return 0
}

func (d *darwinDesktop) Click(ctx context.Context, x, y float64, button string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	b := buttonCode(button)
	d.mu.Lock()
	d.lastX, d.lastY = x, y
	d.buttons[int(b)] = true
	d.mu.Unlock()
	rc := C.yd_mouse_click(C.double(x), C.double(y), b)
	d.mu.Lock()
	delete(d.buttons, int(b))
	d.mu.Unlock()
	return evErr(rc)
}

func (d *darwinDesktop) Type(ctx context.Context, text string) error {
	for _, r := range text {
		if err := ctx.Err(); err != nil {
			return err
		}
		if isLineBreak(r) {
			if err := d.Key(ctx, KeyCombo{Key: "return"}); err != nil {
				return err
			}
			continue
		}
		units := utf16.Encode([]rune{r})
		if err := evErr(C.yd_type_utf16((*C.uint16_t)(unsafe.Pointer(&units[0])), C.int(len(units)))); err != nil {
			return err
		}
		time.Sleep(4 * time.Millisecond)
	}
	return nil
}

const (
	flagShift = 0x20000
	flagCtrl  = 0x40000
	flagAlt   = 0x80000
	flagCmd   = 0x100000
)

var modCodes = map[string]struct {
	code int
	flag uint64
}{"shift": {56, flagShift}, "ctrl": {59, flagCtrl}, "option": {58, flagAlt}, "cmd": {55, flagCmd}}

var keyCodes = map[string]int{
	"a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9, "b": 11, "q": 12, "w": 13, "e": 14, "r": 15,
	"y": 16, "t": 17, "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23, "=": 24, "9": 25, "7": 26, "-": 27, "8": 28, "0": 29,
	"]": 30, "o": 31, "u": 32, "[": 33, "i": 34, "p": 35, "return": 36, "l": 37, "j": 38, "'": 39, "k": 40, ";": 41, "\\": 42,
	",": 43, "/": 44, "n": 45, "m": 46, ".": 47, "tab": 48, "space": 49, "`": 50, "delete": 51, "escape": 53, "enter": 76,
	"forwarddelete": 117, "home": 115, "end": 119, "pageup": 116, "pagedown": 121, "left": 123, "right": 124, "down": 125, "up": 126,
	"f1": 122, "f2": 120, "f3": 99, "f4": 118, "f5": 96, "f6": 97, "f7": 98, "f8": 100, "f9": 101, "f10": 109, "f11": 103, "f12": 111,
	"f13": 105, "f14": 107, "f15": 113, "f16": 106, "f17": 64, "f18": 79, "f19": 80, "f20": 90,
}

func (d *darwinDesktop) Key(ctx context.Context, c KeyCombo) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	var flags uint64
	var order []int
	for _, m := range c.Mods {
		mc := modCodes[m]
		flags |= mc.flag
		order = append(order, mc.code)
	}
	release := func() {
		d.mu.Lock()
		defer d.mu.Unlock()
		for i := len(order) - 1; i >= 0; i-- {
			C.yd_key(C.int(order[i]), 0, 0)
			delete(d.held, order[i])
		}
	}
	for _, code := range order {
		d.mu.Lock()
		d.held[code] = true
		d.mu.Unlock()
		if err := evErr(C.yd_key(C.int(code), C.uint64_t(flags), 1)); err != nil {
			release()
			return err
		}
	}
	defer release()
	code, ok := keyCodes[c.Key]
	if !ok {
		units := utf16.Encode([]rune(c.Key))
		if len(units) == 0 {
			return errors.New("tecla desconhecida")
		}
		return evErr(C.yd_type_utf16((*C.uint16_t)(unsafe.Pointer(&units[0])), C.int(len(units))))
	}
	d.mu.Lock()
	d.held[code] = true
	d.mu.Unlock()
	rc := C.yd_key(C.int(code), C.uint64_t(flags), 1)
	time.Sleep(10 * time.Millisecond)
	C.yd_key(C.int(code), C.uint64_t(flags), 0)
	d.mu.Lock()
	delete(d.held, code)
	d.mu.Unlock()
	return evErr(rc)
}

func (d *darwinDesktop) Scroll(ctx context.Context, x, y, dx, dy float64) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	// dy positivo rola para baixo: a roda do macOS usa o sinal contrário
	return evErr(C.yd_scroll(C.double(x), C.double(y), C.int(-dx), C.int(-dy)))
}

func (d *darwinDesktop) ReleaseAll() error {
	d.mu.Lock()
	keys := make([]int, 0, len(d.held))
	for k := range d.held {
		keys = append(keys, k)
	}
	buttons := make([]int, 0, len(d.buttons))
	for b := range d.buttons {
		buttons = append(buttons, b)
	}
	x, y := d.lastX, d.lastY
	d.held, d.buttons = map[int]bool{}, map[int]bool{}
	d.mu.Unlock()
	for _, k := range keys {
		C.yd_key(C.int(k), 0, 0)
	}
	for _, b := range buttons {
		C.yd_mouse_up(C.int(b), C.double(x), C.double(y))
	}
	return nil
}
