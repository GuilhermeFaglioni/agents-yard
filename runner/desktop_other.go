//go:build !darwin || !cgo

package main

import (
	"context"
	"errors"
)

// Fora do macOS (ou sem cgo) o desktop não existe: toda ferramenta devolve desktop_unsupported_platform.

type unsupportedDesktop struct{}

func newDesktopDriver() DesktopDriver { return unsupportedDesktop{} }

var errDesktopUnsupported = errors.New("desktop não suportado nesta plataforma")

func (unsupportedDesktop) Platform() string { return goos() }
func (unsupportedDesktop) Supported() bool  { return false }
func (unsupportedDesktop) HostApp() string  { return "" }
func (unsupportedDesktop) Permissions() DesktopPermissions {
	return DesktopPermissions{"unknown", "unknown"}
}
func (unsupportedDesktop) ScreenSize() (float64, float64, error) {
	return 0, 0, errDesktopUnsupported
}
func (unsupportedDesktop) Capture(context.Context) ([]byte, error) { return nil, errDesktopUnsupported }
func (unsupportedDesktop) Frontmost() (AppInfo, error)             { return AppInfo{}, errDesktopUnsupported }
func (unsupportedDesktop) WindowOwnerAt(float64, float64) (AppInfo, bool, error) {
	return AppInfo{}, false, errDesktopUnsupported
}
func (unsupportedDesktop) Focus() FocusInfo { return FocusInfo{} }
func (unsupportedDesktop) Click(context.Context, float64, float64, string) error {
	return errDesktopUnsupported
}
func (unsupportedDesktop) Type(context.Context, string) error  { return errDesktopUnsupported }
func (unsupportedDesktop) Key(context.Context, KeyCombo) error { return errDesktopUnsupported }
func (unsupportedDesktop) Scroll(context.Context, float64, float64, float64, float64) error {
	return errDesktopUnsupported
}
func (unsupportedDesktop) ReleaseAll() error { return nil }
