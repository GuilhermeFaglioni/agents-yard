# Fatia 02 — Protocolo v2 e runner com Claude Code

**Dono:** back-end (GPT-6 Luna). **Depende de:** nada. **Branch:** `passo-1-02-runner-claude`.

## Objetivo

Levar o protocolo à versão 2 (contratos §5 e §6) e fazer o runner Go executar turnos `brain.turn` com o
Claude Code na assinatura, devolvendo eventos e resultado.

## Fora de escopo

Lado servidor do protocolo (hub, fila): fatia 04. Isolamento por usuário, tarefas longas, ponte MCP,
ferramentas do agente, admissão por memória.

## Requisitos

- **R1** `packages/protocol/schema/frames.schema.json` descreve todos os frames do §6 e os tipos do §5
  (`BrainTurnWire`, `BrainEvent`, `BrainErrorCode`); remove o campo `version` da v1. Tipos TS regenerados
  e exportados de `@agents-yard/protocol`; tipos Go gerados (ou escritos à mão com teste de paridade).
- **R2** Reconexão com backoff exponencial (1 s dobrando até 60 s, jitter ±20%) quando a conexão falha
  ou cai; handshake refeito a cada conexão. `ping` a cada 20 s.
- **R3** O `hello` informa `executors.claude.available/version`, detectados com `<CLAUDE_BIN> --version`
  (`CLAUDE_BIN`, padrão `claude`).
- **R4** Ao receber `request` `brain.turn`, executa o binário **com argv, nunca via shell**:

  ```
  -p --input-format stream-json --output-format stream-json --verbose --include-partial-messages
  --tools "" --permission-prompts none --strict-mcp-config
  --append-system-prompt-file <arquivo>
  [--model <model>] [--resume <resumeSessionId>]
  ```

  No passo 1 o agente **não tem ferramentas** (`--tools ""`), nenhum MCP do usuário é carregado e nada
  fica esperando permissão. O arquivo de system prompt é criado 0600 num diretório temporário do runner e
  removido ao fim. O `prompt` entra pelo **stdin** como uma linha
  `{"type":"user","message":{"role":"user","content":[{"type":"text","text":<prompt>}]}}` seguida de `\n`,
  e o stdin é fechado depois.
- **R5** Diretório de trabalho: `<RUNNER_HOME>/agents/<handle>-<id8>/` (0700), com `id8` = primeiros 8
  caracteres de `agent.id` e `handle` validado contra `^[a-z0-9_]{2,32}$` (inválido → `result` erro
  `protocol`). O caminho final é verificado como filho de `<RUNNER_HOME>/agents/`. `RUNNER_HOME` padrão
  `~/.agents-yard-runner`.
- **R6** Tradução da saída stream-json em eventos:
  - linha `system`/`init` → `session` com o id de sessão;
  - `stream_event` com delta de texto → `text_delta`, agrupando em lotes de ~50 ms;
  - mensagens `assistant` completas **não** geram `text_delta` (o texto já veio pelos `stream_event`);
    servem só de conferência;
  - linha `result` final → `usage` (`source: 'plan'`, `costUsd: 0`, `partial: false`) e depois `result`
    `ok: true` com o texto do `result` e o `sessionId`.
  - aviso de limite do plano → `limit`.
    Os nomes exatos dos campos vêm da saída real do CLI 2.1.x: grave fixtures reais (anonimizadas) rodando
    o CLI uma vez, e teste contra elas.

### Campos observados no Claude Code 2.1.323

Execução real com `--tools "" --permission-prompts none --strict-mcp-config` confirmou: a sessão vem em
`session_id` (snake_case) nas linhas `system`/`stream_event`; o delta é
`stream_event.event.type == "content_block_delta"` com `event.delta.type == "text_delta"` e
`event.delta.text`; a resposta final é a linha `type == "result"`, com `result` textual, `session_id`,
`usage.input_tokens`, `usage.output_tokens`, `usage.cache_read_input_tokens` e
`usage.cache_creation_input_tokens`. Como o runner usa a assinatura (plano), o evento `usage` continua
com `source: "plan"` e `costUsd: 0`, independente de `total_cost_usd` informativo emitido pelo CLI. A
linha `assistant` contém texto completo e não deve ser emitida como delta.

- **R7** Classificação de falhas (`result ok: false`), conforme §5:
  binário ausente → `cli_missing`; não logado (detectado pela mensagem de erro/`result` de autenticação do
  CLI) → `cli_not_logged_in`; limite do plano → `plan_limit`; `--resume` de sessão inexistente →
  `session_lost`; processo morto ou saída ≠ 0 sem `result` → `crashed`; sem nenhuma saída por
  `TURN_IDLE_TIMEOUT` (padrão 10 min) → `timeout`; linha que não é JSON ou `result` malformado → `protocol`.
  A detecção usa as fixtures reais de R6; o que não for reconhecido → `unknown`.
- **R8** `cancel{id}` mata o **grupo de processos** do turno (SIGTERM, SIGKILL após 5 s) e responde
  `result ok:false code:'canceled' retryable:false`. Se o turno ainda está esperando a vez (R10), é
  removido da fila e responde igual, sem abrir processo.
- **R9** Frames com `type` ou `op` desconhecidos são ignorados sem resposta. Frames > 1 MiB são recusados.
  `result.text` é truncado em 512 KiB.
- **R10** Turnos da mesma `sessionKey` rodam um por vez, na ordem de chegada; de chaves diferentes, em paralelo.
- **R11** O token nunca é logado; o prompt e o system prompt também não.

## Seams

- **Executor de turno** `runTurn(ctx, turn, emit) → result`: testado com um binário falso
  (`CLAUDE_BIN` apontando para um programa de teste que reproduz fixtures stream-json gravadas e registra
  argv e stdin recebidos).
- **Cliente do protocolo**: testado contra um servidor WebSocket de teste em Go (`httptest`), com relógio
  e backoff injetáveis.

## Critérios de aceite

- **A1** Contra um servidor de teste, o runner envia `hello` v2 com `executors.claude` e aceita `welcome`.
- **A2** Se o servidor fecha o socket, o runner reconecta e refaz o handshake (backoff injetado).
- **A3** Um `brain.turn` com o binário falso produz, na ordem: `event session`, ≥1 `event text_delta`,
  `event usage` (`source: plan`), e `result ok:true` com o texto final e o `sessionId`; a concatenação dos
  deltas é igual ao texto final (sem duplicar o texto da mensagem `assistant`).
- **A4** O binário falso recebe o prompt pelo stdin no formato de R4 e **não** no argv; recebe as flags de
  R4; recebe `--resume <id>` só quando `resumeSessionId` não é nulo.
- **A5** O arquivo de system prompt existe com permissão 0600 durante o turno e é removido depois.
- **A6** `CLAUDE_BIN` inexistente → `cli_missing`, `retryable: false`.
- **A7** Fixture de "não logado" → `cli_not_logged_in`; fixture de limite → `plan_limit`; fixture de
  sessão inexistente → `session_lost`.
- **A8** Binário que sai com código 1 sem `result` → `crashed`, `retryable: true`.
- **A9** Binário que trava → após o timeout ocioso (encurtado no teste) → `timeout`.
- **A10** `cancel` durante um turno encerra o processo e seus filhos e responde `canceled`; `cancel` de um
  turno ainda na fila responde `canceled` sem abrir processo.
- **A11** Frame `{type:"request", op:"desconhecida"}` não gera resposta; o runner segue funcionando.
- **A12** Dois turnos da mesma `sessionKey` não se sobrepõem; de chaves diferentes, sobrepõem.
- **A13** `handle` inválido (ex.: `../x`) → `protocol`, nenhum diretório criado fora de `agents/`.
- **A14** Texto final maior que 512 KiB é truncado e o frame fica abaixo de 1 MiB.
- **A15** Paridade: os tipos Go e TS cobrem exatamente os frames e tipos do schema.

## Verificação

`go test ./...`, `go vet ./...`, testes do pacote protocol, `bun run typecheck`, `bun run lint`.
A gravação das fixtures reais (R6) roda o CLI de verdade uma vez; se o CLI não estiver logado nesta máquina,
relatar e gravar só as fixtures possíveis.
