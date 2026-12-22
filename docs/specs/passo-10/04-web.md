# Passo 10 · fatia 04 — web (aba do agente, painel Tela, aprovações, barra fixa)

Implementa o que `00-contratos.md` §6–§7 atribui à fatia 04 (A34–A42), sobre as rotas e eventos reais da fatia 03
(`03-back.md`). Fonte de verdade de layout e estados: `docs/design/wireframes/11-navegador-desktop.html` e
`docs/design/README.md` (seção "Navegador e desktop do agente"). Divergência do wireframe é bloqueante.

## Fora de escopo

- Servidor, runner e protocolo (fatias 01–03). Teste manual de mouse/teclado reais do macOS.
- `StepDTO.evidenceId` ainda não vem do servidor: a UI lê `evidenceId` e `data.kind` de passos `screenshot` e, sem
  o id, mostra só o rótulo (contrato assumido, ver R9).
- Identificar "quem iniciou a execução" no cliente: o servidor não devolve esse papel. A web deriva `canControl`
  (R4) de: dono, ou autor da mensagem que originou a execução (`triggerMessageId`), ou criador da tarefa. Quem for
  recusado pelo servidor vê o erro `not_owner_or_starter`.

## Seams de teste

| Seam                                 | Arquivo                                                                                              |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| Modelo puro (entradas, tempo, erros) | `apps/web/src/screen/model.ts`, teste `screen/model.test.ts`                                         |
| Aba e assistente                     | `components/AgentBrowserDesktopTab.tsx`, teste `components/passo10.tab.test.tsx`                     |
| Painel Tela, ajuda, controle         | `components/ScreenPanel.tsx`, teste `components/passo10.screenPanel.test.tsx`                        |
| Aprovações                           | `components/ApprovalCard.tsx` (+ `ScreenApproval.tsx`), teste `components/passo10.approval.test.tsx` |
| Barra fixa                           | `components/DesktopBar.tsx`, teste `components/passo10.deskbar.test.tsx`                             |
| Passos e `waiting_human`             | `components/StepsList.tsx`, `chat/runState.ts`, teste `components/passo10.steps.test.tsx`            |
| CSS, tokens, i18n, foco              | `screen.css`, `packages/ui/src/styles/tokens.css`, `i18n/passo10.ts`, teste `passo10.a11y.test.tsx`  |

## Requisitos

**R1 Cliente da API.** `ChatApi` ganha `browserDesktop`, `patchBrowserDesktop`, `putBrowserDomains`,
`putDesktopApps`, `resetBrowserProfile` (rotas de R16 sob `/agents/:id/browser-desktop`), `recheckPermissions`,
`runScreen`, `screenControl`, `screenStop`. `AgentDTO` ganha `browserEnabled?`/`desktopEnabled?`; `ApprovalDTO` ganha
`deciderScope?`/`validity?` e `decideApproval` aceita `validity`. Eventos `screen.event` chegam como eventos
planos (`desktop.session.started`, `screen.control.changed`, `browser.profile.reset`...). `Realtime` ganha
`screen?(orgId, runId, handlers)`: conexão WS própria que envia `screen.subscribe`, recebe `screen.frame` e envia
`screen.input`; erro de validação nunca ecoa o corpo.

**R2 Aba "Navegador e desktop"** (entre Regras e Memória; id `browser`). Cartão Navegador: interruptor, faixa de
logins, domínios (chips, "ações livres" por chip, adicionar/remover, recusa de entrada vazia ou inválida), "Limpar
perfil…" com confirmação, última limpeza. Cartão Desktop: interruptor, faixa de risco, apps (chips; nome conhecido
ou bundle id), status de Acessibilidade e Gravação de Tela, "Como conceder", "Verificar de novo", estado do runner.
Só o dono altera; qualquer outro papel vê tudo dentro de `fieldset disabled`, com a faixa "Só o dono…". Estados:
carregando (`aria-busy`), erro com "Tentar de novo", desligado, permissões faltando, runner off-line, Chromium
não instalado (faixa com `runner browser-install`), sem suporte (não-macOS, interruptor desabilitado).
`warnings:['desktop_permissions_missing']` vira aviso. O resultado do reset chega por `browser.profile.reset`.

**R3 Assistente (modal).** 1 instalar o Chromium (`runner browser-install`), 2 permissões do macOS com a nota de que
o macOS concede ao app que inicia o runner e o nome detectado (`hostApp`); atalhos "Abrir Acessibilidade ↗" e
"Abrir Gravação de Tela ↗" (`x-apple.systempreferences:...`). Só explica; nunca concede.

**R4 Painel Tela.** `ScreenPanel` consulta `GET /runs/:id/screen`, escuta eventos e liga o WS (`screen:<runId>`).
Mostra o quadro do tipo escolhido; segmentado Navegador|Desktop só quando há as duas sessões (senão, selo do tipo);
carregando sem quadro; marcador `sensitive_focus`; "Assumir controle"/"Devolver ao agente" e "Parar" **só** com
`canControl`; 409 `screen_control_taken` mostra "<nome> já está controlando a tela…"; 403 `not_owner_or_starter` e
falha genérica viram alerta; ao assumir envia `screen.input` (clique com coordenadas da imagem, texto, tecla, rolagem),
nunca grava nem loga o conteúdo; perda do WS enquanto controla por > 30 s (ou `control.changed{auto:true}`) mostra
"controle devolvido ao agente automaticamente". Quem não vê o desktop não recebe a sessão (omitida pelo servidor) e,
vendo só o selo, lê "Tela do desktop oculta". Estados de sessão: expirando (≤ 60 s), expirada (`desktop.session.ended`
com `expired`), permissão revogada, sem sessão. Hospedagem: aba "Tela" no painel lateral da conversa e bloco no
painel da tarefa, só enquanto houver execução viva.

**R5 Banner de ajuda.** `browser.help.requested` / `helpRequested` mostram faixa `role="alert"` "<Agente> pede ajuda",
motivo como texto puro rotulado "Motivo escrito pelo agente (não confiável)", "Assumir controle" (só `canControl`).
`help_timeout` (execução `failed` com esse código) mostra "O pedido de ajuda de <Agente> expirou…".

**R6 Aprovações.** `desktop_session`: cartão no chat com botão que abre o diálogo (modal, bottom sheet no mobile):
rádio 15 min (pré-marcada), 1 hora, "Até o fim da execução"; envia `validity`. `desktop_dangerous`: diálogo sem
seletor, "Aprovar esta ação"/"Negar", envia sem `validity`. Só o dono decide: para os demais o conteúdo fica em
`fieldset disabled`, botões desabilitados e o aviso "Só o dono…". `requestedReason` rotulado não confiável.
`browser_navigate`/`browser_submit` seguem o cartão do passo 2 (marcados "Navegador"), sem "Lembrar como regra".
Estados finais: aprovada, negada (por quem), expirada; aprovação `desktop_*` nunca oferece "lembrar".

**R7 Barra fixa.** `DesktopBar` no topo de **toda** tela (dentro do `AppShell`, antes do conteúdo) enquanto houver
sessão de desktop ativa (por `desktop.session.started/ended` e carga inicial); "<Agente> controlando o desktop",
tempo restante, estado "expirando" ≤ 60 s, "Parar" `danger` só com direito (dono, ou a sessão aparece em
`GET /runs/:id/screen`, que o servidor só mostra a dono/iniciador/controlador); `role="status"`.

**R8 `waiting_human`.** `RunStatus` ganha `waiting_human`: estado de agente `waiting`, conta como execução viva, rótulo
"aguardando ajuda humana" na atividade da tarefa; `help_timeout` tem texto próprio.

**R9 Evidência.** Passo `screenshot`: linha "Captura do navegador|desktop" com miniatura (`GET
/runs/:runId/evidence/:id`). Desktop: se `hidden`, ou a imagem falha ao carregar, ou o espectador não é o dono
e o passo vem sem imagem: "Captura do desktop visível só ao dono, a quem iniciou e ao controlador", sem `<img>`.

**R10 Layout, temas e acessibilidade.** Estilos em `screen.css` só com tokens `--ay-*` (sem hex solto). Tokens:
`--ay-fg-subtle` ≥ 4.5:1 sobre `--ay-bg`, `--ay-surface` e `--ay-surface-2` em claro e escuro; `--ay-danger` do claro
≥ 4.5:1. Barra: fundo neutro, borda de perigo, texto `--ay-fg`. Mobile ≤ 767px: modais viram bottom sheet, a barra
quebra linha mantendo "Parar", painel abaixo da conversa. Ordem de foco: barra (Parar) → conteúdo → painel Tela
(Assumir/Devolver → Parar). Modais: foco preso, Esc fecha, foco volta ao gatilho. Foco visível 2px; alvos ≥ 32px.

**R11 Textos.** PT-BR e EN-US com as mesmas chaves em `i18n/passo10.ts`.

## Critérios de aceite → testes

| ID  | Critério                                                                                                                                                              | Teste                                                         |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| A34 | Aba entre Regras e Memória; dono edita (toggles, domínios com "ações livres", apps, permissões); outros em `fieldset disabled`; assistente com Chromium e nota do app | `passo10.tab.test.tsx` "A34*", `model.test.ts` "A34*"         |
| A35 | "Limpar perfil" pede confirmação; 409 `browser_session_active`/`runner_offline`/`reset_in_progress` e evento `browser.profile.reset` (ok/erro)                        | `passo10.tab.test.tsx` "A35*"                                 |
| A36 | Painel Tela: quadros, segmentado, Assumir/Devolver, 409 `screen_control_taken`, devolução automática, entrada nunca vaza, só dono/iniciador                           | `passo10.screenPanel.test.tsx` "A36*"                         |
| A37 | Banner de ajuda com nome e motivo rotulado, `help_timeout`                                                                                                            | `passo10.screenPanel.test.tsx` "A37*"                         |
| A38 | Aprovação de desktop: validade 15 min/1 h/fim da execução, só dono, perigosa sem validade, navegador, estados finais                                                  | `passo10.approval.test.tsx` "A38*"                            |
| A39 | Barra em toda tela com sessão; some ao terminar; Parar só com direito; "expirando" ≤ 60 s                                                                             | `passo10.deskbar.test.tsx` "A39*", `model.test.ts` "A39*"     |
| A40 | Estados do wireframe: runner off-line, Chromium, não-macOS, permissões, expirando/expirada, negada/expirada, ajuda expirada, sensitive_focus, carregando              | `passo10.tab.test.tsx`, `passo10.screenPanel.test.tsx` "A40*" |
| A41 | Evidência: miniatura de navegador; desktop oculta quando `hidden` ou falha                                                                                            | `passo10.steps.test.tsx` "A41*"                               |
| A42 | Tokens ≥ 4.5:1, sem hex solto, bottom sheet mobile, ordem de foco, Esc/foco devolvido, alvos ≥ 32px, PT/EN                                                            | `passo10.a11y.test.ts` "A42*", `passo10.approval.test.tsx`    |
| A44 | `waiting_human` tratado (estado do agente, execução viva, rótulo)                                                                                                     | `passo10.steps.test.tsx` "A44*"                               |

## Notas e divergências conhecidas do wireframe

- O painel Tela entra como aba do painel lateral existente (coluna direita; no mobile, abaixo da conversa, como no
  wireframe) em vez de uma segunda coluna fixa; o conteúdo e os estados são os do wireframe.
