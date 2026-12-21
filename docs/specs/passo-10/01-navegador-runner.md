# Passo 10 · fatia 01 — Navegador no runner

Spec da fatia. A fonte dos contratos é `docs/specs/passo-10/00-contratos.md` (§2, §4, §7); aqui ficam os
requisitos do **lado do runner** e o mapa critério → teste.

## Objetivo

O runner abre um Chromium (playwright-go, perfil persistente por agente), expõe as ferramentas `browser_*`
pela ponte MCP local, aplica domínios, aprovação, SSRF, redação de campos sensíveis e marcação de conteúdo
não confiável, produz frames ao vivo e fecha a sessão por ociosidade.

## Fora de escopo (fatia 03 / 02 / 04)

- Servidor: `screen_sessions`, `evidence_limit`, `evidence.stored` na UI, gateway `yard_request_approval`,
  `request_human_help` (lado servidor), `waiting_human`, system prompt do turno com a frase do R10, bump do
  `PROTOCOL_VERSION` para 11 e `hello.capabilities` (o runner só expõe `browserCapabilities()`).
- Desktop (fatia 02) e web (fatia 04).

## Requisitos

- **R1 (R5) Sessão.** Uma sessão por agente, dona = `runId`. Outro run do mesmo agente recebe `browser_busy`
  (`isError`). Segunda `browser_open` do mesmo run reaproveita. Sem Chromium: `browser_not_installed`. Sem
  `turn.browser.enabled`: `browser_disabled`. `screen.stop`/`run_ended`/`shutdown` fecham a sessão. Máx. 8 abas.
- **R2 (R5) Ociosidade.** `BROWSER_IDLE_MS=600000` desde a última chamada ou entrada humana. Relógio
  injetável. Congelado enquanto houver motivo `approval` (após `approval_pending`, até a próxima chamada),
  `help` (de `request_human_help` até `browser.help.resolved`) ou `human` (`screen.control take` até
  `release`). Ao fechar por ociosidade o runner envia `screen.ended{reason:'idle'}`.
- **R3 (R6) Ferramentas.** `tools/list` do runner acrescenta as oito `browser_*` somente com
  `turn.browser.enabled`. Limites de entrada: `text` ≤ 4000, `maxChars` padrão 20000 e máx. 50000 com
  `[truncado]`, `timeoutSec` 1–120, URL ≤ 2048.
- **R4 (R6a) Navegação.** Toda navegação de topo passa pela decisão: domínio da lista (ele e subdomínios) ou
  aprovado na execução (host exato) segue; senão pede `browser_navigate` por `mcp.call`
  `yard_request_approval {tool_name, input:{domain,url sem query}}`. `approved` segue e registra o host;
  `approval_pending` devolve `isError` `approval_pending` (e congela a ociosidade); `denied|expired` devolve
  `browser_domain_not_approved`. Redirecionamentos e links que levam a domínio não aprovado são abortados no
  driver e tratados do mesmo jeito. Caminho > 1024 ou query > 512: `browser_url_invalid`. Esquemas `file`,
  `chrome`, `javascript`, `data` e semelhantes: `browser_url_blocked`.
- **R5 (R6a.4) Envio de formulário.** `browser_type` com `submit:true` ou `\n`, clique resolvido por
  hit-test (`ref`, `text`, `x,y`) em botão de envio e navegação POST de topo pedem `browser_submit`
  `{domain, formAction sem query, fields:[nomes]}`, salvo domínio de destino com `freeActions`. Sem valores.
- **R6 (R6b) Imagens.** `browser_screenshot` devolve bloco `{type:'image', data, mimeType:'image/jpeg'}`
  (≤ 1280 px, ≤ 1 MiB) mais bloco de texto. `runner/mcp.go` aceita `content` string **ou** lista de blocos.
  Grava evidência em `<home>/orgs/<org>/agents/<agent>/evidence/<runId>/<seq>.jpg` e o sidecar
  `<seq>.json` ao receber `evidence.stored`.
- **R7 (R6c) SSRF.** Proxy local `127.0.0.1:<efêmera>` (HTTP e CONNECT). Resolve o DNS, recusa se qualquer IP
  estiver nos intervalos do contrato (inclui IPv4 mapeado em IPv6), recusa `localhost` e nomes sem ponto,
  conecta ao IP resolvido (anti rebinding). Resposta de bloqueio: 403 com `X-Yard-Block: browser_url_blocked`.
  O Chromium sobe com `--proxy-server`, `--proxy-bypass-list=<-loopback>` e `--host-resolver-rules`.
- **R8 (R9) Sensíveis.** `browser_type` recusa campo sensível (`browser_sensitive_field`); `browser_read` mascara
  o valor como `[oculto]`; `browser_screenshot` recusa com foco sensível
  (`screenshot_blocked_sensitive_focus`, sem evidência); frames ao vivo trocam a imagem por marcador
  `placeholder:'sensitive_focus'`.
- **R9 (R10) Não confiável.** Toda saída derivada de página vem entre os delimitadores exatos do contrato,
  com `<<<`/`>>>` do conteúdo trocados por `‹‹‹`/`›››`; origem sem query.
- **R10 (R7) Ajuda humana.** `browser_wait_human` bloqueia no máx. `timeoutSec` e devolve `released` após
  `browser.help.resolved{resolved}`, `cancelled` após `cancelled`/`timeout` e `still_waiting` no prazo.
- **R11 (R12) Frames.** Só com `screen.watch{watching:true}`; intervalo mínimo 500 ms; só quando a imagem
  muda (hash) ou a cada 5 s; JPEG qualidade 60, largura ≤ 1024, base64 ≤ 273068 caracteres (reduz a
  qualidade, senão descarta); `seq` crescente.
- **R12 (R5/§4) Controle humano.** `screen.control take` congela a ociosidade e responde
  `screen.control.ack`; `screen.input` só é aplicado com controle ativo e nunca é logado; `release` descongela.
- **R13 Perfil.** Perfil em `<home>/orgs/<org>/agents/<agent>/browser-profile`, persistente por agente.
  `browser.profile.delete` fecha a sessão, apaga o perfil e responde `browser.profile.deleted`.
- **R14 Instalação.** `runner browser-install` monta o driver (tarball npm `playwright-core@1.57.0` com sha512
  fixado; Node do sistema ≥ 18 ou o tarball oficial v22.12.0 com SHA-256 fixado) e instala o Chromium; divergência
  de checksum falha fechado. `browserCapabilities()` informa `installed`.
- **R15 (revisão) POST de navegação.** Todo POST de navegação em qualquer frame exige `browser_submit`; sem guarda
  de navegação o runner recusa (fail-closed); o hit-test de `x,y` atravessa iframes e shadow DOM e, sem
  resolver, trata como envio. Entre o portão e a ação o alvo é conferido de novo (`browser_target_changed`).
- **R16 (revisão) Robustez.** Evidência numerada por run; `m.mu` nunca preso em lançamento do Chromium nem em
  `Emit`; `screen.input` e `browser.profile.delete` saem da goroutine de leitura; ids validados; `browser_close`
  emite `closed_by_agent`; túneis CONNECT fecham com o proxy.

## Seams de teste

`BrowserDriver`/`BrowserSession` (fake em memória), relógio (`now`), resolvedor DNS e discador do proxy,
`emit` de frames, `approve` (fake do gateway). O teste com Chromium real fica atrás de `BROWSER_E2E=1`.

## Critérios de aceite e testes

| ID  | Critério                                                                                             | Teste (`runner/`)                                                        |
| --- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| A1  | `browser_open` + `browser_read` devolvem o título e o texto delimitados                              | `TestA1_OpenRead` (+ `TestA1_RealChromium`, `BROWSER_E2E=1`)             |
| A2  | Perfil por agente: mesmo caminho para o mesmo agente, distinto entre agentes; cookie persiste (real) | `TestA2_ProfileDir`, `TestA2_RealChromiumCookie`                         |
| A3b | Outro run do mesmo agente → `browser_busy`; após `run_ended` funciona                                | `TestA3b_Busy`                                                           |
| A3  | Fecha aos 10 min, no fim do run e no shutdown; relógio congela em approval/help/human                | `TestA3_IdleCloses`, `TestA3_FrozenStates`, `TestA3_RunEndedAndShutdown` |
| A4  | `browser_type` recusa sensível; `browser_read` mascara                                               | `TestA4_TypeSensitive`, `TestA4_ReadMasks`                               |
| A5  | Saídas de página delimitadas e delimitadores injetados neutralizados                                 | `TestA5_Delimiters`, `TestA5_AllOutputsWrapped`                          |
| A6  | Frames: ≤ 2/s, tamanho, só com espectador e só se mudar, marcador sensível                           | `TestA6_Frames*`                                                         |
| A7  | `browser_wait_human`                                                                                 | `TestA7_WaitHuman`                                                       |
| A8  | Injeção: domínio fora da lista, URL longa, envio por clique x,y/texto/ref, `\n`, `submit`            | `TestA8_*`                                                               |
| A9  | SSRF no proxy (IPs, nomes, rebinding, HTTP e CONNECT)                                                | `TestA9_*`                                                               |
| A10 | Screenshot em bloco de imagem; recusa com foco sensível; evidência                                   | `TestA10_*`                                                              |
| A11 | Caminho > 1024 e query > 512 → `browser_url_invalid`                                                 | `TestA11_URLLimits`                                                      |
| A12 | `tools/list`/`browser_disabled`; `mcp.go` aceita lista de blocos                                     | `TestA12_*`, `TestMCPContentBlocks`                                      |
| A13 | Controle humano e `screen.input`                                                                     | `TestA13_HumanControl`                                                   |
| A14 | Exclusão de perfil                                                                                   | `TestA14_ProfileDelete`                                                  |

- **R17 (2ª revisão) Destino amarrado.** `AllowSubmit(dest)` arma um destino (URL sem query), consumido no primeiro
  POST que casa e limpo ao fim da chamada. Bloqueios de navegação respondem 204 (o documento é preservado); Click e
  Type com envio esperam até 300 ms pela decisão da rota; página em `chrome-error` vira `browser_navigation_failed`.
  `screen.stop` e `browser.profile.delete` saem da goroutine de leitura. NAT64 vale pelo IPv4 embutido.

- **R18 (3ª revisão) Redirecionamentos.** Toda navegação é buscada com `route.Fetch` sem seguir 3xx; cada salto é
  validado (`decideRedirect`) e refeito como nova navegação; `307/308` com corpo exigem destino armado. GET com
  query por script vale como envio. `browser_open` e clique em link marcam o destino como navegação legítima. O
  runner espera o veredito das requisições de navegação da ação (contador por navegação), com janela de 100 ms
  quando nada navega. E2E reais para 302/307/308 em HTTP e HTTPS.

## Notas de implementação e pendências para a fatia 03

- `PROTOCOL_VERSION` continua 10 no runner e `hello.capabilities` não é enviado (fatia 03).
- O que o servidor precisa para fechar a fatia (`screen.started`, `evidence.upload`, filtro do marcador por
  espectador) está em `00-contratos.md` §4. O runner ainda não emite `screen.started` nem `evidence.upload`.
- A frase de system prompt do R10 e a pasta de evidência por tarefa dependem de dados do turno (fatia 03).
- Testes com Chromium real: `runner browser-install` e `BROWSER_E2E=1 go test ./runner`.
