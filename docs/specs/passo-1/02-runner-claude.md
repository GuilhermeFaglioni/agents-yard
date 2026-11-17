# Fatia 02 — Protocolo v2 e runner com Claude Code

**Dono:** back-end (GPT-6 Luna). **Depende de:** nada. **Branch:** `passo-1/02-runner-claude`.

## Objetivo
Levar o protocolo à versão 2 (contratos §6) e fazer o runner Go executar turnos `brain.turn` com o
Claude Code na assinatura, devolvendo eventos e resultado.

## Fora de escopo
Lado servidor do protocolo (hub, fila): fatia 04. Isolamento por usuário, tarefas longas, ponte MCP,
admissão por memória.

## Requisitos
- **R1** `packages/protocol/schema/frames.schema.json` descreve todos os frames do §6; tipos TS
  regenerados; tipos Go gerados (ou escritos à mão com teste de paridade contra o schema).
- **R2** O runner reconecta com backoff exponencial (1 s dobrando até 60 s, com jitter) quando o socket cai
  ou falha a conexão; o handshake hello/welcome é refeito a cada conexão.
- **R3** O `hello` informa `executors.claude.available/version`, detectados rodando o binário do Claude
  (`CLAUDE_BIN`, padrão `claude`) com `--version`.
- **R4** Ao receber `request` `brain.turn`, o runner executa o binário com argv (nunca via shell):
  `-p --input-format stream-json --output-format stream-json --verbose`, `--append-system-prompt-file`
  (arquivo temporário 0600 com o `systemPrompt`, removido ao fim), `--model` se houver, e
  `--resume <resumeSessionId>` quando houver. O `prompt` entra pelo **stdin** como mensagem `user` em
  stream-json; stdin é fechado após o envio.
- **R5** Diretório de trabalho do turno: `<RUNNER_HOME>/agents/<handle>-<id8>/` (criado 0700). `RUNNER_HOME`
  padrão `~/.agents-yard-runner`.
- **R6** A saída stream-json do CLI é traduzida em `BrainEvent`s: id de sessão → `session`; texto do
  assistente → `text_delta` (agrupado em lotes de ~50 ms); uso do resultado final → `usage` com
  `source: 'plan'`, `costUsd: 0`; aviso de limite do plano → `limit`. O resultado final vira `result`
  `ok: true` com o texto e `sessionId`.
- **R7** Falhas viram `result` `ok: false` com códigos do §5: binário ausente → `cli_missing`
  (não retentável); não logado → `cli_not_logged_in` (não retentável); limite → `plan_limit`
  (retentável); processo morto ou saída não-zero sem resultado → `crashed` (retentável); sem saída por
  `TURN_IDLE_TIMEOUT` (padrão 10 min) → `timeout` (retentável); linha inválida → `protocol`.
- **R8** `cancel{id}` mata o grupo de processos do turno (SIGTERM, depois SIGKILL após 5 s) e responde
  `result` `ok: false`, `code: 'unknown'`, `message: 'canceled'`, `retryable: false`.
- **R9** Frames com `type` ou `op` desconhecidos são ignorados sem resposta. Frames > 1 MiB são recusados.
- **R10** Turnos de sessões diferentes rodam em paralelo; turnos da mesma `sessionKey` rodam um por vez,
  na ordem de chegada.
- **R11** O token nunca é logado.

## Seams
- **Executor de turno** (`runTurn(ctx, turn, emit) → result`): testado com um binário falso
  (`CLAUDE_BIN` apontando para um script de teste que emite stream-json gravado).
- **Cliente do protocolo**: testado contra um servidor WebSocket de teste em Go (`httptest`).

## Critérios de aceite
- **A1** Contra um servidor de teste, o runner envia `hello` v2 com `executors.claude` e aceita `welcome`.
- **A2** Se o servidor fecha o socket, o runner reconecta e refaz o handshake (teste com relógio/backoff injetado).
- **A3** Um `brain.turn` com o binário falso produz, na ordem: `event session`, ≥1 `event text_delta`,
  `event usage` (`source: plan`), e `result ok: true` com o texto final e o `sessionId`.
- **A4** O binário falso recebe o prompt pelo stdin e **não** no argv; recebe `--resume <id>` quando
  `resumeSessionId` vem preenchido e não recebe quando vem nulo.
- **A5** O arquivo de system prompt existe com permissão 0600 durante o turno e é removido depois.
- **A6** `CLAUDE_BIN` inexistente → `result ok: false` `cli_missing`, `retryable: false`.
- **A7** Binário falso que sai com código 1 sem resultado → `crashed`, `retryable: true`.
- **A8** Binário falso que trava → após o timeout ocioso (encurtado no teste) → `timeout`.
- **A9** `cancel` durante um turno encerra o processo (e filhos) e responde `canceled`.
- **A10** Frame `{type:"request", op:"desconhecida"}` não gera nenhuma resposta; o runner segue funcionando.
- **A11** Dois turnos da mesma `sessionKey` não se sobrepõem; de chaves diferentes, sobrepõem.
- **A12** Teste de paridade: os tipos Go e TS cobrem exatamente os frames do schema.

## Verificação
`go test ./...`, `go vet ./...`, `bun test` do pacote protocol, `bun run typecheck`, `bun run lint`.
