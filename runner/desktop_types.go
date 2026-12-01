package main

import (
	"context"
	"errors"
	"time"
)

// Tipos e interfaces do desktop do agente (passo 10, fatia 02).
// Todo acesso ao SO fica atrás de DesktopDriver para os testes unitários rodarem em qualquer lugar.

const (
	desktopMaxText        = 2000
	desktopMaxScroll      = 3000
	desktopMaxImageWidth  = 1568
	desktopMinInterval    = 100 * time.Millisecond
	desktopExpiringWindow = 60 * time.Second
	desktopPermInterval   = 30 * time.Second
	desktopEvidenceEvery  = time.Second
	desktopDangerWindow   = 5 * time.Second
	desktopFrameWidth     = 1024
	desktopTypeChunk      = 16
	desktopTypedKeep      = 512
)

// errDesktopFatal marca uma falha irrecuperável do driver (ex.: sem servidor de janelas): encerra a sessão com `error`.
var errDesktopFatal = errors.New("desktop: falha irrecuperável da plataforma")

// DesktopPermissions usa "granted" | "denied" | "unknown"; só "granted" libera.
type DesktopPermissions struct {
	Accessibility   string
	ScreenRecording string
}

func (p DesktopPermissions) ok() bool {
	return p.Accessibility == "granted" && p.ScreenRecording == "granted"
}

type AppInfo struct {
	BundleID string
	Name     string
}

// FocusInfo descreve o elemento com foco de teclado. Known=false: a Acessibilidade não soube dizer.
type FocusInfo struct {
	Known  bool
	Secure bool
	Role   string
}

// KeyCombo é uma combinação normalizada: modificadores (cmd, ctrl, option, shift) e uma tecla.
type KeyCombo struct {
	Mods []string
	Key  string
}

type DesktopDriver interface {
	Platform() string
	Supported() bool
	HostApp() string
	Permissions() DesktopPermissions
	// ScreenSize devolve o tamanho da tela principal em pontos.
	ScreenSize() (w, h float64, err error)
	// Capture devolve um JPEG da tela principal (qualquer resolução).
	Capture(ctx context.Context) ([]byte, error)
	Frontmost() (AppInfo, error)
	// WindowOwnerAt devolve o app dono da janela sob o ponto (pontos). found=false: nenhuma janela (desktop).
	WindowOwnerAt(x, y float64) (app AppInfo, found bool, err error)
	Focus() FocusInfo
	Click(ctx context.Context, x, y float64, button string) error
	Type(ctx context.Context, text string) error
	Key(ctx context.Context, c KeyCombo) error
	Scroll(ctx context.Context, x, y, dx, dy float64) error
	// ReleaseAll solta todas as teclas e botões pressionados. Nunca bloqueia por muito tempo.
	ReleaseAll() error
}

type desktopApp struct {
	BundleID string `json:"bundleId"`
	Name     string `json:"name"`
}

type desktopSessionWire struct {
	SessionID    string   `json:"sessionId"`
	Validity     string   `json:"validity"`
	GrantedAt    string   `json:"grantedAt"`
	ExpiresAt    string   `json:"expiresAt,omitempty"`
	ApprovedApps []string `json:"approvedApps,omitempty"`
}

// desktopTurnWire é o `turn.desktop` do protocolo v11.
type desktopTurnWire struct {
	Enabled bool                `json:"enabled"`
	Apps    []desktopApp        `json:"apps"`
	Session *desktopSessionWire `json:"session,omitempty"`
}

// desktopCall identifica quem chama uma ferramenta desktop_*.
type desktopCall struct {
	OrgID   string
	AgentID string
	RunID   string
	Cfg     desktopTurnWire
	Ctx     context.Context
}

// desktopCapabilities é o `hello.capabilities.desktop` do protocolo v11.
type desktopCapabilities struct {
	Platform        string `json:"platform"`
	Supported       bool   `json:"supported"`
	HostApp         string `json:"hostApp,omitempty"`
	Accessibility   string `json:"accessibility"`
	ScreenRecording string `json:"screenRecording"`
}

type screenPermissionsOut struct {
	Type            string `json:"type"`
	Accessibility   string `json:"accessibility"`
	ScreenRecording string `json:"screenRecording"`
}

type desktopSessionStatus struct {
	Active    bool
	Expiring  bool
	ExpiresAt time.Time
}

// typedBuffer guarda os últimos caracteres digitados num app e campo. Zera ao trocar de app ou de campo e depois
// de 60 s sem digitar; clicar NÃO zera (o comando pode ser montado com cliques no meio).
type typedBuffer struct {
	app, role string
	buf       []rune
	at        time.Time
}

const desktopTypedIdle = 60 * time.Second

func (b *typedBuffer) view(app, role string, now time.Time) string {
	if b.app != app || b.role != role || now.Sub(b.at) > desktopTypedIdle {
		return ""
	}
	return string(b.buf)
}

func (b *typedBuffer) add(app, role, text string, now time.Time) {
	if b.app != app || b.role != role || now.Sub(b.at) > desktopTypedIdle {
		b.app, b.role, b.buf = app, role, nil
	}
	b.at = now
	b.buf = append(b.buf, []rune(text)...)
	if len(b.buf) > desktopTypedKeep {
		b.buf = append([]rune(nil), b.buf[len(b.buf)-desktopTypedKeep:]...)
	}
}
