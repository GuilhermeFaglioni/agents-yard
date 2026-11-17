# Passo 2 — Contratos compartilhados

Estende `docs/specs/passo-1/00-contratos.md` (continua valendo onde não for alterado aqui). Mudança neste
arquivo vem **antes** do código e é avisada ao orquestrador.

## 1. Glossário (novos termos)

| Termo | Significado |
|---|---|
| Ferramenta (`tool`) | Algo que o cérebro chama. Duas origens: **do CLI** (Read, Edit, Write, Glob, Grep, Bash, executadas pelo próprio Claude Code na máquina) e **nativa** (nossas, expostas pela ponte MCP; no passo 2 só `ask_user`). |
| Ponte MCP | Servidor MCP por stdio (`agents-yard-runner mcp`) que o Claude Code lança; repassa `tools/list`, `tools/call` e o pedido de permissão ao runner por socket local, e o runner ao servidor. Não tem ferramentas próprias. |
| Pedido de permissão | Quando o Claude Code precisa de autorização para usar uma ferramenta do CLI, chama a ferramenta MCP `mcp__yard__permission`; a resposta vem do Tool Gateway. |
| Tool Gateway | Único lugar que decide uma chamada: ferramenta conhecida, esquema válido, política, aprovação. Fica no motor. |
| Aprovação | Pedido a uma pessoa para liberar uma ação exata, identificada por `action_hash`. |
| Pergunta | Cartão `ask_user` dirigido a quem iniciou a execução. |
| Pasta do agente | `<RUNNER_HOME>/agents/<handle>-<id8>/` (passo 1). Fronteira padrão de arquivos. |

## 2. Dados (mudanças)

### `agent_runs.status`
Passa a incluir `waiting_approval` e `waiting_input`:
`queued | running | waiting_approval | waiting_input | done | failed | canceled`.

### `agent_run_steps.kind`
Passa a incluir `tool_call | tool_result | approval | question` (além de `context | model_call | message | error`).
- `tool_call.data`: `{ toolUseId, name, origin: 'cli'|'native', input (truncado a 4.000 caracteres), decision?: 'allow'|'deny'|'ask' }`
- `tool_result.data`: `{ toolUseId, ok: boolean, output (truncado a 4.000 caracteres) }`
- `approval.data`: `{ approvalId, status }`; `question.data`: `{ questionId, status }`

### `approvals` (nova)
`id`, `org_id`, `run_id`, `agent_id`, `channel_id`, `tool_name`, `input` (jsonb), `action_hash` (texto),
`title` (texto curto para humanos), `detail` (texto), `status` (`pending|approved|denied|expired`),
`decided_by_member_id` (nulo), `decided_at` (nulo), `expires_at` (criação + 24 h), `executed_at` (nulo),
`created_at`. Índice `(run_id)`, `(status, expires_at)`.

### `agent_questions` (nova)
`id`, `org_id`, `run_id`, `agent_id`, `channel_id`, `asked_member_id` (quem iniciou a execução),
`question` (1–4000), `options` (jsonb, lista de textos, pode ser vazia), `status` (`pending|answered|expired`),
`answer` (nulo), `answered_by_member_id` (nulo), `answered_at` (nulo), `expires_at` (criação + 24 h), `created_at`.

## 3. Máquina de estados (mudanças)

```
running ──► waiting_approval ──► queued   (decisão: aprovada, negada ou expirada)
running ──► waiting_input    ──► queued   (resposta ou expiração)
```
- A ida a `waiting_*` acontece **no fim do turno** (o turno do CLI termina normalmente), numa transação
  com CAS a partir de `running`, que grava a mensagem do agente (se houver texto), os passos e o turno no
  transcript. Não há mensagem `done` nesse caso.
- A volta para `queued` acontece na transação da decisão/resposta (CAS a partir de `waiting_*`) e
  enfileira `agent_run.execute` com `jobKey = run:<id>:<attempt+1>` e **prioridade 0**. `attempts` não é
  incrementado por retomada (só por tentativa após erro); use um contador `resumes` no transcript.
- A retomada usa a **mesma sessão** (`brain_session_id` da própria execução) e o `prompt` do turno é o
  resultado: `"Aprovado: <título>. Pode executar agora."`, `"Negado por <pessoa>: <título>. Não execute;
  siga sem isso ou proponha alternativa."`, `"Pedido de aprovação expirou sem resposta: <título>."` ou
  `"Resposta de <pessoa> à sua pergunta: <resposta>"`.
- Uma execução com aprovação **e** pergunta pendentes só volta para `queued` quando nenhuma estiver pendente.
- `recoverStaleRuns` ignora `waiting_*` (não há heartbeat esperado).
- Um worker expira aprovações e perguntas pendentes vencidas a cada minuto e retoma a execução.

## 4. Política (Tool Gateway)

Avaliada **no servidor**, a partir do nome da ferramenta e da entrada; o runner informa a pasta do agente
(`workdir`) no pedido. Resultado: `allow | ask | deny` com uma **mensagem que diz o que fazer em vez**.

| Ferramenta | Regra |
|---|---|
| Read, Glob, Grep | `allow` se todos os caminhos resolvem dentro da pasta do agente; fora dela → `ask` |
| Edit, Write, NotebookEdit | `allow` dentro da pasta do agente; fora → `ask` |
| Bash | ver abaixo |
| qualquer outra do CLI (WebFetch, WebSearch, Task…) | `deny` no passo 2 ("não disponível nesta versão") |
| nativas | `ask_user`: `allow` (é ela que cria a pergunta) |

**Bash**, avaliado comando por comando (separar por `;`, `&&`, `||`, `|`, quebra de linha; heredoc conta
como o comando que o recebe):
- `deny` (fixo, com alternativa na mensagem): `git push` para `main`/`master`, qualquer `git push --force`
  /`-f`/`--force-with-lease`, `rm -rf /` e `rm -rf ~`, `sudo`, `mkfs`, `dd if=… of=/dev/…`, `shutdown`, `reboot`.
- `ask`: `git push` (outros ramos), `rm -r`/`rm -rf` com qualquer caminho fora da pasta do agente, `curl … | sh`
  e `wget … | sh` (qualquer pipe para `sh`/`bash`/`zsh`), `chmod`/`chown` fora da pasta, instaladores
  globais (`npm i -g`, `brew install`, `pip install` sem venv na pasta, `apt`, `cargo install`, `go install`),
  e qualquer `cd`/caminho absoluto para fora da pasta do agente em comando que escreve.
- `allow`: o resto (default-allow).

**Aprovação existente:** se já existe aprovação `approved` com o mesmo `action_hash` para a mesma execução e
ainda não executada, a decisão é `allow` e o gateway grava `executed_at` (uma vez só). `action_hash =
sha256(JSON canônico de { tool, input })`, chaves ordenadas.

## 5. Cérebro (mudanças em `BrainEvent`)

```ts
| { type: 'tool_call'; toolUseId: string; name: string; input: unknown; origin: 'cli' | 'native' }
| { type: 'tool_result'; toolUseId: string; ok: boolean; output: string }
```
- Emitidos pelo runner a partir do stream-json do Claude Code (blocos `tool_use` e `tool_result`), na ordem.
- `done` ganha campo opcional `waiting?: 'approval' | 'input'` — preenchido **pelo motor** (não pelo runner)
  quando, durante o turno, o gateway criou aprovação ou pergunta pendente.

## 6. Protocolo servidor ↔ runner (versão 3)

`PROTOCOL_VERSION = 3`. O servidor aceita 3 (e recusa 2 com 1008 — não há runners antigos em produção).

| Frame | Direção | Campos |
|---|---|---|
| `request` `brain.turn` | servidor → runner | igual ao v2 + `turn.toolToken` (string aleatória por turno) |
| `mcp.call` | runner → servidor | `id`, `turnId` (o `id` do `request` do turno), `toolToken`, `kind: 'list' \| 'call' \| 'permission'`, `name?`, `input?`, `workdir` |
| `mcp.result` | servidor → runner | `id`, `ok: true, result` \| `ok: false, error: { code, message }` |

- `kind: 'list'` → `result: { tools: [{ name, description, inputSchema }] }` (no passo 2: `ask_user`).
- `kind: 'call'` → `result: { content: string, isError: boolean }`.
- `kind: 'permission'` → `name` = ferramenta do CLI, `input` = entrada dela; `result: { behavior: 'allow',
  updatedInput } | { behavior: 'deny', message }` (formato do `--permission-prompt-tool` do Claude Code).
- O servidor só aceita `mcp.call` de um turno **em andamento naquele socket** com o `toolToken` daquele turno.
- `mcp.call` não conta para o limite de 1 MiB de forma diferente: mesmo limite de frame.

## 7. API HTTP (novas rotas)

Mesmas regras de autorização do passo 1 (org → canal). Mutações exigem Origin confiável e JSON.

| Método | Rota | Corpo | Resposta |
|---|---|---|---|
| POST | `/api/orgs/:orgId/approvals/:approvalId/decision` | `{ decision: 'approve' \| 'deny' }` | `200 { approval: ApprovalDTO }`; já decidida → `409 already_decided`; expirada → `409 expired` |
| POST | `/api/orgs/:orgId/questions/:questionId/answer` | `{ answer: string (1–4000) }` | `200 { question: QuestionDTO }`; já respondida → `409 already_answered` |

`GET …/messages` passa a devolver também `steps: StepDTO[]` (das execuções em `runs`, máx. 50 por execução),
`approvals: ApprovalDTO[]` e `questions: QuestionDTO[]` (pendentes ou decididas há < 24 h das execuções da página).

Quem decide aprovação: o dono da org (`members.role = 'owner'`) ou quem iniciou a execução. Quem responde
pergunta: qualquer membro do canal (no passo 2).

```ts
type StepDTO = { runId: string; seq: number; kind: 'tool_call' | 'tool_result'; name: string | null;
  summary: string; ok: boolean | null; createdAt: string };
type ApprovalDTO = { id: string; runId: string; agentId: string; channelId: string; title: string;
  detail: string; status: 'pending' | 'approved' | 'denied' | 'expired'; decidedBy: { id: string; name: string } | null;
  expiresAt: string; createdAt: string };
type QuestionDTO = { id: string; runId: string; agentId: string; channelId: string; question: string;
  options: string[]; status: 'pending' | 'answered' | 'expired'; answer: string | null;
  answeredBy: { id: string; name: string } | null; createdAt: string };
```
`summary` de um passo: para `tool_call`, uma linha legível (ex.: `Write notas.md`, `Bash: ls -la`), máx. 200
caracteres; para `tool_result`, a primeira linha da saída, máx. 200.

## 8. Tempo real (novos eventos)

| Evento | Campos |
|---|---|
| `run.step` | `step: StepDTO` (em memória no processo do turno, como `run.delta`) |
| `approval.updated` | `approval: ApprovalDTO` (via NOTIFY com referência, como `run.updated`) |
| `question.updated` | `question: QuestionDTO` (idem) |
