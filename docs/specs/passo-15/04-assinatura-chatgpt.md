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
- **Segunda barreira.** A sessão do Codex abre numa pasta vazia, com perfil sem escrita e sem rede. Todo pedido nativo
  (`commandExecution`, `fileChange`, `permissions`) é recusado, e pedido desconhecido também.
- **Ferramentas do Yard:** a mesma ponte repassa as ferramentas do gateway (`mcp.call` `list` e `call`): mensagens,
  perguntas, memória, tarefas, navegador e desktop. Sem elas o agente não trabalha no Yard.
- **MCP de terceiro:** o Codex não o carrega, porque a pergunta dele vem sem nome nem argumentos da ferramenta. O
  próprio runner conecta no servidor MCP e oferece as ferramentas como `mcp__<servidor>__<ferramenta>` na ponte. Toda
  chamada passa por `permission` com nome e entrada completos; só servidor confiável dispensa, como no Claude Code. A
  confirmação que o servidor pedir segue o caminho da spec 07. As chaves do conector só vão para a origem cadastrada;
  redirecionamento para outra é recusado. O conector local, que só o dono cadastra, abre com a conversa, como no Claude
  Code, e recebe só o ambiente básico e as próprias chaves. Nos dois motores ele abre em `/`: o `npx` prefere pacotes da
  pasta em que roda e das de cima, e o agente poderia deixar um ali.
  Por isso, caminho relativo no comando ou nos argumentos deixa de valer: o cadastro precisa do caminho completo.
- **CLIs conectados não funcionam neste motor**, porque o comando roda sem rede: a engine não os oferece e avisa o
  agente.
- **Agentes em paralelo:** nada do turno fica na configuração compartilhada da conta. O sandbox usa um perfil por turno
  (`-p turn-<id>`) e a conversa recebe a configuração em `thread/start`. Só login, estado e saída são exclusivos.
- **Tempo limite por inatividade**, como no Claude Code: cada notificação ou ferramenta reinicia a contagem.
- `dangerouslyDisableSandbox` não remove o sandbox do Codex. Mesmo aprovado e devolvido em `updatedInput`, o runner
  mantém `codex sandbox -P yard`; o pedido de bypass falha fechado nesta fatia.
- **Login por código**, feito pelo próprio Codex no computador. O `auth.json` fica em
  `<RUNNER_HOME>/codex/<org>/<provedor>/`, modo 0700/0600, e **nunca** vai para o servidor nem para log. O servidor
  guarda só o estado, o plano e o e-mail mascarado. Um login vale para um computador.
- **Tipo `chatgpt_subscription`:** serve a agentes, não à decisão; sem chave, sem endereço, modelo opcional.
- **Sem login, o turno falha** com `provider_rejected`; nunca cai no login do Claude.
- **Protocolo v14**: `provider.id`, `executors.codex` e os quadros de login.
- **Anexos:** imagem vai embutida (`localImage` de uma cópia privada do turno, fora do alcance do agente); PDF vai só como arquivo.
- **Custo:** `source: plan`, custo zero. Limite do plano vira `plan_limit`.
- **Trocar de motor começa sessão nova**, regra que já vale entre provedores.
- **Versão fixa** do Codex em `deploy/codex-versao`, instalada pelo `aplicar.sh`. É opcional: se a
  instalação falhar, a versão nova entra sem ele e avisa.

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

### API e dados

- Tabela `model_provider_logins`: `provider_id` + `machine_id` (chave), `org_id`, `status` (`connected | disconnected |
  failed`), `email`, `plan`, `message`, `updated_at`; apagada com o provedor, o computador ou a organização. O código em
  andamento só vive na memória do servidor.
- `ModelProviderDTO.logins`: só para `chatgpt_subscription`, uma entrada por computador da organização:
  `{ machineId, machineName, online, codex, status: 'disconnected' | 'pending' | 'connected' | 'failed', email, plan,
  message, code? }`. `codex` diz se o Codex está instalado. `code: { url, userCode, expiresAt }` só vai para o dono.
- `POST   /api/orgs/:orgId/model-providers/:id/logins/:machineId` inicia e responde `{ login }`; repetir durante a espera
  devolve o mesmo. Erros: `409 machine_offline`, `409 codex_missing`.
- `DELETE /api/orgs/:orgId/model-providers/:id/logins/:machineId/pending` cancela; `DELETE …/logins/:machineId` desconecta
  (`409 machine_offline` se fora do ar).
- Evento `models.updated { orgId }`, sem código nem e-mail: a tela busca de novo.
- Espera máxima do login: 15 minutos. Ao reconectar o runner, o servidor pede `provider.status` de cada provedor deste
  tipo e atualiza a tabela.
- Apagar o provedor desconecta antes os computadores no ar; com algum conectado e fora do ar, `409 machine_offline`.
  Com o computador no ar, desconectar e apagar sempre pedem a saída ao runner, mesmo se o estado gravado for outro ou
  não existir. Sem o Codex disponível só bloqueia se o estado for `connected`.
- `message` é um código: `codex_missing`, `code_expired`, `start_failed`, `credential_failed`, `account_unavailable`,
  `timeout`. A tela traduz.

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

- **A13** O agente vê e chama as ferramentas do Yard e as dos conectores; conector sem permissão não é chamado; conector
  confiável é chamado direto; a confirmação pedida pelo conector chega ao cartão. (R3)
- **A14** Dois agentes da mesma assinatura rodam ao mesmo tempo, cada um com suas pastas. (R2)
- **A15** Turno ativo por mais tempo que o limite de inatividade não é interrompido. (R2)
- **A16** CLIs conectados não são oferecidos, e o agente recebe o aviso. (R6)

## Pontos de teste

Go: `runTurnWithTimeout` com `codex app-server` falso, e o sandbox real quando o Codex estiver instalado. Engine:
`executeRun`. Servidor: rotas HTTP e hub. Web: tela renderizada.
