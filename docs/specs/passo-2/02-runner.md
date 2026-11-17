# Fatia 02 — Protocolo v3 e runner com ferramentas e ponte MCP

**Dono:** back-end (GPT-6 Luna). **Depende de:** nada. **Branch:** `passo-2-02-runner`.

## Objetivo
Liberar as ferramentas do próprio Claude Code dentro da pasta do agente, ligar a ponte MCP (ferramentas
nativas e pedido de permissão vindos do servidor) e reportar cada ferramenta usada como evento.

## Fora de escopo
A decisão da política (é do servidor, fatia 03/04). Isolamento por usuário do SO.

## Requisitos
- **R1** Protocolo v3 (contratos §5 e §6) no JSON Schema, tipos TS e Go regenerados; paridade testada.
  `hello.protocolVersion = 3`.
- **R2** Argv do turno passa a ser:
  ```
  -p --input-format stream-json --output-format stream-json --verbose --include-partial-messages
  --tools Read,Edit,Write,Glob,Grep,Bash --permission-mode acceptEdits
  --mcp-config <arquivo> --strict-mcp-config --allowedTools mcp__yard
  --permission-prompt-tool mcp__yard__permission
  --append-system-prompt-file <arquivo> [--model …] [--resume …]
  ```
  `cwd` = pasta do agente. O arquivo `--mcp-config` (0600, temporário, removido ao fim) declara um servidor
  `yard` de stdio cujo comando é **o próprio binário do runner** com o subcomando `mcp` e variáveis
  `YARD_MCP_SOCKET` (caminho do socket) e `YARD_MCP_TOKEN` (token do turno). Confirme flags e nomes reais
  com `claude --help` e grave fixtures reais (como no passo 1).
- **R3** Subcomando `agents-yard-runner mcp`: servidor MCP por stdio (JSON-RPC 2.0, `initialize`,
  `tools/list`, `tools/call`) usando biblioteca Go madura de MCP se houver (ex.: `github.com/modelcontextprotocol/go-sdk`
  ou `github.com/mark3labs/mcp-go`), senão implementação mínima testada. Expõe:
  - a ferramenta `permission` (entrada `{ tool_name, input, tool_use_id? }`) → pergunta ao runner
    `kind:'permission'` e devolve, como texto, o JSON `{ behavior, updatedInput | message }`;
  - as ferramentas que o servidor listar (`kind:'list'`), cujas chamadas viram `kind:'call'`.
  Fala com o runner por um socket Unix local (`<RUNNER_HOME>/run/mcp-<turnId>.sock`, 0600) com o token
  do turno; token errado → erro. Não tem ferramentas próprias.
- **R4** O runner, para cada turno, abre esse socket, repassa cada pedido como frame `mcp.call`
  (`turnId`, `toolToken`, `workdir`) e devolve o `mcp.result`; fecha e remove o socket no fim do turno.
  Pedido sem resposta do servidor em 5 min → erro `timeout` para o CLI.
- **R5** Eventos: cada bloco `tool_use` do stream-json vira `event tool_call {toolUseId, name, input,
  origin}` (`origin: 'native'` se o nome começa com `mcp__yard__`, senão `'cli'`; a ferramenta `permission`
  NÃO gera evento); cada `tool_result` vira `event tool_result {toolUseId, ok, output}` (output truncado a
  16 KiB). Ordem preservada; deltas de texto continuam como antes.
- **R6** Nada muda no tratamento de erros do passo 1 (classificação, cancelamento, timeout, truncamento).

## Seams
- `runTurn` com binário falso de Claude que lê o `--mcp-config`, lança o subcomando MCP de verdade e
  executa um roteiro (chama `permission`, chama `tools/call`, emite `tool_use`/`tool_result`).
- Servidor WebSocket de teste respondendo `mcp.call`.

## Critérios de aceite
- **A1** Argv de R2 completo; `--mcp-config` aponta para arquivo 0600 com o servidor `yard` = binário do
  runner + `mcp`, removido ao fim do turno.
- **A2** Um pedido `permission` feito pelo CLI falso chega ao servidor de teste como `mcp.call kind:'permission'`
  com `workdir` e `toolToken` do turno, e a resposta volta ao CLI no formato do `--permission-prompt-tool`.
- **A3** `tools/list` devolve o que o servidor listou; `tools/call` vira `mcp.call kind:'call'` e o
  resultado volta.
- **A4** Token errado no socket MCP → erro, nada repassado ao servidor.
- **A5** `tool_use`/`tool_result` do stream-json viram eventos na ordem, com `origin` correto; a chamada de
  `permission` não gera evento.
- **A6** Fim do turno (normal, erro ou cancelamento) fecha e remove o socket e o arquivo de config.
- **A7** Servidor que não responde `mcp.call` em 5 min (relógio encurtado no teste) → erro para o CLI.
- **A8** Paridade Go↔TS dos frames v3.
- **A9** Fixtures reais: um turno do Claude Code real que usa Write na pasta do agente e um que chama a
  ferramenta de permissão (gravar o que for possível; documentar o que não for).

## Verificação
`cd runner && go build -o /dev/null ./... && go test ./... -race && go vet ./...`; na raiz `bun run lint`, `bun run test`.
