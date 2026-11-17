# Passo 1 — Contratos compartilhados

Fonte única dos contratos entre as fatias do passo 1. Toda fatia segue este arquivo; mudança aqui vem
**antes** do código e é avisada ao orquestrador.

## 1. Glossário

| Termo | Significado |
|---|---|
| Organização (`org`) | Tenant. Todo dado de tenant carrega `org_id`. |
| Membro | Pessoa (usuário do Better Auth) numa organização. |
| Canal | Lugar de conversa de uma organização. Pessoas e agentes são membros do canal. |
| Mensagem | Texto postado num canal por uma pessoa ou por um agente. Carrega `hop`. |
| Hop | Profundidade de conversa automática: 0 = pessoa; resposta de agente = hop da mensagem-gatilho + 1. |
| Agente | Identidade persistente: nome, `handle` (único na org), instruções, cérebro, máquina. |
| Menção | `@handle` no texto da mensagem que resolve para um agente membro do canal. |
| Execução (`run`) | Um trabalho de um agente disparado por uma mensagem. Linha em `agent_runs`. |
| Passo (`step`) | Registro numerado do que a execução fez. Linha em `agent_run_steps`. |
| Cérebro (`Brain`) | Quem pensa. No passo 1, só `claude_code` (Claude Code na assinatura, via runner). |
| Runner | Programa Go na máquina do agente, conectado ao servidor por WebSocket de saída. |
| Máquina | Registro de um runner pareado. No passo 1, uma só, autenticada por `RUNNER_TOKEN`. |
| Turno | Uma chamada ao cérebro dentro de uma execução. |
| Sessão do cérebro | Conversa persistente do Claude Code por (agente, canal), retomada com `--resume`. |

## 2. Modelo de dados (Postgres, Drizzle)

Todas as tabelas novas têm `org_id text not null references organizations(id)`, exceto onde dito.
IDs são `text` (UUID v7 gerado na aplicação). Datas `timestamptz`.

### `members`
`id`, `org_id`, `user_id → user.id`, `role` (`owner|member`), `created_at`. Único `(org_id, user_id)`.

### `channels`
`id`, `org_id`, `name` (minúsculas, `[a-z0-9-]`, 1–80), `created_at`. Único `(org_id, name)`.

### `channel_members`
`channel_id`, `org_id`, `member_id` (nulo) ou `agent_id` (nulo) — exatamente um preenchido.
Únicos `(channel_id, member_id)` e `(channel_id, agent_id)`.

### `agents`
`id`, `org_id`, `name`, `handle` (minúsculas, `[a-z0-9_]`, 2–32, único por org), `instructions` (texto),
`brain` (`claude_code`), `model` (texto, nulo = padrão do CLI), `machine_id` (nulo), `avatar` (jsonb, nulo),
`created_at`.

### `machines`
`id`, `org_id`, `name`, `token_hash` (SHA-256 hex), `online` (bool), `protocol_version` (int),
`last_seen_at`, `created_at`.

### `messages`
`id`, `org_id`, `channel_id`, `author_kind` (`member|agent|system`), `author_member_id` (nulo),
`author_agent_id` (nulo), `body` (texto, 1–20000), `hop` (int, ≥ 0), `run_id` (nulo: a execução que a
produziu), `created_at`. Índice `(channel_id, created_at)`.

### `agent_runs`
`id`, `org_id`, `agent_id`, `channel_id`, `trigger_message_id`, `status`, `hop`, `attempts` (int),
`transcript` (jsonb, ver §4), `brain_session_id` (nulo), `error_code` (nulo), `error_message` (nulo),
`heartbeat_at` (nulo), `started_at` (nulo), `finished_at` (nulo), `created_at`.
**Único `(trigger_message_id, agent_id)`.**

`status ∈ queued | running | done | failed | canceled`.

### `agent_run_steps`
`id`, `org_id`, `run_id`, `seq` (int), `kind`, `data` (jsonb), `created_at`. **Único `(run_id, seq)`.**

`kind ∈ context | model_call | message | error`.

### `usage_records`
`id`, `org_id`, `agent_id` (nulo), `run_id` (nulo), `kind` (`agent`), `source` (`plan|api`), `model`,
`input_tokens`, `output_tokens`, `cache_read_tokens`, `cache_write_tokens`, `cost_usd` (numeric,
0 para `plan`), `partial` (bool), `created_at`.

## 3. Máquina de estados da execução

```
queued ──► running ──► done
   │          │
   │          ├──► failed      (erro permanente, ou esgotou tentativas)
   │          └──► queued      (erro transitório, attempts < MAX_ATTEMPTS = 4)
   └──► canceled
running ──► canceled
```

- Toda transição é compare-and-set: `UPDATE agent_runs SET status = :to … WHERE id = :id AND status = :from`.
  Zero linhas afetadas = transição inválida = erro `InvalidTransition`, nada é escrito.
- `queued → running` incrementa `attempts`, grava `started_at` (só na primeira vez) e `heartbeat_at`.
- Terminais (`done`, `failed`, `canceled`) gravam `finished_at` e nunca mudam.
- `done` só acontece na mesma transação que grava a mensagem de resposta e o passo `message`.

## 4. Transcript

`agent_runs.transcript` é JSON somente-anexar:
```ts
type Transcript = {
  version: 1;
  turns: Array<{
    attempt: number;
    prompt: string;            // o que foi enviado ao cérebro
    events: BrainEvent[];      // tudo que voltou, na ordem
    endedAt: string;           // ISO
  }>;
};
```
Nunca se reescreve um turno anterior; uma nova tentativa anexa um turno novo.

## 5. Interface `Brain` (pacote `@agents-yard/engine`)

```ts
export interface Brain {
  readonly kind: 'claude_code';
  run(turn: BrainTurn, signal: AbortSignal): AsyncIterable<BrainEvent>;
}

export type BrainTurn = {
  runId: string;
  orgId: string;
  agent: { id: string; handle: string; name: string; instructions: string; model: string | null };
  sessionKey: string;          // `${agentId}:${channelId}`
  resumeSessionId: string | null;
  systemPrompt: string;        // contexto montado pelo motor
  prompt: string;              // a mensagem do turno
};

export type BrainEvent =
  | { type: 'session'; sessionId: string }
  | { type: 'text_delta'; text: string }
  | { type: 'usage'; source: 'plan' | 'api'; model: string; inputTokens: number; outputTokens: number;
      cacheReadTokens: number; cacheWriteTokens: number; costUsd: number }
  | { type: 'limit'; resetsAt: string | null }
  | { type: 'done'; text: string }
  | { type: 'error'; code: BrainErrorCode; message: string; retryable: boolean };

export type BrainErrorCode =
  | 'machine_offline' | 'cli_missing' | 'cli_not_logged_in' | 'plan_limit'
  | 'timeout' | 'crashed' | 'protocol' | 'empty_reply' | 'unknown';
```

Regras: um cérebro **nunca** toca o banco. Todo stream termina com exatamente um `done` ou um `error`.
`done.text` vazio é tratado pelo motor como `error` `empty_reply` (permanente).

## 6. Protocolo servidor ↔ runner (versão 2)

JSON sobre WebSocket, um frame por mensagem de texto. `PROTOCOL_VERSION = 2`. Fonte da verdade:
`packages/protocol/schema/frames.schema.json`; tipos TS e Go gerados.

| Frame | Direção | Campos |
|---|---|---|
| `hello` | runner → servidor | `token`, `protocolVersion`, `os`, `arch`, `runnerVersion`, `executors: { claude: { available: bool, version: string\|null } }` |
| `welcome` | servidor → runner | `protocolVersion`, `machineId` |
| `ping` / `pong` | ambos | `ts` |
| `request` | servidor → runner | `id`, `op: "brain.turn"`, `turn: BrainTurnWire` |
| `event` | runner → servidor | `id`, `event: BrainEvent` (exceto `done`/`error`) |
| `result` | runner → servidor | `id`, `ok: true, text, sessionId` \| `ok: false, error: { code, message, retryable }` |
| `cancel` | servidor → runner | `id` |

`BrainTurnWire` = `BrainTurn` sem `orgId`. Regras:
- O runner **ignora sem responder** `op` que não conhece e qualquer frame com `type` desconhecido.
- O servidor só envia `brain.turn` a runner com `protocolVersion ≥ 2`.
- Hello inválido ou ausente em 10 s fecha o socket (1008).
- Frame maior que 1 MiB fecha o socket (1009).
- `cancel` de um `id` desconhecido é ignorado.

## 7. API HTTP (servidor)

Base `/api`. Autenticação por sessão do Better Auth (cookie). Erros: `{ error: { code, message } }`.
Toda rota de org verifica que o usuário é membro (`403 not_member`).

| Método | Rota | Resposta |
|---|---|---|
| GET | `/api/me` | `{ user: {id,name,email}, orgs: [{id,name,slug}] }` |
| GET | `/api/orgs/:orgId/channels` | `{ channels: [{id,name}] }` (só canais onde o usuário é membro) |
| GET | `/api/orgs/:orgId/channels/:channelId/members` | `{ members: [{kind:'member',id,name}], agents: [{id,name,handle,avatar}] }` |
| GET | `/api/orgs/:orgId/channels/:channelId/messages?before=<id>&limit=50` | `{ messages: MessageDTO[] }` em ordem cronológica |
| POST | `/api/orgs/:orgId/channels/:channelId/messages` `{ body }` | `201 { message: MessageDTO, runs: [{id, agentId, status}] }` |

```ts
type MessageDTO = {
  id: string; channelId: string; body: string; hop: number; createdAt: string;
  author: { kind: 'member'; id: string; name: string }
        | { kind: 'agent'; id: string; name: string; handle: string; avatar: unknown | null }
        | { kind: 'system' };
  runId: string | null;
};
```

## 8. Tempo real (navegador)

WebSocket `/api/ws?orgId=…`, autenticado pelo cookie de sessão (sem sessão ou sem ser membro: fecha 1008).
Servidor → cliente, um JSON por frame:

| Evento | Campos |
|---|---|
| `message.created` | `message: MessageDTO` |
| `run.updated` | `run: { id, agentId, channelId, status, errorCode \| null }` |
| `run.delta` | `runId`, `channelId`, `text` (pedaço do texto em geração) |

O cliente só recebe eventos de canais dos quais é membro. Eventos chegam após o commit da transação.
