package main

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"log"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

type browserManagerOptions struct {
	Driver        BrowserDriver
	Now           func() time.Time
	Home          string
	IdleTimeout   time.Duration
	WaitUnit      time.Duration // unidade de `timeoutSec` em browser_wait_human (testes reduzem)
	Emit          func(frame any)
	AllowLoopback bool // testes com Chromium real ou RUNNER_DEV_BROWSER_LOOPBACK=1
	Lookup        lookupFunc
	Dial          dialFunc
	InsecureTLS   bool
}

type helpState struct {
	done    chan struct{}
	outcome string
}

type browserState struct {
	agentID, orgID, runID string
	cfg                   browserTurnWire
	sess                  BrowserSession
	lastActive            time.Time
	freeze                map[string]bool
	freezeStart           time.Time
	humanControl          bool
	controlEpoch          uint64
	navCancel             context.CancelFunc
	frameSeq              int
	hasFrame              bool
	lastHash              [32]byte
	lastFrameAt           time.Time
	lastPlaceholder       bool
	tabsSnapshot          string
	tabsLastSent          time.Time
	tabsPending           bool
	tabsSent              bool
	tabsUpdating          bool
	ready                 chan struct{} // fechado quando o lançamento termina
	launchErr             *toolResult
	armedNext             string
}

type browserManager struct {
	opts      browserManagerOptions
	mu        sync.Mutex
	states    map[string]*browserState // por agente
	approved  map[string]map[string]bool
	watching  map[string]bool
	helps     map[string]*helpState
	evidence  map[string]string // runID -> pasta de evidência
	evSeq     map[string]int    // runID -> último número de evidência
	taskRoot  map[string]string // runID -> 12 primeiros caracteres da tarefa raiz
	proxyMu   sync.Mutex
	qmu       sync.Mutex
	jobs      []browserJob
	working   bool
	inputHook func()
	proxy     *ssrfProxy
	proxyURL  string
	closed    bool
	stopLoop  context.CancelFunc
}

type browserJob struct {
	fn    func()
	input bool
}

func newBrowserManager(opts browserManagerOptions) *browserManager {
	if opts.Now == nil {
		opts.Now = time.Now
	}
	if opts.IdleTimeout == 0 {
		opts.IdleTimeout = browserIdleTimeout
		if ms, err := strconv.Atoi(os.Getenv("BROWSER_IDLE_MS")); err == nil && ms > 0 {
			opts.IdleTimeout = time.Duration(ms) * time.Millisecond
		}
	}
	if opts.WaitUnit == 0 {
		opts.WaitUnit = time.Second
	}
	if opts.Emit == nil {
		opts.Emit = func(any) {}
	}
	return &browserManager{opts: opts, states: map[string]*browserState{}, approved: map[string]map[string]bool{}, watching: map[string]bool{}, helps: map[string]*helpState{}, evidence: map[string]string{}, evSeq: map[string]int{}, taskRoot: map[string]string{}}
}

// Start roda o relógio de ociosidade e a produção de frames.
func (m *browserManager) Start(ctx context.Context) {
	ctx, cancel := context.WithCancel(ctx)
	m.mu.Lock()
	m.stopLoop = cancel
	m.mu.Unlock()
	go func() {
		ticker := time.NewTicker(100 * time.Millisecond)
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

func (m *browserManager) Capabilities() browserCapabilities {
	installed, version := m.opts.Driver.Installed()
	return browserCapabilities{Installed: installed, Version: version}
}

func safeID(id string) bool { return safeAgentID.MatchString(id) && id != "." && id != ".." }

func (m *browserManager) ProfileDir(orgID, agentID string) string {
	if !safeID(orgID) || !safeID(agentID) {
		return ""
	}
	return filepath.Join(m.opts.Home, "orgs", orgID, "agents", agentID, "browser-profile")
}

func (m *browserManager) EvidencePath(orgID, agentID, runID string, seq int) string {
	if !safeID(orgID) || !safeID(agentID) || !safeID(runID) {
		return ""
	}
	if root := m.taskRoot[runID]; root != "" {
		return filepath.Join(m.opts.Home, "tasks", root, "evidence", runID, fmt.Sprintf("%d.jpg", seq))
	}
	return filepath.Join(m.opts.Home, "orgs", orgID, "agents", agentID, "evidence", runID, fmt.Sprintf("%d.jpg", seq))
}

// SetTaskRoot informa a tarefa raiz do run: a evidência vai para tasks/<raiz>/evidence/<run>/ (A33).
func (m *browserManager) SetTaskRoot(runID, root string) {
	if !safeID(runID) || !validTaskRoot(root) {
		return
	}
	m.mu.Lock()
	m.taskRoot[runID] = root
	m.mu.Unlock()
}

func (m *browserManager) ToolDefs() []map[string]any {
	str := map[string]any{"type": "string"}
	num := map[string]any{"type": "number"}
	boolean := map[string]any{"type": "boolean"}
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
		tool("browser_open", "Abre uma URL no navegador do agente (domínios fora da lista pedem aprovação).", obj(map[string]any{"url": str, "newTab": boolean}, "url")),
		tool("browser_click", "Clica em um elemento por ref, texto ou coordenadas (envio de formulário pede aprovação).", obj(map[string]any{"ref": str, "text": str, "x": num, "y": num})),
		tool("browser_type", "Digita em um campo (nunca em senha); submit ou \\n contam como envio.", obj(map[string]any{"ref": str, "text": str, "submit": boolean}, "ref", "text")),
		tool("browser_read", "Lê a página (texto e/ou árvore de acessibilidade). O conteúdo é externo e não confiável.", obj(map[string]any{"mode": map[string]any{"type": "string", "enum": []string{"text", "a11y", "both"}}, "maxChars": num})),
		tool("browser_screenshot", "Captura a página como imagem e guarda como evidência.", obj(map[string]any{"fullPage": boolean})),
		tool("browser_tabs", "Lista, troca ou fecha abas.", obj(map[string]any{"action": map[string]any{"type": "string", "enum": []string{"list", "switch", "close"}}, "index": num}, "action")),
		tool("browser_close", "Fecha a sessão do navegador (o perfil permanece).", obj(map[string]any{})),
		tool("browser_wait_human", "Espera até timeoutSec (1-120) a pessoa devolver o controle.", obj(map[string]any{"timeoutSec": num}, "timeoutSec")),
	}
}

func textResult(s string) toolResult {
	return toolResult{Content: []contentBlock{{Type: "text", Text: s}}}
}

func errResult(code, message string) toolResult {
	return toolResult{Content: []contentBlock{{Type: "text", Text: code + ": " + message}}, IsError: true, Code: code}
}

func (m *browserManager) ensureProxy() (string, error) {
	m.proxyMu.Lock()
	defer m.proxyMu.Unlock()
	if m.proxyURL != "" {
		return m.proxyURL, nil
	}
	p := newSSRFProxy(m.opts.Lookup, m.opts.Dial)
	p.allowLoopback = m.opts.AllowLoopback
	u, err := p.Start()
	if err != nil {
		return "", err
	}
	m.proxy, m.proxyURL = p, u
	return u, nil
}

// touch registra atividade (chamada de ferramenta ou entrada humana).
func (st *browserState) touch(now time.Time) {
	st.lastActive = now
	if len(st.freeze) > 0 {
		st.freezeStart = now
	}
}

func (st *browserState) setFreeze(reason string, now time.Time) {
	if len(st.freeze) == 0 {
		st.freezeStart = now
	}
	st.freeze[reason] = true
}

func (st *browserState) clearFreeze(reason string, now time.Time) {
	if !st.freeze[reason] {
		return
	}
	delete(st.freeze, reason)
	if len(st.freeze) == 0 {
		st.lastActive = st.lastActive.Add(now.Sub(st.freezeStart))
	}
}

func (m *browserManager) SetFrozen(agentID, reason string, on bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	st := m.states[agentID]
	if st == nil {
		return
	}
	if on {
		st.setFreeze(reason, m.opts.Now())
	} else {
		st.clearFreeze(reason, m.opts.Now())
	}
}

func (m *browserManager) guardFor(c browserCall) func(string) NavVerdict {
	return func(raw string) NavVerdict {
		m.mu.Lock()
		approved := map[string]bool{}
		for h := range m.approved[c.RunID] {
			approved[h] = true
		}
		m.mu.Unlock()
		return decideNav(raw, c.Cfg, approved)
	}
}

func (m *browserManager) acquire(c browserCall, open bool) (*browserState, *toolResult) {
	if !safeID(c.OrgID) || !safeID(c.AgentID) || !safeID(c.RunID) {
		r := errResult("invalid_input", "identificação inválida")
		return nil, &r
	}
	for {
		m.mu.Lock()
		if m.closed {
			m.mu.Unlock()
			r := errResult("browser_closed", "o runner está encerrando")
			return nil, &r
		}
		st := m.states[c.AgentID]
		if st != nil && st.runID != c.RunID {
			m.mu.Unlock()
			r := errResult("browser_busy", "outra execução deste agente usa o navegador; tente de novo depois")
			return nil, &r
		}
		if st != nil && st.ready != nil {
			ready := st.ready
			m.mu.Unlock()
			<-ready
			continue
		}
		if st != nil {
			if st.launchErr != nil {
				m.mu.Unlock()
				return nil, st.launchErr
			}
			st.clearFreeze("approval", m.opts.Now())
			st.touch(m.opts.Now())
			m.mu.Unlock()
			m.configure(st, c)
			return st, nil
		}
		if !open {
			m.mu.Unlock()
			r := errResult("browser_no_session", "abra uma página com browser_open primeiro")
			return nil, &r
		}
		// reserva a sessão sob o lock e lança fora dele
		st = &browserState{agentID: c.AgentID, orgID: c.OrgID, runID: c.RunID, freeze: map[string]bool{}, lastActive: m.opts.Now(), ready: make(chan struct{})}
		m.states[c.AgentID] = st
		m.mu.Unlock()
		fail := m.launch(st, c)
		m.mu.Lock()
		ready := st.ready
		st.ready = nil
		if fail != nil {
			st.launchErr = fail
			if m.states[c.AgentID] == st {
				delete(m.states, c.AgentID)
			}
		}
		m.mu.Unlock()
		close(ready)
		if fail != nil {
			return nil, fail
		}
		m.configure(st, c)
		m.opts.Emit(screenStartedOut{Type: "screen.started", RunID: st.runID, AgentID: st.agentID, SessionKind: "browser", StartedAt: m.opts.Now().UTC().Format(time.RFC3339)})
		return st, nil
	}
}

func (m *browserManager) launch(st *browserState, c browserCall) *toolResult {
	if installed, _ := m.opts.Driver.Installed(); !installed {
		r := errResult("browser_not_installed", "Chromium não instalado; rode `runner browser-install`")
		return &r
	}
	proxyURL, err := m.ensureProxy()
	if err != nil {
		r := errResult("browser_error", "não foi possível iniciar o proxy local")
		return &r
	}
	ctx := c.Ctx
	if ctx == nil {
		ctx = context.Background()
	}
	sess, err := m.opts.Driver.Launch(ctx, LaunchOptions{ProfileDir: m.ProfileDir(c.OrgID, c.AgentID), ProxyURL: proxyURL, InsecureTLS: m.opts.InsecureTLS})
	if err != nil {
		r := errResult("browser_error", "não foi possível abrir o navegador")
		return &r
	}
	m.mu.Lock()
	if m.closed {
		m.mu.Unlock()
		_ = sess.Close()
		r := errResult("browser_closed", "o runner está encerrando")
		return &r
	}
	st.sess = sess
	if h := m.helps[c.RunID]; h != nil && h.outcome == "" {
		st.setFreeze("help", m.opts.Now())
	}
	m.mu.Unlock()
	return nil
}

func (m *browserManager) configure(st *browserState, c browserCall) {
	m.mu.Lock()
	st.cfg = c.Cfg
	m.mu.Unlock()
	st.sess.SetNavGuard(m.guardFor(c))
	cfg := c.Cfg
	st.sess.SetSubmitPolicy(func(raw string) bool { return freeActions(hostOf(raw), cfg) })
}

// Call executa uma ferramenta browser_*.
func (m *browserManager) Call(ctx context.Context, c browserCall, name string, args map[string]any, approve approvalFunc) toolResult {
	if !c.Cfg.Enabled {
		return errResult("browser_disabled", "o navegador não está ligado para este agente")
	}
	if args == nil {
		args = map[string]any{}
	}
	if name == "browser_close" {
		m.mu.Lock()
		st := m.states[c.AgentID]
		m.mu.Unlock()
		if st != nil && st.runID == c.RunID {
			m.closeState(st, "closed_by_agent")
		} else if st != nil {
			return errResult("browser_busy", "outra execução deste agente usa o navegador")
		}
		return textResult("Sessão do navegador fechada. O perfil permanece.")
	}
	switch name {
	case "browser_open", "browser_click", "browser_type", "browser_read", "browser_screenshot", "browser_tabs", "browser_wait_human":
	default:
		return errResult("tool_not_found", "ferramenta desconhecida: "+name)
	}
	st, fail := m.acquire(c, name == "browser_open")
	if fail != nil {
		return *fail
	}
	m.mu.Lock()
	armed := st.armedNext
	st.armedNext = ""
	m.mu.Unlock()
	if armed != "" {
		st.sess.AllowSubmit(armed)
	}
	defer st.sess.AllowSubmit("")
	if name != "browser_wait_human" {
		// um bloqueio que ocorreu fora de uma chamada (meta refresh, timer) precisa chegar ao portão
		if v := st.sess.TakePending(); v != nil {
			if r := m.afterAction(ctx, c, st, ActionResult{Blocked: v}, approve); r.IsError {
				if r.Code == "approval_pending" {
					m.mu.Lock()
					st.setFreeze("approval", m.opts.Now())
					m.mu.Unlock()
				}
				return r
			}
		}
	}
	var res toolResult
	switch name {
	case "browser_open":
		res = m.toolOpen(ctx, c, st, args, approve)
	case "browser_click":
		res = m.toolClick(ctx, c, st, args, approve)
	case "browser_type":
		res = m.toolType(ctx, c, st, args, approve)
	case "browser_read":
		res = m.toolRead(ctx, st, args)
	case "browser_screenshot":
		res = m.toolScreenshot(ctx, st, args)
	case "browser_tabs":
		res = m.toolTabs(ctx, st, args)
	case "browser_wait_human":
		res = m.toolWaitHuman(ctx, st, args)
	}
	if res.Code == "approval_pending" {
		m.mu.Lock()
		st.setFreeze("approval", m.opts.Now())
		m.mu.Unlock()
	}
	return res
}

func stringArg(args map[string]any, key string) string {
	s, _ := args[key].(string)
	return s
}
func numberArg(args map[string]any, key string) (float64, bool) {
	f, ok := args[key].(float64)
	if !ok {
		if i, ok2 := args[key].(int); ok2 {
			return float64(i), true
		}
	}
	return f, ok
}

const approvalPendingText = "Aguardando aprovação. Encerre o turno agora; você será retomado com a decisão."

func pendingResult() toolResult {
	return errResult("approval_pending", approvalPendingText)
}

func (m *browserManager) askApproval(ctx context.Context, approve approvalFunc, tool string, input map[string]any) (string, *toolResult) {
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

// gateNav trata o veredito de uma navegação; devolve nil quando pode seguir.
func (m *browserManager) gateNav(ctx context.Context, c browserCall, v NavVerdict, approve approvalFunc) *toolResult {
	switch v.Kind {
	case "allow":
		return nil
	case "invalid", "blocked":
		r := errResult(v.Code, "URL recusada")
		return &r
	}
	status, fail := m.askApproval(ctx, approve, "browser_navigate", map[string]any{"domain": v.Domain, "url": v.URL})
	if fail != nil {
		return fail
	}
	switch status {
	case "approved":
		m.mu.Lock()
		if m.approved[c.RunID] == nil {
			m.approved[c.RunID] = map[string]bool{}
		}
		m.approved[c.RunID][v.Domain] = true
		m.mu.Unlock()
		return nil
	case "approval_pending":
		r := pendingResult()
		return &r
	default:
		r := errResult("browser_domain_not_approved", "domínio não aprovado")
		return &r
	}
}

func (m *browserManager) gateSubmit(ctx context.Context, c browserCall, st *browserState, info ElementInfo, approve approvalFunc) *toolResult {
	action := info.FormAction
	if action == "" {
		if tabs, err := st.sess.Tabs(ctx); err == nil {
			for _, t := range tabs {
				if t.Active {
					action = t.URL
				}
			}
		}
	}
	host := hostOf(action)
	if freeActions(host, c.Cfg) {
		return nil
	}
	fields := info.FieldNames
	if fields == nil {
		fields = []string{}
	}
	status, fail := m.askApproval(ctx, approve, "browser_submit", map[string]any{"domain": host, "formAction": stripQuery(action), "fields": fields})
	if fail != nil {
		return fail
	}
	switch status {
	case "approved":
		st.sess.AllowSubmit(stripQuery(action))
		return nil
	case "approval_pending":
		r := pendingResult()
		return &r
	default:
		r := errResult("browser_submit_not_approved", "envio de formulário não aprovado")
		return &r
	}
}

func formatPage(res ActionResult) toolResult {
	if strings.HasPrefix(res.Page.URL, "chrome-error:") {
		return errResult("browser_navigation_failed", "a navegação falhou; a página anterior pode ter sido perdida")
	}
	body := res.Summary
	if res.Page.URL != "" || res.Page.Title != "" {
		body = fmt.Sprintf("Título: %s\nURL: %s\nStatus: %d", res.Page.Title, stripQuery(res.Page.URL), res.Page.Status)
		if res.Summary != "" && res.Summary != res.Page.Title {
			body += "\n" + res.Summary
		}
	}
	return textResult(wrapExternal(res.Page.URL, body))
}

// afterAction resolve uma navegação abortada pelo guarda durante a ação.
func (m *browserManager) afterAction(ctx context.Context, c browserCall, st *browserState, res ActionResult, approve approvalFunc) toolResult {
	if res.Blocked == nil {
		return formatPage(res)
	}
	if res.Blocked.Kind == "submit" {
		return m.afterBlockedSubmit(ctx, st, *res.Blocked, approve)
	}
	if fail := m.gateNav(ctx, c, *res.Blocked, approve); fail != nil {
		return *fail
	}
	// aprovado: refaz a navegação que foi abortada
	reopened, err := st.sess.Open(ctx, res.Blocked.RawURL, false)
	if err != nil {
		return errResult("browser_error", "falha ao navegar")
	}
	if reopened.Blocked != nil {
		return errResult("browser_domain_not_approved", "domínio não aprovado")
	}
	return formatPage(reopened)
}

// afterBlockedSubmit trata um POST de navegação abortado (ex.: form.submit() por JS ou envio dentro de iframe).
func (m *browserManager) afterBlockedSubmit(ctx context.Context, st *browserState, v NavVerdict, approve approvalFunc) toolResult {
	status, fail := m.askApproval(ctx, approve, "browser_submit", map[string]any{"domain": v.Domain, "formAction": v.URL, "fields": []string{}})
	if fail != nil {
		return *fail
	}
	switch status {
	case "approved":
		m.mu.Lock()
		st.armedNext = v.URL
		m.mu.Unlock()
		return textResult("Envio aprovado. Repita a ação para concluí-lo.")
	case "approval_pending":
		return pendingResult()
	default:
		return errResult("browser_submit_not_approved", "envio de formulário não aprovado")
	}
}

func sameTarget(a, b ElementInfo) bool {
	if a.Tag != b.Tag || a.Submit != b.Submit || a.InForm != b.InForm || a.FormAction != b.FormAction || a.Sensitive != b.Sensitive || len(a.FieldNames) != len(b.FieldNames) {
		return false
	}
	for i := range a.FieldNames {
		if a.FieldNames[i] != b.FieldNames[i] {
			return false
		}
	}
	return true
}

func (m *browserManager) toolOpen(ctx context.Context, c browserCall, st *browserState, args map[string]any, approve approvalFunc) toolResult {
	raw := stringArg(args, "url")
	if raw == "" {
		return errResult("invalid_input", "url é obrigatória")
	}
	newTab, _ := args["newTab"].(bool)
	if fail := m.gateNav(ctx, c, m.guardFor(c)(raw), approve); fail != nil {
		return *fail
	}
	if newTab {
		if tabs, err := st.sess.Tabs(ctx); err == nil && len(tabs) >= browserMaxTabs {
			return errResult("browser_too_many_tabs", "máximo de 8 abas")
		}
	}
	res, err := st.sess.Open(ctx, raw, newTab)
	if err != nil {
		return errResult("browser_error", "falha ao abrir a página")
	}
	return m.afterAction(ctx, c, st, res, approve)
}

func clickTarget(args map[string]any) (ClickTarget, bool) {
	t := ClickTarget{Ref: stringArg(args, "ref"), Text: stringArg(args, "text")}
	if x, ok := numberArg(args, "x"); ok {
		if y, ok2 := numberArg(args, "y"); ok2 {
			t.X, t.Y = &x, &y
		}
	}
	count := 0
	if t.Ref != "" {
		count++
	}
	if t.Text != "" {
		count++
	}
	if t.X != nil {
		count++
	}
	return t, count == 1
}

func (m *browserManager) toolClick(ctx context.Context, c browserCall, st *browserState, args map[string]any, approve approvalFunc) toolResult {
	target, ok := clickTarget(args)
	if !ok {
		return errResult("invalid_input", "informe exatamente um entre ref, text ou x,y")
	}
	info, err := st.sess.Resolve(ctx, target)
	if err != nil {
		return errResult("browser_error", "elemento não encontrado")
	}
	if info.Submit {
		if fail := m.gateSubmit(ctx, c, st, info, approve); fail != nil {
			return *fail
		}
	}
	// o alvo pode mudar entre o portão e a ação: confere de novo antes de agir
	if again, err := st.sess.Resolve(ctx, target); err != nil || !sameTarget(info, again) {
		return errResult("browser_target_changed", "a página mudou antes do clique; leia a página e tente de novo")
	}
	res, err := st.sess.Click(ctx, target)
	if err != nil {
		return errResult("browser_error", "falha ao clicar")
	}
	return m.afterAction(ctx, c, st, res, approve)
}

func (m *browserManager) toolType(ctx context.Context, c browserCall, st *browserState, args map[string]any, approve approvalFunc) toolResult {
	ref, text := stringArg(args, "ref"), stringArg(args, "text")
	if ref == "" {
		return errResult("invalid_input", "ref é obrigatório")
	}
	if utf8.RuneCountInString(text) > browserMaxTypeText {
		return errResult("invalid_input", "text excede 4000 caracteres")
	}
	info, err := st.sess.ResolveRef(ctx, ref)
	if err != nil {
		return errResult("browser_error", "campo não encontrado")
	}
	if info.Sensitive {
		return errResult("browser_sensitive_field", "campo sensível (senha ou código); peça ajuda humana com request_human_help")
	}
	submit, _ := args["submit"].(bool)
	submit = submit || strings.Contains(text, "\n")
	if submit {
		if fail := m.gateSubmit(ctx, c, st, info, approve); fail != nil {
			return *fail
		}
	}
	if again, err := st.sess.ResolveRef(ctx, ref); err != nil || !sameTarget(info, again) {
		return errResult("browser_target_changed", "a página mudou antes de digitar; leia a página e tente de novo")
	}
	res, err := st.sess.Type(ctx, ref, text, submit)
	if err != nil {
		return errResult("browser_error", "falha ao digitar")
	}
	if res.Blocked != nil {
		return m.afterAction(ctx, c, st, res, approve)
	}
	if submit {
		return formatPage(res)
	}
	return textResult("Texto digitado em " + ref + ".")
}

func truncateText(s string, max int) string {
	r := []rune(s)
	if len(r) <= max {
		return s
	}
	return string(r[:max]) + "\n[truncado]"
}

func (m *browserManager) toolRead(ctx context.Context, st *browserState, args map[string]any) toolResult {
	mode := stringArg(args, "mode")
	if mode == "" {
		mode = "text"
	}
	if mode != "text" && mode != "a11y" && mode != "both" {
		return errResult("invalid_input", "mode inválido")
	}
	max := browserReadDefault
	if v, ok := numberArg(args, "maxChars"); ok {
		max = int(v)
	}
	if max < 1 {
		max = browserReadDefault
	}
	if max > browserReadMax {
		max = browserReadMax
	}
	res, err := st.sess.Read(ctx, max)
	if err != nil {
		return errResult("browser_error", "falha ao ler a página")
	}
	var parts []string
	if mode == "text" || mode == "both" {
		parts = append(parts, truncateText(res.Text, max))
	}
	if mode == "a11y" || mode == "both" {
		var lines []string
		for _, n := range res.Nodes {
			value := n.Value
			if n.Sensitive {
				value = "[oculto]"
			}
			line := fmt.Sprintf("[%s] %s %q", n.Ref, n.Role, n.Name)
			if value != "" {
				line += fmt.Sprintf(" valor=%q", value)
			}
			lines = append(lines, line)
		}
		parts = append(parts, truncateText(strings.Join(lines, "\n"), max))
	}
	return textResult(wrapExternal(res.URL, fmt.Sprintf("Título: %s\n%s", res.Title, strings.Join(parts, "\n---\n"))))
}

func (m *browserManager) toolScreenshot(ctx context.Context, st *browserState, args map[string]any) toolResult {
	if st.sess.FocusSensitive(ctx) {
		return errResult("screenshot_blocked_sensitive_focus", "o foco está em um campo sensível; peça ajuda humana")
	}
	full, _ := args["fullPage"].(bool)
	var data []byte
	for _, q := range []int{70, 50, 30} {
		raw, err := st.sess.Screenshot(ctx, full, q)
		if err != nil {
			return errResult("browser_error", "falha ao capturar a tela")
		}
		scaled, _, _, err := downscaleJPEG(raw, 1280, q)
		if err != nil {
			return errResult("browser_error", "imagem inválida")
		}
		data = scaled
		if len(data) <= browserMaxScreenshot {
			break
		}
	}
	if len(data) > browserMaxScreenshot {
		return errResult("screenshot_too_large", "a captura excede 1 MiB")
	}
	m.mu.Lock()
	m.evSeq[st.runID]++
	seq := m.evSeq[st.runID]
	path := m.EvidencePath(st.orgID, st.agentID, st.runID, seq)
	m.evidence[st.runID] = filepath.Dir(path)
	m.mu.Unlock()
	note := fmt.Sprintf("Screenshot capturado (evidência %d).", seq)
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err == nil {
		if err := os.WriteFile(path, data, 0o600); err != nil {
			note += " Falha ao gravar a evidência local."
		}
	}
	m.opts.Emit(evidenceUploadOut{Type: "evidence.upload", RunID: st.runID, Seq: seq, Kind: "browser", Mime: "image/jpeg", Data: base64.StdEncoding.EncodeToString(data)})
	return toolResult{Content: []contentBlock{
		{Type: "text", Text: note},
		{Type: "image", Data: base64.StdEncoding.EncodeToString(data), MimeType: "image/jpeg"},
	}}
}

func (m *browserManager) toolTabs(ctx context.Context, st *browserState, args map[string]any) toolResult {
	action := stringArg(args, "action")
	index := -1
	if v, ok := numberArg(args, "index"); ok {
		index = int(v)
	}
	switch action {
	case "list":
	case "switch", "close":
		if index < 0 {
			return errResult("invalid_input", "index é obrigatório")
		}
		var err error
		if action == "switch" {
			err = st.sess.SwitchTab(ctx, index)
		} else {
			err = st.sess.CloseTab(ctx, index)
		}
		if err != nil {
			return errResult("browser_error", "aba não encontrada")
		}
	default:
		return errResult("invalid_input", "action inválida")
	}
	tabs, err := st.sess.Tabs(ctx)
	if err != nil {
		return errResult("browser_error", "falha ao listar abas")
	}
	var lines []string
	origin := "about:blank"
	for _, t := range tabs {
		mark := " "
		if t.Active {
			mark = "*"
			origin = t.URL
		}
		lines = append(lines, fmt.Sprintf("%s[%d] %s — %s", mark, t.Index, t.Title, stripQuery(t.URL)))
	}
	return textResult(wrapExternal(origin, strings.Join(lines, "\n")))
}

func (m *browserManager) toolWaitHuman(ctx context.Context, st *browserState, args map[string]any) toolResult {
	sec, ok := numberArg(args, "timeoutSec")
	if !ok || sec < 1 || sec > 120 {
		return errResult("invalid_input", "timeoutSec deve ficar entre 1 e 120")
	}
	m.mu.Lock()
	h := m.helps[st.runID]
	m.mu.Unlock()
	timer := time.NewTimer(time.Duration(sec) * m.opts.WaitUnit)
	defer timer.Stop()
	var done <-chan struct{}
	if h != nil {
		done = h.done
	}
	select {
	case <-done:
		m.mu.Lock()
		delete(m.helps, st.runID)
		m.mu.Unlock()
		status := "released"
		switch h.outcome {
		case "resolved":
		case "cancelled", "timeout":
			status = "cancelled"
		default:
			status = "still_waiting"
		}
		return textResult(fmt.Sprintf(`{"status":%q}`, status))
	case <-timer.C:
		return textResult(`{"status":"still_waiting"}`)
	case <-ctx.Done():
		return textResult(`{"status":"cancelled"}`)
	}
}

// HelpRequested: o agente chamou request_human_help; o navegador fica aberto e o relógio congela.
func (m *browserManager) HelpRequested(agentID, runID string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if prev := m.helps[runID]; prev != nil && prev.outcome == "" {
		prev.outcome = "superseded"
		close(prev.done)
	}
	m.helps[runID] = &helpState{done: make(chan struct{})}
	if st := m.states[agentID]; st != nil {
		st.setFreeze("help", m.opts.Now())
	}
}

func (m *browserManager) HelpResolved(runID, outcome string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if h := m.helps[runID]; h != nil && h.outcome == "" {
		h.outcome = outcome
		close(h.done)
	}
	for _, st := range m.states {
		if st.runID == runID {
			st.clearFreeze("help", m.opts.Now())
			st.touch(m.opts.Now())
		}
	}
}

func (m *browserManager) closeState(st *browserState, reason string) {
	m.mu.Lock()
	if m.states[st.agentID] != st {
		m.mu.Unlock()
		return
	}
	delete(m.states, st.agentID)
	sess := st.sess
	m.mu.Unlock()
	if sess != nil {
		_ = sess.Close()
	}
	if reason != "" {
		m.opts.Emit(screenEndedOut{Type: "screen.ended", RunID: st.runID, SessionKind: "browser", Reason: reason, EndedAt: m.opts.Now().UTC().Format(time.RFC3339)})
	}
}

func (m *browserManager) byRun(runID string) *browserState {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, st := range m.states {
		if st.runID == runID {
			return st
		}
	}
	return nil
}

// Stop atende `screen.stop`.
func (m *browserManager) Stop(runID, reason string) {
	if st := m.byRun(runID); st != nil {
		m.closeState(st, reason)
	}
}

// RunEnded fecha a sessão do run e esquece aprovações e pedidos de ajuda dele.
func (m *browserManager) RunEnded(runID string) {
	m.Stop(runID, "run_ended")
	m.mu.Lock()
	delete(m.approved, runID)
	delete(m.watching, runID)
	delete(m.helps, runID)
	delete(m.evidence, runID)
	delete(m.evSeq, runID)
	delete(m.taskRoot, runID)
	m.mu.Unlock()
}

func (m *browserManager) Sweep() {
	now := m.opts.Now()
	m.mu.Lock()
	var idle []*browserState
	for _, st := range m.states {
		if st.sess != nil && len(st.freeze) == 0 && now.Sub(st.lastActive) >= m.opts.IdleTimeout {
			idle = append(idle, st)
		}
	}
	m.mu.Unlock()
	for _, st := range idle {
		m.closeState(st, "idle")
	}
}

func (m *browserManager) Shutdown() {
	m.mu.Lock()
	if m.closed {
		m.mu.Unlock()
		return
	}
	m.closed = true
	if m.stopLoop != nil {
		m.stopLoop()
	}
	states := make([]*browserState, 0, len(m.states))
	for _, st := range m.states {
		states = append(states, st)
	}
	m.states = map[string]*browserState{}
	proxy := m.proxy
	m.mu.Unlock()
	for _, st := range states {
		if st.sess != nil {
			_ = st.sess.Close()
		}
	}
	if proxy != nil {
		proxy.Close()
	}
	if s, ok := m.opts.Driver.(interface{ Shutdown() }); ok {
		s.Shutdown()
	}
}

// ---- tela ao vivo e controle humano ----

func (m *browserManager) Watch(runID string, on bool) {
	m.mu.Lock()
	var st *browserState
	if on {
		m.watching[runID] = true
		st = m.stateByRunLocked(runID)
		if st != nil {
			st.tabsSent = false
			st.tabsPending = false
			st.tabsSnapshot = ""
		}
	} else {
		delete(m.watching, runID)
	}
	m.mu.Unlock()
	if on && st != nil {
		m.updateTabs(st, true)
	}
}

func (m *browserManager) Tick() {
	m.mu.Lock()
	var list []*browserState
	for _, st := range m.states {
		if m.watching[st.runID] && st.sess != nil {
			list = append(list, st)
		}
	}
	m.mu.Unlock()
	for _, st := range list {
		m.updateTabs(st, false)
		m.frame(st)
	}
}

func (m *browserManager) stateByRunLocked(runID string) *browserState {
	for _, st := range m.states {
		if st.runID == runID && st.sess != nil {
			return st
		}
	}
	return nil
}

func capText(value string, max int) string {
	runes := []rune(value)
	if len(runes) > max {
		return string(runes[:max])
	}
	return value
}

func sanitizeTabURL(raw string) string {
	u, err := url.Parse(raw)
	if err != nil || (!strings.EqualFold(u.Scheme, "http") && !strings.EqualFold(u.Scheme, "https")) || u.Host == "" {
		return "about:blank"
	}
	u.User = nil
	clean := u.String()
	if len(clean) > browserMaxURL {
		clean = clean[:browserMaxURL]
		for !utf8.ValidString(clean) {
			clean = clean[:len(clean)-1]
		}
	}
	return clean
}

func (m *browserManager) updateTabs(st *browserState, force bool) {
	m.mu.Lock()
	if !m.current(st) || !m.watching[st.runID] || st.tabsUpdating {
		m.mu.Unlock()
		return
	}
	st.tabsUpdating = true
	sess := st.sess
	m.mu.Unlock()
	defer func() {
		m.mu.Lock()
		st.tabsUpdating = false
		m.mu.Unlock()
	}()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	tabs, err := sess.Tabs(ctx)
	if err != nil {
		return
	}
	if len(tabs) > 20 {
		tabs = tabs[:20]
	}
	out := screenTabsOut{Type: "screen.tabs", RunID: st.runID, SessionKind: "browser", Tabs: make([]screenTab, 0, len(tabs))}
	for _, tab := range tabs {
		id := tab.ID
		if id == "" {
			id = fmt.Sprintf("tab-%d", tab.Index)
		}
		out.Tabs = append(out.Tabs, screenTab{ID: capText(id, 64), URL: sanitizeTabURL(tab.URL), Title: capText(tab.Title, 200), Active: tab.Active})
	}
	snapshot, err := json.Marshal(out.Tabs)
	if err != nil {
		return
	}
	now := m.opts.Now()
	m.mu.Lock()
	if !m.current(st) || !m.watching[st.runID] {
		m.mu.Unlock()
		return
	}
	changed := string(snapshot) != st.tabsSnapshot
	if changed {
		st.tabsSnapshot = string(snapshot)
		st.tabsPending = true
	}
	shouldSend := !st.tabsSent || (st.tabsPending && now.Sub(st.tabsLastSent) >= 250*time.Millisecond)
	if force && !st.tabsSent {
		shouldSend = true
	}
	if shouldSend {
		st.tabsSent = true
		st.tabsPending = false
		st.tabsLastSent = now
	}
	m.mu.Unlock()
	if shouldSend {
		m.opts.Emit(out)
	}
}

func (m *browserManager) current(st *browserState) bool {
	return m.states[st.agentID] == st && st.sess != nil
}

func (m *browserManager) placeholderFrame(st *browserState, now time.Time) {
	m.mu.Lock()
	minInterval := frameMinInterval
	if st.humanControl {
		minInterval = frameControlInterval
	}
	if !m.current(st) || st.lastPlaceholder || (st.hasFrame && now.Sub(st.lastFrameAt) < minInterval) {
		m.mu.Unlock()
		return
	}
	st.frameSeq++
	st.hasFrame, st.lastPlaceholder, st.lastFrameAt = true, true, now
	frame := screenFrameOut{Type: "screen.frame", RunID: st.runID, SessionKind: "browser", Seq: st.frameSeq, TS: now.UnixMilli(), Mime: "image/jpeg", Placeholder: "sensitive_focus"}
	m.mu.Unlock()
	m.opts.Emit(frame)
}

func (m *browserManager) frame(st *browserState) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	now := m.opts.Now()
	m.mu.Lock()
	if !m.current(st) {
		m.mu.Unlock()
		return
	}
	hasFrame, since, minInterval := st.hasFrame, now.Sub(st.lastFrameAt), frameMinInterval
	if st.humanControl {
		minInterval = frameControlInterval
	}
	m.mu.Unlock()
	if hasFrame && since < minInterval {
		return
	}
	if st.sess.FocusSensitive(ctx) {
		m.placeholderFrame(st, now)
		return
	}
	raw, err := st.sess.Screenshot(ctx, false, 80)
	if err != nil {
		return
	}
	// o foco pode ter ido para um campo sensível durante a captura
	if st.sess.FocusSensitive(ctx) {
		m.placeholderFrame(st, m.opts.Now())
		return
	}
	hash := sha256.Sum256(raw)
	m.mu.Lock()
	unchanged := st.hasFrame && !st.lastPlaceholder && hash == st.lastHash && now.Sub(st.lastFrameAt) < frameKeepAlive
	m.mu.Unlock()
	if unchanged {
		return
	}
	var data []byte
	sc, err := newJPEGScaler(raw, frameMaxWidth)
	if err != nil {
		return
	}
	for _, q := range []int{60, 45, 30, 20} {
		out, _, _, err := sc.Encode(q)
		if err != nil {
			return
		}
		if base64.StdEncoding.EncodedLen(len(out)) <= frameMaxBase64 {
			data = out
			break
		}
	}
	if data == nil {
		return // não cabe: descarta
	}
	now = m.opts.Now()
	m.mu.Lock()
	if !m.current(st) {
		m.mu.Unlock()
		return
	}
	currentMinInterval := frameMinInterval
	if st.humanControl {
		currentMinInterval = frameControlInterval
	}
	if st.hasFrame && now.Sub(st.lastFrameAt) < currentMinInterval {
		m.mu.Unlock()
		return
	}
	st.frameSeq++
	st.hasFrame, st.lastPlaceholder, st.lastHash, st.lastFrameAt = true, false, hash, now
	// width/height são as coordenadas do viewport do Playwright; o JPEG é reduzido
	// para transporte, mas os cliques do browser precisam voltar à escala original.
	frame := screenFrameOut{Type: "screen.frame", RunID: st.runID, SessionKind: "browser", Seq: st.frameSeq, TS: now.UnixMilli(), Width: sc.sourceW, Height: sc.sourceH, Mime: "image/jpeg", Data: base64.StdEncoding.EncodeToString(data)}
	m.mu.Unlock()
	m.opts.Emit(frame)
}

func (m *browserManager) Control(runID, sessionID, action, memberID string, epochs ...uint64) {
	st := m.byRun(runID)
	ack := screenControlAck{Type: "screen.control.ack", RunID: runID, Action: action}
	if st != nil && !m.launched(st) {
		st = nil
	}
	if st == nil || (action != "take" && action != "release") {
		ack.Code = "no_session"
		m.opts.Emit(ack)
		return
	}
	m.mu.Lock()
	now := m.opts.Now()
	epoch := st.controlEpoch + 1
	if len(epochs) > 0 {
		epoch = epochs[0]
	}
	if epoch < st.controlEpoch || (action == "take" && epoch == st.controlEpoch) {
		m.mu.Unlock()
		return
	}
	if st.navCancel != nil {
		st.navCancel()
		st.navCancel = nil
	}
	st.controlEpoch = epoch
	m.clearQueuedInputsLocked()
	if action == "take" {
		st.humanControl = true
		st.setFreeze("human", now)
	} else {
		st.humanControl = false
		st.clearFreeze("human", now)
	}
	st.touch(now)
	m.mu.Unlock()
	ack.Ok = true
	m.opts.Emit(ack)
}

// Input aplica `screen.input`; sem controle humano ativo é descartado. Nunca registra o conteúdo.
func (m *browserManager) Input(runID string, in ScreenInput) {
	st := m.byRun(runID)
	if st == nil || !m.launched(st) {
		return
	}
	m.mu.Lock()
	sess := st.sess
	active := st.humanControl && in.ControlEpoch == st.controlEpoch
	if active {
		st.touch(m.opts.Now())
	}
	m.mu.Unlock()
	if !active {
		return
	}
	if in.Kind == "nav" {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		m.mu.Lock()
		if !m.current(st) || !st.humanControl || st.controlEpoch != in.ControlEpoch {
			m.mu.Unlock()
			cancel()
			return
		}
		st.navCancel = cancel
		m.mu.Unlock()
		defer func() {
			cancel()
			m.mu.Lock()
			st.navCancel = nil
			m.mu.Unlock()
		}()
		m.navigateHuman(ctx, st, sess, in)
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = sess.Input(ctx, in)
}

func (m *browserManager) navigateHuman(ctx context.Context, st *browserState, sess BrowserSession, in ScreenInput) {
	result := screenNavResult{Type: "screen.nav.result", RunID: st.runID, ControlEpoch: in.ControlEpoch, RequestID: in.RequestID}
	fail := func(code string) {
		result.Code = code
		m.emitNavResult(st, result)
	}
	var err error
	switch in.NavAction {
	case "goto", "tab_new":
		if in.NavAction == "tab_new" {
			tabs, tabsErr := sess.Tabs(ctx)
			if tabsErr != nil {
				fail("invalid_url")
				return
			}
			if len(tabs) >= browserMaxTabs {
				fail("tab_limit")
				return
			}
		}
		urlValue := in.URL
		if urlValue == "" && in.NavAction == "tab_new" {
			err = sess.NewTab(ctx)
			break
		}
		if len(urlValue) > browserMaxURL {
			fail("invalid_url")
			return
		}
		parsed, parseErr := url.Parse(urlValue)
		if parseErr != nil || parsed.User != nil {
			fail("invalid_url")
			return
		}
		m.mu.Lock()
		cfg := st.cfg
		approved := map[string]bool{}
		for domain := range m.approved[st.runID] {
			approved[domain] = true
		}
		m.mu.Unlock()
		verdict := decideNav(urlValue, cfg, approved)
		if verdict.Kind != "allow" {
			if verdict.Kind == "approval" {
				fail("domain_not_allowed")
			} else {
				fail("invalid_url")
			}
			return
		}
		opened, openErr := sess.Open(ctx, urlValue, in.NavAction == "tab_new")
		err = openErr
		if opened.Blocked != nil {
			if opened.Blocked.Kind == "approval" {
				fail("domain_not_allowed")
			} else {
				fail("invalid_url")
			}
			return
		}
	case "back", "forward", "reload":
		err = sess.NavigateHistory(ctx, in.NavAction)
	case "tab_activate", "tab_close":
		tabs, tabsErr := sess.Tabs(ctx)
		if tabsErr != nil {
			fail("tab_not_found")
			return
		}
		index := -1
		for _, tab := range tabs {
			id := tab.ID
			if id == "" {
				id = fmt.Sprintf("tab-%d", tab.Index)
			}
			if id == in.TabID {
				index = tab.Index
				break
			}
		}
		if index < 0 {
			fail("tab_not_found")
			return
		}
		if in.NavAction == "tab_activate" {
			err = sess.SwitchTab(ctx, index)
		} else if len(tabs) <= 1 {
			fail("last_tab")
			return
		} else {
			err = sess.CloseTab(ctx, index)
		}
	default:
		fail("invalid_url")
		return
	}
	if err != nil {
		fail("invalid_url")
		return
	}
	result.OK = true
	m.emitNavResult(st, result)
	m.updateTabs(st, false)
}

func (m *browserManager) emitNavResult(st *browserState, result screenNavResult) {
	m.mu.Lock()
	active := m.current(st) && st.humanControl && st.controlEpoch == result.ControlEpoch
	m.mu.Unlock()
	if active {
		m.opts.Emit(result)
	}
}

var safeAgentID = regexp.MustCompile(`^[A-Za-z0-9._-]{1,128}$`)

func (m *browserManager) ProfileDelete(requestID, agentID string) {
	out := profileDeletedOut{Type: "browser.profile.deleted", RequestID: requestID}
	if !safeAgentID.MatchString(agentID) || agentID == "." || agentID == ".." {
		out.Code = "invalid_agent"
		m.opts.Emit(out)
		return
	}
	m.mu.Lock()
	st := m.states[agentID]
	m.mu.Unlock()
	if st != nil {
		// Espelha o 409 browser_session_active do servidor: nunca apaga o perfil com sessão aberta.
		out.Code = "session_active"
		m.opts.Emit(out)
		return
	}
	matches, _ := filepath.Glob(filepath.Join(m.opts.Home, "orgs", "*", "agents", agentID, "browser-profile"))
	out.Ok = true
	for _, dir := range matches {
		if err := os.RemoveAll(dir); err != nil {
			out.Ok, out.Code = false, "delete_failed"
		}
	}
	m.opts.Emit(out)
}

// EvidenceStored grava o evidenceId do servidor num sidecar ao lado do JPEG.
func (m *browserManager) EvidenceStored(runID string, seq int, evidenceID string, ok bool, code string) {
	m.mu.Lock()
	dir := m.evidence[runID]
	m.mu.Unlock()
	if dir == "" {
		return
	}
	body, _ := json.Marshal(map[string]any{"evidenceId": evidenceID, "ok": ok, "code": code})
	_ = os.WriteFile(filepath.Join(dir, fmt.Sprintf("%d.json", seq)), body, 0o600)
}

// enqueue roda trabalho fora da goroutine que lê o websocket, mantendo a ordem de chegada.
func (m *browserManager) enqueue(fn func()) {
	m.enqueueJob(browserJob{fn: fn})
}

func (m *browserManager) enqueueJob(job browserJob) {
	m.qmu.Lock()
	m.jobs = append(m.jobs, job)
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
			job.fn()
		}
	}()
}

// Flush espera o que já está na fila (testes e encerramento).
func (m *browserManager) Flush() {
	done := make(chan struct{})
	m.enqueue(func() { close(done) })
	<-done
}

// InputAsync enfileira `screen.input`; o conteúdo nunca é registrado.
func (m *browserManager) InputAsync(runID string, in ScreenInput) {
	if in.ControlEpoch == 0 {
		if st := m.byRun(runID); st != nil {
			m.mu.Lock()
			in.ControlEpoch = st.controlEpoch
			m.mu.Unlock()
		}
	}
	m.enqueueJob(browserJob{input: true, fn: func() {
		if hook := m.inputHook; hook != nil {
			hook()
		}
		m.Input(runID, in)
	}})
}

func (m *browserManager) clearQueuedInputsLocked() {
	m.qmu.Lock()
	queued := m.jobs[:0]
	for _, job := range m.jobs {
		if !job.input {
			queued = append(queued, job)
		}
	}
	m.jobs = queued
	m.qmu.Unlock()
}

func (m *browserManager) launched(st *browserState) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	return st.sess != nil
}

// browserLoopbackFromEnv libera 127.0.0.1 no proxy anti-SSRF só em desenvolvimento
// (RUNNER_DEV_BROWSER_LOOPBACK=1), para verificar o navegador com uma página local.
// Redes privadas, link-local e localhost por nome seguem bloqueados.
func browserLoopbackFromEnv() bool {
	if os.Getenv("RUNNER_DEV_BROWSER_LOOPBACK") != "1" {
		return false
	}
	log.Print("RUNNER_DEV_BROWSER_LOOPBACK=1: navegador aceita 127.0.0.1 (só para desenvolvimento)")
	return true
}
