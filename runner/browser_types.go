package main

import (
	"context"
	"encoding/json"
	"time"
)

// Tipos e interfaces do navegador do agente (passo 10, fatia 01).
// O Chromium real fica atrás de BrowserDriver/BrowserSession para os testes não dependerem dele.

const (
	browserIdleTimeout   = 10 * time.Minute
	browserMaxTabs       = 8
	browserMaxURL        = 2048
	browserMaxPath       = 1024
	browserMaxQuery      = 512
	browserMaxTypeText   = 4000
	browserReadDefault   = 20000
	browserReadMax       = 50000
	browserMaxScreenshot = 1 << 20
	frameMinInterval     = 500 * time.Millisecond
	frameControlInterval = 100 * time.Millisecond
	frameKeepAlive       = 5 * time.Second
	frameMaxWidth        = 1024
	frameMaxBase64       = 273068
)

// browserDomain é uma entrada da lista de domínios do agente (`turn.browser.domains`).
type browserDomain struct {
	Domain      string `json:"domain"`
	FreeActions bool   `json:"freeActions"`
}

// browserTurnWire é o `turn.browser` do protocolo v11.
type browserTurnWire struct {
	Enabled         bool            `json:"enabled"`
	Domains         []browserDomain `json:"domains"`
	ApprovedDomains []string        `json:"approvedDomains,omitempty"`
}

// browserCall identifica quem chama uma ferramenta browser_*.
type browserCall struct {
	OrgID   string
	AgentID string
	RunID   string
	Cfg     browserTurnWire
	Ctx     context.Context // cancelamento do turno; nil = Background
}

type contentBlock struct {
	Type     string `json:"type"`
	Text     string `json:"text,omitempty"`
	Data     string `json:"data,omitempty"`
	MimeType string `json:"mimeType,omitempty"`
}

// toolResult é o resultado MCP de uma ferramenta; Code só existe para testes e registro.
type toolResult struct {
	Content []contentBlock `json:"content"`
	IsError bool           `json:"isError"`
	Code    string         `json:"-"`
}

func (r toolResult) raw() json.RawMessage {
	out, _ := json.Marshal(r)
	return out
}

type approvalFunc func(ctx context.Context, toolName string, input map[string]any) (string, error)

type PageInfo struct {
	Title  string
	URL    string
	Status int
}

// NavVerdict é a decisão sobre uma navegação de topo.
// Kind: allow | approval | invalid | blocked.
type NavVerdict struct {
	Kind   string
	Code   string
	Domain string
	URL    string // sem query nem fragmento (para mostrar na aprovação)
	RawURL string // URL original, para reabrir após a aprovação
}

type ActionResult struct {
	Summary string
	Page    PageInfo
	Blocked *NavVerdict // navegação abortada pelo guarda durante a ação
}

type ClickTarget struct {
	Ref  string
	Text string
	X, Y *float64
}

type ElementInfo struct {
	Tag        string   `json:"tag"`
	Type       string   `json:"type"`
	Sensitive  bool     `json:"sensitive"`
	Submit     bool     `json:"submit"`
	InForm     bool     `json:"inForm"`
	FormAction string   `json:"formAction"`
	FieldNames []string `json:"fields"`
	Href       string   `json:"href"`
}

type A11yNode struct {
	Ref       string `json:"ref"`
	Role      string `json:"role"`
	Name      string `json:"name"`
	Value     string `json:"value"`
	Sensitive bool   `json:"sensitive"`
}

type ReadResult struct {
	URL   string
	Title string
	Text  string
	Nodes []A11yNode
}

type TabInfo struct {
	ID     string
	Index  int
	Title  string
	URL    string
	Active bool
}

type ScreenInput struct {
	Kind         string  `json:"kind"`
	ControlEpoch uint64  `json:"controlEpoch,omitempty"`
	RequestID    string  `json:"requestId,omitempty"`
	SessionKind  string  `json:"sessionKind"`
	NavAction    string  `json:"navAction,omitempty"`
	URL          string  `json:"url,omitempty"`
	TabID        string  `json:"tabId,omitempty"`
	X            float64 `json:"x,omitempty"`
	Y            float64 `json:"y,omitempty"`
	Button       string  `json:"button,omitempty"`
	Key          string  `json:"key,omitempty"`
	Text         string  `json:"text,omitempty"`
	DX           float64 `json:"dx,omitempty"`
	DY           float64 `json:"dy,omitempty"`
}

type LaunchOptions struct {
	ProfileDir  string
	ProxyURL    string
	InsecureTLS bool // só testes (certificado autoassinado)
}

type BrowserSession interface {
	SetNavGuard(func(rawURL string) NavVerdict)
	// SetSubmitPolicy informa se um destino tem "ações livres"; AllowSubmit arma a liberação de POST de navegação.
	SetSubmitPolicy(free func(rawURL string) bool)
	// TakePending devolve (e limpa) um bloqueio assíncrono ainda não tratado (meta refresh, location por timer).
	TakePending() *NavVerdict
	AllowSubmit(dest string) // arma UM destino (URL sem query); "" desarma
	Open(ctx context.Context, rawURL string, newTab bool) (ActionResult, error)
	Resolve(ctx context.Context, target ClickTarget) (ElementInfo, error)
	ResolveRef(ctx context.Context, ref string) (ElementInfo, error)
	Click(ctx context.Context, target ClickTarget) (ActionResult, error)
	Type(ctx context.Context, ref, text string, submit bool) (ActionResult, error)
	Read(ctx context.Context, maxChars int) (ReadResult, error)
	Screenshot(ctx context.Context, fullPage bool, quality int) ([]byte, error)
	FocusSensitive(ctx context.Context) bool
	Tabs(ctx context.Context) ([]TabInfo, error)
	NewTab(ctx context.Context) error
	SwitchTab(ctx context.Context, index int) error
	CloseTab(ctx context.Context, index int) error
	NavigateHistory(ctx context.Context, action string) error
	Input(ctx context.Context, in ScreenInput) error
	Close() error
}

type BrowserDriver interface {
	Installed() (bool, string)
	Launch(ctx context.Context, opts LaunchOptions) (BrowserSession, error)
}

// Quadros enviados ao servidor (protocolo v11 §4).
type screenFrameOut struct {
	Type        string `json:"type"`
	RunID       string `json:"runId"`
	SessionKind string `json:"sessionKind"`
	Seq         int    `json:"seq"`
	TS          int64  `json:"ts"`
	Width       int    `json:"width"`
	Height      int    `json:"height"`
	Mime        string `json:"mime"`
	Data        string `json:"data,omitempty"`
	Placeholder string `json:"placeholder,omitempty"`
}

// screenStartedOut avisa o servidor que a sessão de navegador abriu (`screen.started`, protocolo v11).
type screenStartedOut struct {
	Type        string `json:"type"`
	RunID       string `json:"runId"`
	AgentID     string `json:"agentId"`
	SessionKind string `json:"sessionKind"`
	StartedAt   string `json:"startedAt"`
}

// evidenceUploadOut leva o JPEG da evidência ao servidor (`evidence.upload`).
type evidenceUploadOut struct {
	Type  string `json:"type"`
	RunID string `json:"runId"`
	Seq   int    `json:"seq"`
	Kind  string `json:"kind"`
	Mime  string `json:"mime"`
	Data  string `json:"data"`
}

type screenEndedOut struct {
	Type        string `json:"type"`
	RunID       string `json:"runId"`
	SessionKind string `json:"sessionKind"`
	Reason      string `json:"reason"`
	EndedAt     string `json:"endedAt"`
}

type screenControlAck struct {
	Type   string `json:"type"`
	RunID  string `json:"runId"`
	Action string `json:"action"`
	Ok     bool   `json:"ok"`
	Code   string `json:"code,omitempty"`
}

type screenTab struct {
	ID     string `json:"id"`
	URL    string `json:"url"`
	Title  string `json:"title"`
	Active bool   `json:"active"`
}

type screenTabsOut struct {
	Type        string      `json:"type"`
	RunID       string      `json:"runId"`
	SessionKind string      `json:"sessionKind"`
	Tabs        []screenTab `json:"tabs"`
}

type screenNavResult struct {
	Type         string `json:"type"`
	RunID        string `json:"runId"`
	ControlEpoch uint64 `json:"controlEpoch"`
	RequestID    string `json:"requestId,omitempty"`
	OK           bool   `json:"ok"`
	Code         string `json:"code,omitempty"`
}

type profileDeletedOut struct {
	Type      string `json:"type"`
	RequestID string `json:"requestId"`
	Ok        bool   `json:"ok"`
	Code      string `json:"code,omitempty"`
}

type browserCapabilities struct {
	Installed bool   `json:"installed"`
	Version   string `json:"version,omitempty"`
}
