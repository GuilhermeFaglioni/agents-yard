# Passo 15 · 04 — Assinatura do ChatGPT para os agentes

## Objetivo

O dono conecta a assinatura do ChatGPT em Configurações → **Modelos de IA** e escolhe quais agentes a usam. Esses
agentes rodam no **Codex**, instalado no computador do runner, com o mesmo controle de hoje: aprovações, modo ensaio,
pastas permitidas e passos visíveis na conversa.

## O que a prova mostrou (Codex 0.179.0, 26/12/2026)

- `approval_policy = "untrusted"` (perguntar antes de cada comando) foi removido. Com `on-request`, o que cabe no
  sandbox roda sem perguntar.
- Ganchos `PreToolUse` deixam a ferramenta rodar quando falham, expiram ou respondem errado. Não servem de trava.
- Com `shell_tool` e `unified_exec` desligados, uma chamada de comando nativa volta `unsupported call`.
- `apply_patch` continua na lista e sempre gera `item/fileChange/requestApproval`; recusado, nada é gravado.
- MCP com `default_tools_approval_mode = "prompt"` gera `mcpServer/elicitation/request`; recusado, não roda.
- `codex sandbox -P <perfil>` segura leitura, escrita e rede fora do perfil no macOS e no Linux (bubblewrap). Ele
  repassa o ambiente recebido: o runner precisa iniciá-lo com ambiente limpo. No macOS, `/tmp` fica gravável.
- `exec` (JavaScript) não tem arquivo nem rede; só chama as ferramentas oferecidas.

## Decisões

- **As ferramentas são nossas.** O Codex só pensa. As nativas de comando ficam desligadas e a ponte MCP `yard`
  oferece `Bash`, `Read`, `Write`, `Edit`, `Glob` e `Grep`, com os mesmos nomes e entradas do Claude Code. Cada
  chamada passa por `mcp.call` `kind: permission`; só com `behavior: allow` o runner executa. Erro, demora, resposta
  inválida ou cancelamento = não executa.
- **Execução no sandbox do Codex.** `Bash` e as ferramentas de arquivo rodam por `codex sandbox -P yard`, com o mesmo
  mapa de negação e escrita usado para o Claude Code, sem rede, com ambiente limpo e sem acesso ao `CODEX_HOME`.
  `dangerouslyDisableSandbox: true` só vale se o servidor devolver `true` no `updatedInput` aprovado.
- **Segunda barreira.** A sessão do Codex abre numa pasta vazia, com perfil sem escrita e sem rede. Todo pedido nativo
  (`commandExecution`, `fileChange`, `permissions`) é recusado, e pedido desconhecido também.
- **MCP de terceiro:** o schema do app-server 0.179.0 envia `mcpServer/elicitation/request` com servidor, thread e
  turno, mas sem nome ou argumentos da ferramenta. O Codex não carrega MCP de terceiro nesta fatia: sem a chamada
  completa, o runner não consegue pedir `permission` com `mcp__<servidor>__<ferramenta>` antes da execução. Reabrir
  quando o protocolo puder encaminhar nome e entrada; deixar o app-server executar diretamente ficaria fora do sandbox.
- `dangerouslyDisableSandbox` não remove o sandbox do Codex. Mesmo aprovado e devolvido em `updatedInput`, o runner
  mantém `codex sandbox -P yard`; o pedido de bypass falha fechado nesta fatia.
- **Login por código**, feito pelo próprio Codex no computador. O `auth.json` fica em
  `<RUNNER_HOME>/codex/<org>/<provedor>/`, modo 0700/0600, e **nunca** vai para o servidor nem para log. O servidor
  guarda só o estado, o plano e o e-mail mascarado. Um login vale para um computador.
- **Tipo `chatgpt_subscription`:** serve a agentes, não à decisão; sem chave, sem endereço, modelo opcional.
- **Sem login, o turno falha** com `provider_rejected`; nunca cai no login do Claude.
- **Protocolo v14**: `provider.id`, `executors.codex` e os quadros de login.
- **Anexos:** imagem vai embutida (`localImage` da cópia em `anexos/`); PDF vai só como arquivo.
- **Custo:** `source: plan`, custo zero. Limite do plano vira `plan_limit`.
- **Trocar de motor começa sessão nova**, regra que já vale entre provedores.
- **Versão fixa** do Codex em `deploy/codex-versao`, instalada pelo `aplicar.sh` como a do Claude Code.

## Fora de escopo

- Chave de API da OpenAI para agentes; subagentes e navegador nativos do Codex; camada de decisão pela assinatura;
  isolamento por usuário do sistema (GUI-15): com ele ligado, o turno falha fechado.

## Contratos

- `modelProviderWire`: `kind` ganha `chatgpt_subscription`; `id` obrigatório para esse tipo.
- `hello.executors.codex`: `{ available, version }`, opcional.
- Servidor → runner: `provider.login.start { id, orgId, providerId }`, `provider.login.cancel { id }`,
  `provider.logout { id, orgId, providerId }`, `provider.status { id, orgId, providerId }`.
- Runner → servidor: `provider.login.update { id, orgId, providerId, status, verificationUrl?, userCode?, email?,
  plan?, message? }`, com `status` `pending | connected | disconnected | failed`.

## Requisitos

- **R1** Protocolo v14 com os contratos acima; v13 recusado no `hello`.
- **R2** Runner: turno pelo `codex app-server`, com sessão nova e retomada, texto em partes, passos, uso, limite, erro,
  cancelamento e tempo limite equivalentes aos do Claude Code.
- **R3** Runner: ferramentas próprias atrás da permissão, no sandbox, falhando fechado.
- **R4** Runner: login, estado, saída e guarda da credencial.
- **R5** Servidor e banco: tipo novo, estado do login por computador, rotas do dono e eventos em tempo real.
- **R6** Engine: resolve o provedor, exige login no computador do turno e não embute PDF.
- **R7** Web: conectar com link e código, estado, reconectar, desconectar, escolha por agente.
- **R8** Implantação: Codex instalado na versão fixa.

## Critérios de aceite

- **A1** v13 é recusado; os quadros novos validam contra o schema nos dois lados. (R1)
- **A2** Turno novo e retomado devolvem texto, sessão, uso `plan` e passos com os nomes do Claude Code. (R2)
- **A3** Cancelar ou passar do tempo encerra o Codex e os comandos dele. (R2)
- **A4** `plan_limit`, `session_lost`, `provider_rejected`, `cli_missing` e `crashed` são classificados. (R2)
- **A5** Sem permissão, com erro ou com resposta inválida, nenhuma ferramenta executa; `updatedInput` é respeitado. (R3)
- **A6** Comando aprovado não lê outro agente, credencial, `CODEX_HOME` nem o ambiente do runner, não grava fora das
  pastas do turno e não usa a rede. (R3)
- **A7** Pedido nativo do Codex é recusado e o desconhecido também. (R3)
- **A8** Login mostra link e código, conclui, falha, expira e cancela; a credencial não aparece em quadro nem log. (R4)
- **A9** Dono conecta e desconecta; membro só vê o estado; outra organização não enxerga. (R5)
- **A10** Agente com a assinatura sem login falha com `provider_rejected`, sem chamar o Claude. (R6)
- **A11** Imagem embutida, PDF só como arquivo. (R2, R6)
- **A12** Tela cobre desconectado, aguardando, conectado, falhou, computador fora do ar e somente leitura. (R7)

## Pontos de teste

Go: `runTurnWithTimeout` com `codex app-server` falso, e o sandbox real quando o Codex estiver instalado. Engine:
`executeRun`. Servidor: rotas HTTP e hub. Web: tela renderizada.
