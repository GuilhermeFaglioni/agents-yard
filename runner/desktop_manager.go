package main

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

type desktopManagerOptions struct {
	Driver DesktopDriver
	Now    func() time.Time
	Home   string
	Emit   func(frame any)
	// Sleep espera d ou até ctx terminar (testes avançam o relógio falso).
	Sleep func(ctx context.Context, d time.Duration)
}

type desktopSession struct {
	id, runID, agentID, orgID string
	validity                  string
	grantedAt, expiresAt      time.Time // expiresAt zero = até o fim da execução
	approved                  map[string]bool
	actCtx                    context.Context
	cancel                    context.CancelFunc
	actMu                     sync.Mutex
	ended                     bool
	lastAction                time.Time
	humanControl              bool
	cmdW                      cmdWHistory
	frameSeq                  int
	hasFrame                  bool
	lastHash                  [32]byte
	lastFrameAt               time.Time
	lastPlaceholder           bool
}

type desktopManager struct {
	opts     desktopManagerOptions
	mu       sync.Mutex
	sess     *desktopSession // uma sessão por máquina
	endedIDs map[string]bool
	watching map[string]bool
	evSeq    map[string]int
	evLast   map[string]time.Time
	evDir    map[string]string
	perm     DesktopPermissions
	permSeen bool
	permAt   time.Time
	closed   bool
	stopLoop context.CancelFunc
	qmu      sync.Mutex
	jobs     []func()
	working  bool
	wg       sync.WaitGroup
}

func newDesktopManager(opts desktopManagerOptions) *desktopManager {
	if opts.Now == nil {
		opts.Now = time.Now
	}
	if opts.Emit == nil {
		opts.Emit = func(any) {}
	}
	if opts.Sleep == nil {
		opts.Sleep = func(ctx context.Context, d time.Duration) {
			t := time.NewTimer(d)
			defer t.Stop()
			select {
			case <-t.C:
			case <-ctx.Done():
			}
		}
	}
	return &desktopManager{opts: opts, endedIDs: map[string]bool{}, watching: map[string]bool{}, evSeq: map[string]int{}, evLast: map[string]time.Time{}, evDir: map[string]string{}}
}

// Start roda a varredura (expiração, permissões) e a produção de frames.
func (m *desktopManager) Start(ctx context.Context) {
	ctx, cancel := context.WithCancel(ctx)
	m.mu.Lock()
	m.stopLoop = cancel
	m.mu.Unlock()
	go func() {
		ticker := time.NewTicker(250 * time.Millisecond)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				m.Sweep()
				m.Tick()
			}
		}
	}()
}

func (m *desktopManager) Capabilities() desktopCapabilities {
	d := m.opts.Driver
	caps := desktopCapabilities{Platform: d.Platform(), Supported: d.Supported(), HostApp: d.HostApp(), Accessibility: "unknown", ScreenRecording: "unknown"}
	if caps.Supported {
		p := d.Permissions()
		caps.Accessibility, caps.ScreenRecording = p.Accessibility, p.ScreenRecording
	}
	return caps
}

func (m *desktopManager) EvidencePath(orgID, agentID, runID string, seq int) string {
	if !safeID(orgID) || !safeID(agentID) || !safeID(runID) {
		return ""
	}
	return filepath.Join(m.opts.Home, "orgs", orgID, "agents", agentID, "evidence", runID, "desktop", fmt.Sprintf("%d.jpg", seq))
}

func (m *desktopManager) ToolDefs() []map[string]any {
	str := map[string]any{"type": "string"}
	num := map[string]any{"type": "number"}
	obj := func(props map[string]any, required ...string) map[string]any {
		schema := map[string]any{"type": "object", "properties": props}
		if len(required) > 0 {
			schema["required"] = required
		}
		return schema
	}
	tool := func(name, desc string, schema map[string]any) map[string]any {
		return map[string]any{"name": name, "description": desc, "inputSchema": schema}
	}
	return []map[string]any{
		tool("desktop_screenshot", "Captura a tela do desktop como imagem (evidência). Coordenadas das outras ferramentas são pixels desta imagem.", obj(map[string]any{})),
		tool("desktop_click", "Clica em (x, y) na imagem da captura; só em janelas de apps permitidos.", obj(map[string]any{"x": num, "y": num, "button": map[string]any{"type": "string", "enum": []string{"left", "right", "middle"}}}, "x", "y")),
		tool("desktop_type", "Digita texto (até 2000 caracteres); nunca em campo de senha.", obj(map[string]any{"text": str}, "text")),
		tool("desktop_key", "Pressiona uma tecla ou combinação (ex.: return, cmd+a).", obj(map[string]any{"keys": str}, "keys")),
		tool("desktop_scroll", "Rola em (x, y); dy positivo rola para baixo.", obj(map[string]any{"x": num, "y": num, "dx": num, "dy": num}, "x", "y", "dy")),
	}
}

var desktopToolNames = map[string]bool{"desktop_screenshot": true, "desktop_click": true, "desktop_type": true, "desktop_key": true, "desktop_scroll": true}

// ---- sessão ----

func parseValidity(v string) (time.Duration, bool) {
	switch v {
	case "15m":
		return 15 * time.Minute, true
	case "1h":
		return time.Hour, true
	case "run":
		return 0, true
	}
	return 0, false
}

func (s *desktopSession) expired(now time.Time) bool {
	return !s.expiresAt.IsZero() && !now.Before(s.expiresAt)
}

func (m *desktopManager) observePerms(cur DesktopPermissions, now time.Time) {
	m.mu.Lock()
	changed := m.permSeen && cur != m.perm
	m.perm, m.permSeen, m.permAt = cur, true, now
	m.mu.Unlock()
	if changed {
		m.opts.Emit(screenPermissionsOut{Type: "screen.permissions", Accessibility: cur.Accessibility, ScreenRecording: cur.ScreenRecording})
	}
}

// end encerra a sessão (idempotente): cancela a ação em curso, solta teclas e botões e avisa o servidor.
func (m *desktopManager) end(s *desktopSession, reason string) {
	m.mu.Lock()
	if m.sess != s || s.ended {
		m.mu.Unlock()
		return
	}
	m.sess = nil
	s.ended = true
	m.endedIDs[s.id] = true
	delete(m.watching, s.runID)
	m.mu.Unlock()
	s.cancel()
	_ = m.opts.Driver.ReleaseAll()
	m.opts.Emit(screenEndedOut{Type: "screen.ended", RunID: s.runID, SessionKind: "desktop", Reason: reason, EndedAt: m.opts.Now().UTC().Format(time.RFC3339)})
}

// acquire valida o portão da sessão. Devolve a sessão (criada na primeira chamada) ou o erro da ferramenta.
func (m *desktopManager) acquire(c desktopCall) (sess *desktopSession, created bool, failure *toolResult) {
	fail := func(code, msg string) (*desktopSession, bool, *toolResult) {
		r := errResult(code, msg)
		return nil, false, &r
	}
	if !safeID(c.OrgID) || !safeID(c.AgentID) || !safeID(c.RunID) {
		return fail("invalid_input", "identificação inválida")
	}
	w := c.Cfg.Session
	if w == nil || !safeID(w.SessionID) {
		return fail("desktop_session_required", "não há sessão de desktop aprovada; peça uma com desktop_request_session")
	}
	dur, ok := parseValidity(w.Validity)
	granted, err := time.Parse(time.RFC3339, w.GrantedAt)
	if !ok || err != nil {
		return fail("desktop_session_required", "sessão de desktop inválida")
	}
	now := m.opts.Now()
	for {
		m.mu.Lock()
		if m.closed {
			m.mu.Unlock()
			return fail("desktop_closed", "o runner está encerrando")
		}
		if m.endedIDs[w.SessionID] {
			m.mu.Unlock()
			return fail("desktop_session_required", "a sessão de desktop terminou; peça outra com desktop_request_session")
		}
		cur := m.sess
		if cur != nil && cur.expired(now) {
			m.mu.Unlock()
			m.end(cur, "expired")
			continue
		}
		if cur != nil && cur.id == w.SessionID {
			cur.approved = approvedSet(w.ApprovedApps)
			m.mu.Unlock()
			return cur, false, nil
		}
		if cur != nil && cur.runID != c.RunID {
			m.mu.Unlock()
			return fail("desktop_machine_busy", "outro agente usa o desktop desta máquina")
		}
		if cur != nil { // mesma execução, sessão nova: a antiga acabou
			m.mu.Unlock()
			m.end(cur, "run_ended")
			continue
		}
		var exp time.Time
		if dur > 0 {
			exp = granted.Add(dur)
			if !now.Before(exp) {
				m.endedIDs[w.SessionID] = true
				m.mu.Unlock()
				return fail("desktop_session_required", "a sessão de desktop expirou; peça outra com desktop_request_session")
			}
		}
		ctx, cancel := context.WithCancel(context.Background())
		s := &desktopSession{id: w.SessionID, runID: c.RunID, agentID: c.AgentID, orgID: c.OrgID, validity: w.Validity, grantedAt: granted, expiresAt: exp, approved: approvedSet(w.ApprovedApps), actCtx: ctx, cancel: cancel}
		m.sess = s
		m.mu.Unlock()
		return s, true, nil
	}
}

// discard descarta uma sessão recém-criada que não chegou a agir, sem screen.ended.
func (m *desktopManager) discard(s *desktopSession) {
	m.mu.Lock()
	if m.sess == s {
		m.sess = nil
	}
	s.ended = true
	m.mu.Unlock()
	s.cancel()
}

func approvedSet(ids []string) map[string]bool {
	out := map[string]bool{}
	for _, id := range ids {
		out[id] = true
	}
	return out
}

func (m *desktopManager) SessionStatus(runID string) desktopSessionStatus {
	m.mu.Lock()
	defer m.mu.Unlock()
	s := m.sess
	now := m.opts.Now()
	if s == nil || s.runID != runID || s.expired(now) {
		return desktopSessionStatus{}
	}
	st := desktopSessionStatus{Active: true, ExpiresAt: s.expiresAt}
	if !s.expiresAt.IsZero() && s.expiresAt.Sub(now) <= desktopExpiringWindow {
		st.Expiring = true
	}
	return st
}

// ---- chamadas ----

func (m *desktopManager) Call(ctx context.Context, c desktopCall, name string, args map[string]any, approve approvalFunc) toolResult {
	if ctx == nil {
		ctx = context.Background()
	}
	d := m.opts.Driver
	if !d.Supported() {
		return errResult("desktop_unsupported_platform", "o desktop só é suportado no macOS")
	}
	if !c.Cfg.Enabled {
		m.mu.Lock()
		s := m.sess
		m.mu.Unlock()
		if s != nil && s.runID == c.RunID {
			m.end(s, "disabled")
		}
		return errResult("desktop_disabled", "o desktop não está ligado para este agente")
	}
	if !desktopToolNames[name] {
		return errResult("tool_not_found", "ferramenta desconhecida: "+name)
	}
	if args == nil {
		args = map[string]any{}
	}
	sess, created, fail := m.acquire(c)
	if fail != nil {
		return *fail
	}
	now := m.opts.Now()
	perms := d.Permissions()
	m.observePerms(perms, now)
	if !perms.ok() {
		if created {
			m.discard(sess) // sessão que nunca agiu: não conta como revogada
		} else {
			m.end(sess, "permissions_revoked")
		}
		return errResult("desktop_permissions_missing", "faltam as permissões de Acessibilidade e Gravação de Tela para o app que roda o runner")
	}
	m.mu.Lock()
	human := sess.humanControl
	m.mu.Unlock()
	if human {
		return errResult("human_control", "a pessoa assumiu o controle; aguarde ela devolver")
	}
	// ação em curso pode ser cancelada por Parar, expiração ou fim da chamada
	actCtx, cancel := context.WithCancel(sess.actCtx)
	defer cancel()
	stop := context.AfterFunc(ctx, cancel)
	defer stop()

	sess.actMu.Lock()
	defer sess.actMu.Unlock()
	if m.isEnded(sess) {
		return errResult("desktop_session_required", "a sessão de desktop terminou")
	}
	var res toolResult
	if name == "desktop_screenshot" {
		res = m.toolScreenshot(actCtx, c, sess)
	} else {
		res = m.toolAct(actCtx, c, sess, name, args, approve)
	}
	if !res.IsError {
		if st := m.SessionStatus(c.RunID); st.Expiring {
			secs := int(math.Ceil(st.ExpiresAt.Sub(m.opts.Now()).Seconds()))
			res.Content = append(res.Content, contentBlock{Type: "text", Text: fmt.Sprintf("Atenção: a sessão de desktop está expirando (restam %d s).", secs)})
		}
	}
	return res
}

func (m *desktopManager) isEnded(s *desktopSession) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	return s.ended
}

// imageDims devolve a imagem (px) que o modelo vê e o fator pixel→ponto.
func (m *desktopManager) imageDims() (imgW, imgH int, scale float64, err error) {
	w, h, err := m.opts.Driver.ScreenSize()
	if err != nil || w <= 0 || h <= 0 {
		return 0, 0, 0, errors.New("tela indisponível")
	}
	iw := math.Min(w, desktopMaxImageWidth)
	imgW = int(iw)
	imgH = int(math.Round(h * float64(imgW) / w))
	return imgW, imgH, w / float64(imgW), nil
}

// driverFail traduz erro do driver: cancelamento vira parada; fatal encerra com `error`.
func (m *desktopManager) driverFail(ctx context.Context, s *desktopSession, err error) toolResult {
	if ctx.Err() != nil || m.isEnded(s) {
		return errResult("desktop_stopped", "a ação foi interrompida")
	}
	if errors.Is(err, errDesktopFatal) {
		m.end(s, "error")
	}
	return errResult("desktop_error", "falha do sistema ao executar a ação")
}

func desktopAsk(ctx context.Context, approve approvalFunc, tool string, input map[string]any) (string, *toolResult) {
	if approve == nil {
		r := errResult("approval_unavailable", "aprovação indisponível")
		return "", &r
	}
	status, err := approve(ctx, tool, input)
	if err != nil {
		r := errResult("approval_error", "não foi possível pedir a aprovação")
		return "", &r
	}
	return status, nil
}

type dangerReason struct{ action, summary string }

func (m *desktopManager) allowed(c desktopCall, s *desktopSession, bundle string) bool {
	m.mu.Lock()
	ok := s.approved[bundle]
	m.mu.Unlock()
	if ok {
		return true
	}
	for _, a := range c.Cfg.Apps {
		if a.BundleID == bundle {
			return true
		}
	}
	return false
}

func parsePoint(args map[string]any, imgW, imgH int) (x, y float64, ok bool) {
	x, okx := numberArg(args, "x")
	y, oky := numberArg(args, "y")
	if !okx || !oky || math.IsNaN(x) || math.IsNaN(y) || x < 0 || y < 0 || x >= float64(imgW) || y >= float64(imgH) {
		return 0, 0, false
	}
	return x, y, true
}

// toolAct valida a entrada, aplica o portão de apps/perigos/foco e executa click, type, key e scroll.
func (m *desktopManager) toolAct(ctx context.Context, c desktopCall, s *desktopSession, name string, args map[string]any, approve approvalFunc) toolResult {
	d := m.opts.Driver
	bad := func(msg string) toolResult { return errResult("invalid_input", msg) }
	imgW, imgH, scale, err := m.imageDims()
	if err != nil {
		return errResult("desktop_error", "tela indisponível")
	}
	var (
		px, py, dx, dy float64
		button         = "left"
		text           string
		combo          KeyCombo
	)
	hasPoint := false
	switch name {
	case "desktop_click", "desktop_scroll":
		var ok bool
		if px, py, ok = parsePoint(args, imgW, imgH); !ok {
			return bad("x e y devem estar dentro da imagem da captura")
		}
		hasPoint = true
		if name == "desktop_click" {
			if b := stringArg(args, "button"); b != "" {
				if b != "left" && b != "right" && b != "middle" {
					return bad("button deve ser left, right ou middle")
				}
				button = b
			}
		} else {
			var okDY bool
			dy, okDY = numberArg(args, "dy")
			dx, _ = numberArg(args, "dx")
			if !okDY || math.Abs(dy) > desktopMaxScroll || math.Abs(dx) > desktopMaxScroll || math.IsNaN(dx) || math.IsNaN(dy) {
				return bad("dy é obrigatório e |dx|, |dy| ≤ 3000")
			}
		}
	case "desktop_type":
		text = stringArg(args, "text")
		if n := len([]rune(text)); n == 0 || n > desktopMaxText {
			return bad("text deve ter de 1 a 2000 caracteres")
		}
	case "desktop_key":
		if combo, err = parseKeyCombo(stringArg(args, "keys")); err != nil {
			return bad("keys inválido: use uma combinação como return, cmd+a, shift+tab")
		}
	}
	ptX, ptY := px*scale, py*scale

	// 1) apps: em primeiro plano e (clique/rolagem) sob o ponto
	front, ferr := d.Frontmost()
	if ferr != nil {
		return errResult("desktop_app_unknown", "não foi possível identificar o app em primeiro plano")
	}
	apps := []AppInfo{front}
	underIdx := -1
	if hasPoint {
		owner, found, oerr := d.WindowOwnerAt(ptX, ptY)
		if oerr != nil {
			return errResult("desktop_app_unknown", "não foi possível identificar a janela sob o ponto")
		}
		if !found {
			owner = AppInfo{BundleID: finderBundle, Name: "Finder"}
		}
		apps = append(apps, owner)
		underIdx = 1
	}
	var reasons []dangerReason
	for i, a := range apps {
		switch {
		case alwaysDangerousApps[a.BundleID]:
			if name == "desktop_type" && terminalApps[a.BundleID] {
				reasons = append(reasons, dangerReason{"type", "Texto em " + a.Name})
			} else {
				reasons = append(reasons, dangerReason{"app", "Ação em " + a.Name})
			}
		case systemUIApps[a.BundleID] != "":
			reasons = append(reasons, dangerReason{"app", "Clique em " + systemUIApps[a.BundleID]})
		case !m.allowed(c, s, a.BundleID):
			where := "em primeiro plano"
			if i == underIdx {
				where = "sob o ponto"
			}
			return errResult("desktop_app_not_allowed", fmt.Sprintf("o app %s (%s) não está na lista de apps permitidos", a.Name, where))
		}
	}

	// 2) campos seguros e foco desconhecido
	var focus FocusInfo
	focusRead := false
	readFocus := func() FocusInfo {
		if !focusRead {
			focus, focusRead = d.Focus(), true
		}
		return focus
	}
	needsSecureCheck := name == "desktop_type" || (name == "desktop_key" && isPrintableKey(combo))
	if needsSecureCheck {
		f := readFocus()
		if f.Secure {
			return errResult("desktop_password_field", "o foco está em um campo de senha; peça ajuda humana para digitar")
		}
		if !f.Known {
			return errResult("desktop_focus_unknown", "não foi possível confirmar o campo em foco; clique em um campo de texto ou peça ajuda humana")
		}
	}

	// 3) perigos
	now := m.opts.Now()
	switch name {
	case "desktop_key":
		if sum := dangerousKey(combo); sum != "" {
			reasons = append(reasons, dangerReason{"key", sum})
		}
		if isCmdW(combo) {
			m.mu.Lock()
			n := s.cmdW.record(now)
			m.mu.Unlock()
			if n >= 3 {
				reasons = append(reasons, dangerReason{"key", "Fechar janelas em sequência (cmd+w)"})
			}
		}
	case "desktop_type":
		if sum := dangerousText(text); sum != "" {
			reasons = append(reasons, dangerReason{"type", sum})
		}
	}
	if (name == "desktop_key" && isSubmitKey(combo)) || (name == "desktop_type" && strings.Contains(text, "\n")) {
		f := readFocus()
		standard := f.Known && !f.Secure && (f.Role == "AXTextField" || f.Role == "AXTextArea")
		if !standard || messagingApps[front.BundleID] {
			action := "key"
			if name == "desktop_type" {
				action = "type"
			}
			reasons = append(reasons, dangerReason{action, "Tecla de envio fora de um campo de texto padrão ou em app de mensagens"})
		}
	}
	if len(reasons) > 0 {
		var sums []string
		for _, r := range reasons {
			sums = append(sums, r.summary)
		}
		status, fail := desktopAsk(ctx, approve, "desktop_dangerous", map[string]any{"action": reasons[0].action, "summary": strings.Join(sums, "; ")})
		if fail != nil {
			return *fail
		}
		switch status {
		case "approved":
		case "approval_pending":
			return pendingResult()
		default:
			return errResult("desktop_action_denied", "a ação não foi aprovada")
		}
	}

	// 4) ritmo e execução
	m.pace(ctx, s)
	var derr error
	var summary string
	switch name {
	case "desktop_click":
		derr = d.Click(ctx, ptX, ptY, button)
		summary = fmt.Sprintf("Clique %s em (%.0f, %.0f).", button, px, py)
	case "desktop_type":
		derr = d.Type(ctx, text)
		summary = fmt.Sprintf("Digitados %d caracteres.", len([]rune(text)))
	case "desktop_key":
		derr = d.Key(ctx, combo)
		summary = "Tecla " + combo.canon() + " pressionada."
	case "desktop_scroll":
		derr = d.Scroll(ctx, ptX, ptY, dx, dy)
		summary = fmt.Sprintf("Rolagem (%.0f, %.0f) em (%.0f, %.0f).", dx, dy, px, py)
	}
	m.mu.Lock()
	s.lastAction = m.opts.Now()
	m.mu.Unlock()
	if derr != nil {
		return m.driverFail(ctx, s, derr)
	}
	return textResult(summary)
}

// pace garante o intervalo mínimo entre ações.
func (m *desktopManager) pace(ctx context.Context, s *desktopSession) {
	m.mu.Lock()
	last := s.lastAction
	m.mu.Unlock()
	if last.IsZero() {
		return
	}
	if wait := desktopMinInterval - m.opts.Now().Sub(last); wait > 0 {
		m.opts.Sleep(ctx, wait)
	}
}

// captureJPEG captura e reduz a imagem à largura pedida, devolvendo também as dimensões.
func (m *desktopManager) captureJPEG(ctx context.Context, maxW int, qualities []int, maxBytes int) (data []byte, w, h int, err error) {
	raw, err := m.opts.Driver.Capture(ctx)
	if err != nil {
		return nil, 0, 0, err
	}
	for _, q := range qualities {
		out, ow, oh, derr := downscaleJPEG(raw, maxW, q)
		if derr != nil {
			return nil, 0, 0, derr
		}
		data, w, h = out, ow, oh
		if len(out) <= maxBytes {
			return data, w, h, nil
		}
	}
	return data, w, h, errors.New("imagem grande demais")
}

func (m *desktopManager) toolScreenshot(ctx context.Context, c desktopCall, s *desktopSession) toolResult {
	if m.opts.Driver.Focus().Secure {
		return errResult("screenshot_blocked_sensitive_focus", "o foco está em um campo sensível; peça ajuda humana")
	}
	imgW, _, _, err := m.imageDims()
	if err != nil {
		return errResult("desktop_error", "tela indisponível")
	}
	data, w, h, err := m.captureJPEG(ctx, imgW, []int{70, 50, 30, 20}, browserMaxScreenshot)
	if err != nil {
		if ctx.Err() != nil || m.isEnded(s) {
			return errResult("desktop_stopped", "a ação foi interrompida")
		}
		if len(data) > browserMaxScreenshot {
			return errResult("screenshot_too_large", "a captura excede 1 MiB")
		}
		return m.driverFail(ctx, s, err)
	}
	// o foco pode ter ido para um campo sensível durante a captura
	if m.opts.Driver.Focus().Secure {
		return errResult("screenshot_blocked_sensitive_focus", "o foco está em um campo sensível; peça ajuda humana")
	}
	note := fmt.Sprintf("Screenshot capturado (%dx%d). Coordenadas das ações são pixels desta imagem.", w, h)
	if seq := m.storeEvidence(c, data); seq > 0 {
		note += fmt.Sprintf(" Evidência %d.", seq)
	}
	return toolResult{Content: []contentBlock{
		{Type: "text", Text: note},
		{Type: "image", Data: base64.StdEncoding.EncodeToString(data), MimeType: "image/jpeg"},
	}}
}

// storeEvidence grava a evidência (≤ 1 por segundo) e devolve o número, ou 0 se não gravou.
func (m *desktopManager) storeEvidence(c desktopCall, data []byte) int {
	now := m.opts.Now()
	m.mu.Lock()
	if last, ok := m.evLast[c.RunID]; ok && now.Sub(last) < desktopEvidenceEvery {
		m.mu.Unlock()
		return 0
	}
	seq := m.evSeq[c.RunID] + 1
	path := m.EvidencePath(c.OrgID, c.AgentID, c.RunID, seq)
	if path == "" {
		m.mu.Unlock()
		return 0
	}
	m.evSeq[c.RunID], m.evLast[c.RunID], m.evDir[c.RunID] = seq, now, filepath.Dir(path)
	m.mu.Unlock()
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return 0
	}
	if err := os.WriteFile(path, data, 0o600); err != nil {
		return 0
	}
	return seq
}

// EvidenceStored grava o evidenceId do servidor num sidecar; só reage a kind "desktop".
func (m *desktopManager) EvidenceStored(runID string, seq int, evidenceID string, ok bool, code, kind string) {
	if kind != "desktop" {
		return
	}
	m.mu.Lock()
	dir := m.evDir[runID]
	m.mu.Unlock()
	if dir == "" {
		return
	}
	body, _ := json.Marshal(map[string]any{"evidenceId": evidenceID, "ok": ok, "code": code})
	_ = os.WriteFile(filepath.Join(dir, fmt.Sprintf("%d.json", seq)), body, 0o600)
}

// ---- varredura, parar e ciclo de vida ----

func (m *desktopManager) Sweep() {
	now := m.opts.Now()
	m.mu.Lock()
	s := m.sess
	watching := len(m.watching) > 0
	due := !m.permSeen || now.Sub(m.permAt) >= desktopPermInterval
	m.mu.Unlock()
	if s != nil && s.expired(now) {
		m.end(s, "expired")
		return
	}
	if (s != nil || watching) && due {
		cur := m.opts.Driver.Permissions()
		m.observePerms(cur, now)
		if s != nil && !cur.ok() {
			m.end(s, "permissions_revoked")
		}
	}
}

func normalizeStopReason(r string) string {
	switch r {
	case "stopped_by_user", "run_ended", "disabled", "expired":
		return r
	}
	return "stopped_by_user"
}

// Stop atende `screen.stop`: imediato (cancela a ação, solta teclas, trava as ferramentas).
func (m *desktopManager) Stop(runID, reason string) {
	m.mu.Lock()
	s := m.sess
	m.mu.Unlock()
	if s != nil && s.runID == runID {
		m.end(s, normalizeStopReason(reason))
	}
}

// StopAsync cancela já e conclui fora da goroutine de leitura, sem esperar a fila de entrada.
func (m *desktopManager) StopAsync(runID, reason string) {
	m.mu.Lock()
	s := m.sess
	m.mu.Unlock()
	if s != nil && s.runID == runID {
		s.cancel() // a ação em curso para agora
	}
	m.wg.Add(1)
	go func() {
		defer m.wg.Done()
		m.Stop(runID, reason)
	}()
}

func (m *desktopManager) Shutdown() {
	m.mu.Lock()
	if m.closed {
		m.mu.Unlock()
		return
	}
	m.closed = true
	if m.stopLoop != nil {
		m.stopLoop()
	}
	s := m.sess
	m.sess = nil
	if s != nil {
		s.ended = true
		m.endedIDs[s.id] = true
	}
	m.mu.Unlock()
	if s != nil {
		s.cancel()
	}
	_ = m.opts.Driver.ReleaseAll()
}

// ---- frames ao vivo ----

func (m *desktopManager) Watch(runID string, on bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if on {
		m.watching[runID] = true
	} else {
		delete(m.watching, runID)
	}
}

func (m *desktopManager) Tick() {
	m.mu.Lock()
	s := m.sess
	ok := s != nil && m.watching[s.runID]
	m.mu.Unlock()
	if ok {
		m.frame(s)
	}
}

func (m *desktopManager) current(s *desktopSession) bool { return m.sess == s && !s.ended }

func (m *desktopManager) placeholderFrame(s *desktopSession, now time.Time) {
	m.mu.Lock()
	if !m.current(s) || s.lastPlaceholder {
		m.mu.Unlock()
		return
	}
	s.frameSeq++
	s.hasFrame, s.lastPlaceholder, s.lastFrameAt = true, true, now
	frame := screenFrameOut{Type: "screen.frame", RunID: s.runID, SessionKind: "desktop", Seq: s.frameSeq, TS: now.UnixMilli(), Mime: "image/jpeg", Placeholder: "sensitive_focus"}
	m.mu.Unlock()
	m.opts.Emit(frame)
}

func (m *desktopManager) frame(s *desktopSession) {
	ctx, cancel := context.WithTimeout(s.actCtx, 5*time.Second)
	defer cancel()
	now := m.opts.Now()
	m.mu.Lock()
	if !m.current(s) {
		m.mu.Unlock()
		return
	}
	hasFrame, since := s.hasFrame, now.Sub(s.lastFrameAt)
	m.mu.Unlock()
	if hasFrame && since < frameMinInterval {
		return
	}
	d := m.opts.Driver
	if !d.Permissions().ok() {
		return
	}
	if d.Focus().Secure {
		m.placeholderFrame(s, now)
		return
	}
	raw, err := d.Capture(ctx)
	if err != nil {
		return
	}
	if d.Focus().Secure { // o foco pode ter mudado durante a captura
		m.placeholderFrame(s, now)
		return
	}
	hash := sha256.Sum256(raw)
	m.mu.Lock()
	unchanged := s.hasFrame && !s.lastPlaceholder && hash == s.lastHash && now.Sub(s.lastFrameAt) < frameKeepAlive
	m.mu.Unlock()
	if unchanged {
		return
	}
	var data []byte
	var w, h int
	for _, q := range []int{60, 45, 30, 20} {
		out, ow, oh, err := downscaleJPEG(raw, desktopFrameWidth, q)
		if err != nil {
			return
		}
		if base64.StdEncoding.EncodedLen(len(out)) <= frameMaxBase64 {
			data, w, h = out, ow, oh
			break
		}
	}
	if data == nil {
		return
	}
	m.mu.Lock()
	if !m.current(s) {
		m.mu.Unlock()
		return
	}
	s.frameSeq++
	s.hasFrame, s.lastPlaceholder, s.lastHash, s.lastFrameAt = true, false, hash, now
	frame := screenFrameOut{Type: "screen.frame", RunID: s.runID, SessionKind: "desktop", Seq: s.frameSeq, TS: now.UnixMilli(), Width: w, Height: h, Mime: "image/jpeg", Data: base64.StdEncoding.EncodeToString(data)}
	m.mu.Unlock()
	m.opts.Emit(frame)
}

// ---- controle humano ----

func (m *desktopManager) OwnsSession(sessionID string) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.sess != nil && m.sess.id == sessionID
}

func (m *desktopManager) HumanControlled(runID string) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.sess != nil && m.sess.runID == runID && m.sess.humanControl
}

func (m *desktopManager) Control(runID, sessionID, action, memberID string) {
	ack := screenControlAck{Type: "screen.control.ack", RunID: runID, Action: action}
	m.mu.Lock()
	s := m.sess
	if s == nil || s.runID != runID || (action != "take" && action != "release") {
		m.mu.Unlock()
		ack.Code = "no_session"
		m.opts.Emit(ack)
		return
	}
	s.humanControl = action == "take"
	m.mu.Unlock()
	if action == "take" {
		_ = m.opts.Driver.ReleaseAll() // o agente não deixa tecla presa para a pessoa
	}
	ack.Ok = true
	m.opts.Emit(ack)
}

// Input aplica `screen.input` da pessoa; sem controle ativo é descartado. Nunca registra o conteúdo.
func (m *desktopManager) Input(runID string, in ScreenInput) {
	m.mu.Lock()
	s := m.sess
	active := s != nil && s.runID == runID && s.humanControl
	m.mu.Unlock()
	if !active {
		return
	}
	imgW, imgH, scale, err := m.imageDims()
	if err != nil {
		return
	}
	ctx, cancel := context.WithTimeout(s.actCtx, 5*time.Second)
	defer cancel()
	d := m.opts.Driver
	x, y := math.Min(math.Max(in.X, 0), float64(imgW-1))*scale, math.Min(math.Max(in.Y, 0), float64(imgH-1))*scale
	switch in.Kind {
	case "mouse":
		button := in.Button
		if button != "right" && button != "middle" {
			button = "left"
		}
		_ = d.Click(ctx, x, y, button)
	case "scroll":
		_ = d.Scroll(ctx, x, y, in.DX, in.DY)
	case "text":
		if n := len([]rune(in.Text)); n > 0 && n <= desktopMaxText {
			_ = d.Type(ctx, in.Text)
		}
	case "key":
		if combo, err := parseKeyCombo(in.Key); err == nil {
			_ = d.Key(ctx, combo)
		}
	}
}

func (m *desktopManager) InputAsync(runID string, in ScreenInput) {
	m.enqueue(func() { m.Input(runID, in) })
}

// enqueue roda trabalho fora da goroutine que lê o websocket, mantendo a ordem de chegada.
func (m *desktopManager) enqueue(fn func()) {
	m.qmu.Lock()
	m.jobs = append(m.jobs, fn)
	start := !m.working
	m.working = true
	m.qmu.Unlock()
	if !start {
		return
	}
	go func() {
		for {
			m.qmu.Lock()
			if len(m.jobs) == 0 {
				m.working = false
				m.qmu.Unlock()
				return
			}
			job := m.jobs[0]
			m.jobs = m.jobs[1:]
			m.qmu.Unlock()
			job()
		}
	}()
}

// Flush espera o que já está na fila e nas paradas em andamento (testes e encerramento).
func (m *desktopManager) Flush() {
	m.wg.Wait()
	done := make(chan struct{})
	m.enqueue(func() { close(done) })
	<-done
}
