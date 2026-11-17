# Fatia 02 — Protocolo v3 e runner com ferramentas e ponte MCP

**Dono:** back-end (GPT-6 Luna). **Depende de:** nada. **Branch:** `passo-2-02-runner`.

## Objetivo

Liberar as ferramentas do próprio Claude Code dentro da pasta do agente, ligar a ponte MCP (HTTP local por
turno) e reportar cada ferramenta usada como evento (contratos §5, §6).

## Fora de escopo

A decisão da política (servidor). Isolamento por usuário do SO.

## Requisitos

- **R1** Protocolo v3 no JSON Schema, tipos TS e Go regenerados; paridade testada; `hello.protocolVersion = 3`.
  `done.waiting` NÃO entra no fio (é só do motor).
- **R2** Argv do turno:

  ```
  -p --input-format stream-json --output-format stream-json --verbose --include-partial-messages
  --setting-sources "" --disable-slash-commands --no-chrome
  --tools Read,Edit,Write,Glob,Grep,Bash --permission-mode acceptEdits
  --permission-prompts host
  --mcp-config <arquivo> --strict-mcp-config --allowedTools mcp__yard
  --permission-prompt-tool mcp__yard__permission
  --settings <arquivo-sandbox> --append-system-prompt-file <arquivo> [--model …] [--resume …]
  ```

  O arquivo de `--settings` (0600, removido no fim) liga o **sandbox do Bash** exatamente como no contratos
  §4 (Bash, item 1), com `~` e `<RUNNER_HOME>` expandidos para caminhos absolutos.

  `cwd` = pasta do agente. Confirme cada flag com `claude --help` (2.1.x) e registre na spec o que mudar.
  Claude Code 2.1.323 confirma as flags acima em `claude --help`. A spec foi ajustada para incluir
  `--permission-prompts host`, pois `none` nega os prompts que precisam da ponte.
  Fixtures reais anonimizadas de 2.1.323 foram gravadas em `runner/testdata/claude-2.1.323-{write,bash-permission,ask-user}.jsonl`; o pedido MCP de permission e a resposta local ficam em `claude-2.1.323-bash-permission-mcp.jsonl`.
- **R3** **Ponte MCP HTTP no próprio processo do runner**, uma por turno: `net.Listen("tcp", "127.0.0.1:0")`,
  servidor MCP Streamable HTTP mínimo (JSON-RPC 2.0: `initialize`, `notifications/initialized`,
  `tools/list`, `tools/call`, e responder `server/discover` se o CLI mandar) — implementação Go própria e
  pequena, sem dependência externa, testada. Exige `Authorization: Bearer <segredo local>` (aleatório por
  turno, diferente do `toolToken`, comparado em tempo constante). O `--mcp-config` (0600, temporário,
  removido no fim) declara `{"mcpServers":{"yard":{"type":"http","url":"http://127.0.0.1:<porta>/mcp",
  "headers":{"Authorization":"Bearer <segredo>"}}}}`.
- **R4** Ferramentas expostas: `permission` (entrada `{ tool_name, input, tool_use_id? }` → frame
  `mcp.call kind:'permission'` → devolve como texto o JSON `{behavior, updatedInput|message}`) e as que o
  servidor listar (`kind:'list'`; chamadas → `kind:'call'`). Cada frame leva `turnId`, `toolToken`,
  `workdir` e `home` (home do usuário do runner, para `~` e credenciais). Sem resposta do servidor em 5 min (relógio injetável) → erro para o CLI. Socket do servidor
  caiu → erro imediato para o CLI.
- **R5** Eventos (contratos §5): `tool_call` a partir de `tool_use` nas linhas `type:"assistant"` (as
  parciais de `stream_event` com `input: {}` são ignoradas para ferramentas); `tool_result` a partir das
  linhas `type:"user"` (string ou lista de blocos; `ok = !is_error`; output ≤ 16 KiB); `origin:'native'`
  se o nome começa com `mcp__yard__`; `mcp__yard__permission` não gera evento. Ordem preservada.
- **R6** Tratamento de erros, cancelamento, timeout e truncamento do passo 1 continuam valendo; o servidor
  HTTP do turno fecha em qualquer fim de turno.

## Seams

`runTurn` com binário falso de Claude que lê o `--mcp-config` e faz chamadas HTTP de verdade à ponte
(permission, tools/list, tools/call) e emite `tool_use`/`tool_result` em linhas assistant/user; servidor
WebSocket de teste respondendo `mcp.call`.

## Critérios de aceite

- **A1** Argv de R2 completo; `--mcp-config` 0600 com `type:"http"`, URL em 127.0.0.1 e header Bearer;
  removido no fim.
- **A2** `permission` do CLI falso → `mcp.call kind:'permission'` com `workdir` e `toolToken`; resposta volta
  no formato do `--permission-prompt-tool`.
- **A3** `tools/list` e `tools/call` repassados e respondidos.
- **A4** Requisição à ponte sem Bearer ou com Bearer errado → 401, nada repassado.
- **A5** `tool_use` (assistant) e `tool_result` (user, string e lista) viram eventos na ordem, com `origin`
  correto; permission não gera evento; parcial com `input:{}` ignorado.
- **A6** Qualquer fim de turno fecha a ponte (porta deixa de aceitar) e remove o arquivo de config.
- **A7** `mcp.call` sem resposta em 5 min (encurtado) → erro para o CLI; socket caído → erro imediato.
- **A8** Paridade Go↔TS dos frames v3.
- **A9** Fixtures reais (Claude Code 2.1.x): turno que usa Write na pasta; turno com Bash que passa pelo
  permission; turno com `ask_user` pela ponte. Documentar o que não for possível gravar.
- **A10** `toolToken` não aparece no argv nem no ambiente do processo do CLI (teste lê o argv/env do binário falso).

## Verificação

`cd runner && go build -o /dev/null ./... && go test ./... -race && go vet ./...`; na raiz `bun run lint`, `bun run test`.
