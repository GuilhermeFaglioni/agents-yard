# Passo 10 · fatia 02 — Desktop no runner

Spec da fatia. A fonte dos contratos é `docs/specs/passo-10/00-contratos.md` (§3, §4, §7); aqui ficam os
requisitos do **lado do runner** e o mapa critério → teste. Segue o formato da fatia 01.

## Objetivo

O runner captura a tela e injeta mouse e teclado no **macOS**, expõe as ferramentas `desktop_*` pela ponte MCP
local e aplica sessão aprovada com validade, apps permitidos, atalhos e textos perigosos, bloqueio de digitação em
campos seguros, evidência, frames ao vivo e parada imediata.

## Fora de escopo (fatia 03 / 04) e o que fica "stub"

- **Servidor (fatia 03):** `desktop_request_session` (ferramenta do gateway: checa `desktop_machine_busy`,
  `desktop_not_enabled`, permissões e cria a aprovação), a decisão `desktop_session`/`desktop_dangerous`, a tabela
  `screen_sessions`, o preenchimento de `turn.desktop` (inclusive `session`), `hello.capabilities`, o bump do
  `PROTOCOL_VERSION` para 11, o filtro de espectadores e `evidence.upload`. O runner **não** implementa
  `desktop_request_session`: a chamada passa direto ao servidor (`server(kind, name, input)`), e o runner só
  consome o `turn.desktop.session` que o servidor entregar no turno retomado.
- Web (fatia 04). Teste manual das ações reais de mouse/teclado fica para a revisão (contrato §7).

## Decisão técnica: como falar com o macOS

**cgo com Objective-C (CoreGraphics, ApplicationServices, AppKit), mais `/usr/sbin/screencapture` só para a
imagem.** Motivos:

- cgo mantém **um único binário** do runner, sem artefato extra para assinar, instalar e atualizar (um helper
  Swift exigiria `swiftc` ou um binário pré-compilado, e a permissão do macOS iria para um processo filho com
  outra identidade; com cgo ela vai ao app que inicia o runner, exatamente o que o assistente do R14 explica).
- `AXIsProcessTrusted`, `CGPreflightScreenCaptureAccess`, `NSWorkspace.frontmostApplication`,
  `CGWindowListCopyWindowInfo`, `CGEventPost` e a árvore de Acessibilidade só existem em API nativa.
- `CGWindowListCreateImage` está **obsoleta e indisponível desde o macOS 15** (o SDK recusa compilar); a
  alternativa moderna (ScreenCaptureKit) é assíncrona, pesada e exige Swift/blocos. `screencapture -x -t jpg`
  respeita a mesma permissão de Gravação de Tela, funciona em todas as versões e fica atrás da interface.
- Arquivos cgo levam a tag `darwin && cgo`; o resto (`darwin` sem cgo, Linux, Windows) compila um driver que
  reporta "não suportado". Nenhuma outra plataforma é afetada.

Todo acesso ao SO fica atrás de `DesktopDriver` (R1). Os testes unitários usam um fake em memória e rodam em
qualquer lugar; os testes reais ficam atrás de `DESKTOP_E2E=1` e são **somente leitura** (R17).

## Requisitos

- **R1 (R8) Driver e plataforma.** `DesktopDriver` concentra toda chamada ao SO: `Platform`, `Supported`,
  `HostApp`, `Permissions`, `ScreenSize` (pontos), `Capture` (JPEG da tela principal), `Frontmost`,
  `WindowOwnerAt(x,y)`, `Focus`, `Click`, `Type`, `Key`, `Scroll`, `ReleaseAll`. Plataforma diferente de `darwin`
  (ou `darwin` sem cgo): toda `desktop_*` devolve `desktop_unsupported_platform`, antes de qualquer outra checagem.
- **R2 (R14) Permissões e capacidades.** `desktopManager.Capabilities()` devolve `{platform, supported, hostApp?,
  accessibility, screenRecording}` com `granted|denied|unknown` (só `granted` libera). O runner reavalia a cada
  30 s **quando há sessão ou espectador** e na entrada de cada chamada; mudança emite `screen.permissions`.
  Sem alguma permissão `granted` a chamada devolve `desktop_permissions_missing` (sem agir). Perdê-la **durante a
  sessão** encerra com `screen.ended{reason:'permissions_revoked'}`. `hostApp` é o app que inicia o runner
  (primeiro ancestral dentro de `.app`; senão o binário do runner).
- **R3 (R8) Ferramentas e portão.** `tools/list` acrescenta as cinco `desktop_*` (`screenshot`, `click`, `type`,
  `key`, `scroll`) somente com `turn.desktop.enabled`; sem isso a chamada devolve `desktop_disabled`. Sem sessão
  viva e aprovada toda chamada devolve `desktop_session_required`. `desktop_request_session` não é do runner
  (passa ao servidor).
- **R4 (R11) Sessão.** A sessão nasce de `turn.desktop.session {sessionId, validity, grantedAt, expiresAt?,
  approvedApps}` e é do `runId` do turno. O runner **recalcula** a expiração: `grantedAt + 15m|1h`; `run` não
  expira. Vencida: `screen.ended{expired}`, ações interrompidas e `desktop_session_required`. Uma varredura
  periódica encerra sem depender de chamada (A18). Restando ≤ 60 s a sessão está "expirando" (`expiring`) e os
  resultados trazem o aviso. **Uma sessão por máquina:** com outra sessão viva de **outro run**, a chamada devolve
  `desktop_machine_busy`. `validity` ou `grantedAt` inválidos: sessão recusada (`desktop_session_required`).
- **R5 (R8) Entradas.** `desktop_click {x,y,button?}` com `x,y` inteiros ou reais dentro da imagem devolvida
  (`button` = `left|right|middle`, padrão `left`); `desktop_type {text}` 1–2000 caracteres; `desktop_key {keys}`
  uma combinação (`cmd+shift+4`, `return`, `a`), nomes e apelidos normalizados (`command→cmd`, `control→ctrl`,
  `alt→option`, `esc→escape`, `enter`, `return`); `desktop_scroll {x,y,dx?,dy}` com `|dx|,|dy|` ≤ 3000.
  Fora disso: `invalid_input`. Coordenadas são pixels da imagem do `desktop_screenshot`: largura
  `min(largura da tela em pontos, 1568)`, convertidas por `pontos = pixel × larguraPontos / larguraImagem`.
- **R6 (R8) Ritmo.** Intervalo mínimo de 100 ms entre ações (relógio e espera injetáveis). Ações são serializadas.
- **R7 (R11a) Apps permitidos.** A cada `click|type|key|scroll` lê-se o app em primeiro plano; em `click` e
  `scroll` também o dono da janela sob `(x,y)`. Permitido = `turn.desktop.apps` ∪ `session.approvedApps`. Fora
  disso: `desktop_app_not_allowed` (sem agir). Sem janela sob o ponto conta como o desktop do Finder
  (`com.apple.finder`, só permitido se estiver na lista). **Clique sob o Dock ou o SystemUIServer/Central de
  Controle** (`com.apple.dock`, `com.apple.systemuiserver`, `com.apple.controlcenter`) pede `desktop_dangerous`
  `action:'app'` a cada clique. Se a leitura falhar, a ação é recusada (`desktop_app_unknown`, fail-closed).
- **R8 (R11a) Perigosos.** Lista fixa em `desktop_dangerous.go`. Pedem `desktop_dangerous` (via
  `yard_request_approval {tool_name:'desktop_dangerous', input:{action:'key'|'type'|'app', summary}}`, sem o
  texto digitado), a cada ocorrência: `cmd+q`, `cmd+shift+q`, `ctrl+cmd+q`, `cmd+option+escape`, `cmd+w` na 3ª vez
  em 5 s, `cmd+space`, `cmd+c|x|v`; texto com `sudo`, `rm -rf`, `killall`, `shutdown`, `reboot`, `diskutil`,
  `osascript`, `pbcopy`, `pbpaste`, `open -a` (sem diferenciar maiúsculas); **qualquer texto** com Terminal,
  iTerm2 ou Warp em primeiro plano; e qualquer ação com Ajustes do Sistema, Terminal/iTerm2/Warp, Editor de
  Scripts, Automator ou **Spotlight** (`com.apple.Spotlight`) em primeiro plano ou sob o clique. Para esses apps
  a aprovação **substitui** a checagem de app permitido, vale só para a ação e nunca amplia a lista. Resposta do
  gateway: `approved` executa; `approval_pending` → `approval_pending` (mesma forma da fatia 01); `denied|expired`
  → `desktop_action_denied`.
- **R9 (R11a) Teclas de envio.** `return`, `enter`, `cmd+return` e `\n` em `desktop_type` são **perigosas por padrão**:
  só passam com foco em `AXTextField` ou em `AXTextArea` de app de documento (TextEdit, Notas, Pages; IDEs e
  terminais nunca). Foco desconhecido pede aprovação, e o app em primeiro plano de mensagens/e-mail também (`com.apple.MobileSMS`, `com.apple.mail`, `com.tinyspeck.slackmacgap`,
  `net.whatsapp.WhatsApp`, `ru.keepcoder.Telegram`, `com.hnc.Discord`).
- **R10 (R9b) Campos seguros.** Antes de `desktop_type` e de `desktop_key` com caractere imprimível (sem `cmd`
  nem `ctrl`) o runner consulta o foco: `Secure` → `desktop_password_field`; foco indeterminado (`!Known`) →
  `desktop_focus_unknown` (**fallback fail-closed**: a mensagem manda clicar num campo de texto ou pedir ajuda
  humana). Teclas não imprimíveis sem modificador (`return`, setas, `tab`, `escape`, `f1`…) não consultam, salvo
  R9. O texto recusado nunca é registrado.
- **R11 (R6b, R9d) Captura.** `desktop_screenshot` devolve bloco `{type:'image', data, mimeType:'image/jpeg'}`
  (≤ 1568 px de largura, ≤ 1 MiB, qualidade 70→50→30) e um bloco de texto com a largura e a altura. Com foco
  seguro devolve `screenshot_blocked_sensitive_focus`, **sem capturar e sem evidência**; foco apenas
  desconhecido não bloqueia. Evidência em `<home>/orgs/<org>/agents/<agent>/evidence/<runId>/desktop/<seq>.jpg`
  (pasta própria para não colidir com a numeração do navegador), no máximo uma por segundo (a imagem ao modelo
  vem sempre) e um sidecar `<seq>.json` ao receber `evidence.stored{kind:'desktop'}`.
- **R12 (R12, R9e) Frames.** Só com `screen.watch{sessionKind:'desktop', watching:true}` e sessão viva; intervalo
  mínimo 500 ms; só quando a imagem muda (hash) ou a cada 5 s; JPEG qualidade 60, largura ≤ 1024, base64 ≤ 273068
  caracteres (reduz a qualidade, senão descarta); `seq` crescente. Com foco seguro **suspende a captura** e emite
  um único frame `placeholder:'sensitive_focus'` sem imagem até o foco sair do campo.
- **R13 (R13) Parar.** `screen.stop{sessionKind:'desktop'}` tem efeito **imediato**: cancela o contexto da ação
  em curso (digitação longa para entre caracteres), chama `ReleaseAll` (solta teclas e botões), trava as
  ferramentas e emite `screen.ended` (`reason` = o do frame). Não espera a ação terminar; alvo ≤ 1 s.
- **R14 (R2) Motivos de `screen.ended`.** `stopped_by_user`, `run_ended`, `disabled`, `expired` vêm do
  `screen.stop`; `expired` e `permissions_revoked` também nascem no runner; `error` quando o driver falha de
  forma irrecuperável (captura/entrada devolvendo erro de plataforma). Um `screen.ended` por sessão. Sessão recém-criada que nunca agiu e é recusada por permissão é descartada sem `screen.ended`.
- **R15 (R11b) Controle humano.** `screen.control take` responde `screen.control.ack{ok:true}` e daí as chamadas do
  agente devolvem `human_control` até `release`; `screen.input` só é aplicado com controle ativo, é executado fora
  da goroutine de leitura e **nunca** é logado (nem corpo, nem erro). Sem sessão: `ack{ok:false, code:'no_session'}`.
- **R16 Ciclo de vida.** `run_ended` (via `screen.stop`), `Shutdown` e fim da conexão encerram a sessão e soltam
  teclas e botões. `turn.desktop.enabled=false` num turno novo do run com sessão viva encerra com `disabled`.
- **R17 Testes reais.** `DESKTOP_E2E=1`: somente leitura (permissões, tamanho da tela, app em primeiro plano,
  dono da janela sob um ponto, captura JPEG válida quando a Gravação de Tela está `granted`). **Nunca** clicam nem
  digitam; a injeção real é validada à mão.
- **R18 (revisão 01) Três ajustes.** (a) `pwSession.Type` chama `resetNav` no início; (b) o contador de saltos
  de redirecionamento é **por cadeia** (`hopTracker`), não por sessão; (c) o contrato §2 R6a ganha o item 13
  (resíduo aceito: o portão de GET com query não cobre dados no caminho; limitado pelo teto de 1024 caracteres).

## Seams de teste

`DesktopDriver` (fake em memória, com gancho de bloqueio), relógio (`Now`), espera (`Sleep`), `emit`, `approve`.
Fluxo MCP pelo `newDesktopExchange` com um `server` falso. Nada nos testes unitários toca o SO.

## Critérios de aceite e testes

| ID  | Critério                                                                                                                                                                                                                                                                 | Teste (`runner/`)                                                                                                                          |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| A12 | Sem `turn.desktop.enabled` não há `desktop_*` no `tools/list` e a chamada devolve `desktop_disabled`; com ele e sem sessão toda chamada (menos `desktop_request_session`, que passa ao servidor) devolve `desktop_session_required`                                      | `TestA12_ToolsList`, `TestA12_SessionRequired`                                                                                             |
| A13 | `desktop_screenshot                                                                                                                                                                                                                                                      | click                                                                                                                                      | type | key | scroll` fazem o efeito no driver, com coordenadas convertidas da imagem para pontos | `TestA13_Effects`, `TestA13_InputValidation`, `TestA13_MinInterval` |
| A14 | Sem Acessibilidade/Gravação o runner reporta `denied` e recusa; revogação na sessão encerra com `permissions_revoked`; `screen.permissions` ao mudar; falha fatal do driver encerra com `error`                                                                          | `TestA14_Capabilities`, `TestA14_Refuses`, `TestA14_Revoked`, `TestA14_PeriodicCheck`, `TestA14_DriverFatal`                               |
| A15 | Foco seguro recusa `desktop_type` e tecla imprimível; foco desconhecido recusa; tecla não imprimível não consulta                                                                                                                                                        | `TestA15_SecureFocus`, `TestA15_UnknownFocus`                                                                                              |
| A16 | `cmd+q`, `cmd+space`, `cmd+v`, texto em Terminal, `osascript`, `cmd+w` ×3, Ajustes/Spotlight e tecla de envio geram `desktop_dangerous`; clique em janela de app fora da lista e digitação com app fora da lista → `desktop_app_not_allowed`; Dock → `desktop_dangerous` | `TestA16_DangerousKeys`, `TestA16_DangerousText`, `TestA16_AppAllowlist`, `TestA16_DockRule`, `TestA16_SubmitKeys`, `TestA16_ApprovalFlow` |
| A17 | `screen.stop` interrompe em ≤ 1 s, cancela a ação e solta teclas e botões                                                                                                                                                                                                | `TestA17_StopImmediate`                                                                                                                    |
| A18 | Expiração local envia `screen.ended{expired}` sem o servidor; "expirando" com ≤ 60 s; `run` não expira                                                                                                                                                                   | `TestA18_Expiry`, `TestA18_Expiring`, `TestA18_RunNeverExpires`                                                                            |
| A19 | Plataforma não-macOS → `desktop_unsupported_platform`                                                                                                                                                                                                                    | `TestA19_UnsupportedPlatform`                                                                                                              |
| A20 | Uma sessão por máquina                                                                                                                                                                                                                                                   | `TestA20_OneSessionPerMachine`                                                                                                             |
| A21 | Screenshot em bloco de imagem, evidência, recusa com foco seguro                                                                                                                                                                                                         | `TestA21_Screenshot`, `TestA21_ScreenshotSensitive`, `TestA21_Evidence`                                                                    |
| A22 | Frames: só com espectador, só se mudar, ≤ 2/s, tamanho, marcador sensível                                                                                                                                                                                                | `TestA22_Frames*`                                                                                                                          |
| A23 | Controle humano, `screen.input` e roteamento navegador/desktop                                                                                                                                                                                                           | `TestA23_HumanControl`, `TestA23_RoutingAndSecrecy`                                                                                        |
| A24 | Ciclo de vida: shutdown e `enabled=false`                                                                                                                                                                                                                                | `TestA24_Lifecycle`                                                                                                                        |
| A25 | Parser de teclas e lista perigosa (puros)                                                                                                                                                                                                                                | `TestA25_ParseKeys`, `TestA25_DangerText`                                                                                                  |
| A26 | `hopTracker` conta por cadeia, não por sessão (`Type` também chama `resetNav`, conferido na revisão)                                                                                                                                                                     | `TestA26_HopTrackerPerChain`                                                                                                               |
| A27 | Real, somente leitura (`DESKTOP_E2E=1`)                                                                                                                                                                                                                                  | `TestA27_RealReadOnly`                                                                                                                     |

## Notas de implementação e pendências para a fatia 03

- O runner já liga `manager.desktop` (`runner/manager.go`) e `screen.*` para o desktop (`runner/client.go`);
  `PROTOCOL_VERSION` continua 10 e `hello.capabilities` não é enviado (fatia 03 chama `desktopManager.Capabilities()`).
- `evidence.stored` precisa de `kind` (`browser|desktop`): as duas numerações de evidência são independentes.
- Aprovar um clique no Dock/SystemUI **não** inclui um app na lista (o app clicado não é conhecido no runner);
  só o `approvedApps` do turno amplia a lista. Pergunta em aberto para o produto.

## Revisão (achados 1–15)

- **R19 Texto dividido.** Buffer dos últimos 512 caracteres digitados por app e campo (zera ao trocar de app, de
  campo ou ao clicar), somado ao texto novo antes de `dangerousText` (A16).
- **R20 Controle humano.** `take` cancela a ação em curso (sem encerrar a sessão) e a chamada que já esperava a
  vez confere `humanControl` de novo: `human_control` (A23).
- **R21 Relógio.** O prazo é `now + (grantedAt + validade - now)` calculado na chegada, com o relógio monotônico
  de `now`; `SessionStatus` e `Sweep` usam esse prazo (A18).
- **R22 Corrida entre checagem e evento.** O ritmo (100 ms) vem antes das leituras; app, janela sob o ponto e foco
  são lidos de novo imediatamente antes de cada evento (`desktop_app_not_allowed`/`desktop_password_field`);
  `desktop_type` vai em blocos de 16 caracteres e entre blocos a mudança de app ou de foco seguro interrompe com
  `desktop_focus_changed` (A15, A16).
- **R23 Janelas transparentes.** O hit-test não ignora janelas com alpha baixo.
- **R24 Senhas.** Gerenciadores de senhas entram em `alwaysDangerousApps`; em primeiro plano bloqueiam captura e
  suspendem frames com o marcador (A21).
- **R25 Robustez.** Varredura com relógio próprio; imagem decodificada uma vez e reduzida com `x/image/draw`
  (navegador e desktop); `screen.input` valida `X,Y,DX,DY` (finitos, `|dx|,|dy|` ≤ 3000); eventos nulos do
  CoreGraphics e falhas de captura são fatais (`error`); `StopAsync`/`Flush` sem corrida; `endedIDs` limitado a
  256 e mapas de evidência liberados ao fim do run; `Location` ilegível é bloqueado (A28).
- Cliques no Dock/SystemUI valem só para o clique. `evidence.stored` ganha `kind` (§4 do contrato).

## 2ª revisão

- **R26** O buffer de texto não zera ao clicar; zera ao trocar de app ou de campo e após 60 s sem digitar; teclas
  imprimíveis de `desktop_key` também o alimentam e o conferem.
- **R27** `\r \n \v \f U+0085 U+2028 U+2029` em `desktop_type` contam como envio (e viram Return no `Type` do macOS);
  `ctrl+j`, `ctrl+m` e `ctrl+return` são teclas de envio.
- **R28** Enter em `AXTextField` não dispensa aprovação em navegadores.
- **R29** Qualquer combinação com `cmd+v`/`ctrl+v` e o clique direito pedem `desktop_dangerous`; colar checa campo
  seguro/desconhecido como digitar.
- **R30** Termos perigosos por padrões normalizados (aspas e barras removidas): `rm` recursivo+forçado em qualquer
  ordem, `dd`, `mkfs`, `security`, `curl|wget` com pipe, `sh|bash|zsh -c`, `python -c`, `eval`, `chmod`, `launchctl`,
  `defaults write`, `networksetup`, `csrutil`, `nvram`, substituição de comando.
- **R31** A numeração de evidência só zera em `run_ended`; `remaining` limitado à validade; `m.stops` podado; o prazo
  carrega leitura monotônica (testes `TestA16_*`, `TestA24_EvidenceCountersOnlyOnRunEnded`, `TestA18_*`).

## 3ª revisão

- **R32** Navegadores (Chrome, Safari, Firefox, Edge, Brave, Arc, Opera, Vivaldi) nunca são controlados pelo
  desktop: `desktop_app_not_allowed` ("use as ferramentas `browser_*`"), mesmo na lista do dono ou aprovados.
- **R33** Enter só dispensa aprovação em `AXTextField`/`AXTextArea` de app de documento (substitui R9 e R28);
  Finder fora da lista padrão; `cmd+o`, `cmd+down`, `cmd+shift+g` e `ctrl+cmd+space` são `desktop_dangerous`.
- **R34** Normalização: caminho antes do comando removido (`/bin/rm`), `$`, `{` e crase perigosos, `rm` com `-r`
  em qualquer posição conta mesmo sem `-f` (substitui o "recursivo e forçado" de R30).
- **R35** O buffer de texto só zera ao trocar de app ou de campo, sem expiração por ociosidade (substitui R26).
- **R36** A aprovação de colar informa que o conteúdo da área de transferência veio do agente, sem exibi-lo.
- Testes: `TestA16_BrowsersExcluded`, `TestA16_FinderAndOpenKeys`, `TestA16_EnterTextFieldOnlyDocumentApps`,
  `TestA25_DangerTextNormalization`, `TestA16_PasteSummary`, `TestA16_ClickKeepsBuffer`.
