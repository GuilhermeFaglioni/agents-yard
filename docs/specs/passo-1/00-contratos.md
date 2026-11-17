# Passo 1 — Contratos compartilhados

Fonte única dos contratos entre as fatias do passo 1. Toda fatia segue este arquivo; mudança aqui vem
**antes** do código e é avisada ao orquestrador.

## 1. Glossário

| Termo               | Significado                                                                                        |
| ------------------- | -------------------------------------------------------------------------------------------------- |
| Organização (`org`) | Tenant. Todo dado de tenant carrega `org_id`.                                                      |
| Membro              | Pessoa (usuário do Better Auth) numa organização.                                                  |
| Canal               | Lugar de conversa de uma organização. Pessoas e agentes são membros do canal.                      |
| Mensagem            | Texto postado num canal por uma pessoa, um agente ou o sistema. Carrega `hop`.                     |
| Hop                 | Profundidade de conversa automática: 0 = pessoa; resposta de agente = hop da mensagem-gatilho + 1. |
| Agente              | Identidade persistente: nome, `handle` (único na org), instruções, cérebro, máquina.               |
| Menção              | `@handle` no texto da mensagem que resolve para um agente membro do canal.                         |
| Execução (`run`)    | Um trabalho de um agente disparado por uma mensagem. Linha em `agent_runs`.                        |
| Passo (`step`)      | Registro numerado do que a execução fez. Linha em `agent_run_steps`.                               |
| Cérebro (`Brain`)   | Quem pensa. No passo 1, só `claude_code` (Claude Code na assinatura, via runner).                  |
| Runner              | Programa Go na máquina do agente, conectado ao servidor por WebSocket de saída.                    |
| Máquina             | Registro de um runner pareado. No passo 1, uma só, autenticada por token.                          |
| Turno               | Uma chamada ao cérebro dentro de uma execução (uma por tentativa).                                 |
| Sessão do cérebro   | Conversa persistente do Claude Code por (agente, canal), retomada com `--resume`.                  |

## 2. Modelo de dados (Postgres, Drizzle)

Todas as tabelas novas têm `org_id text not null references organizations(id)`. IDs são `text`
(UUID v7 gerado na aplicação). Datas `timestamptz`.

### `members`

`id`, `org_id`, `user_id → user.id`, `role` (`owner|member`), `created_at`. Único `(org_id, user_id)`.

### `channels`

`id`, `org_id`, `name` (`^[a-z0-9-]{1,80}$`), `created_at`. Único `(org_id, name)`.

### `channel_members`

`id` (PK), `org_id`, `channel_id`, `member_id` (nulo), `agent_id` (nulo), `created_at`.
Check: exatamente um entre `member_id` e `agent_id`. Únicos `(channel_id, member_id)` e `(channel_id, agent_id)`.

### `agents`

`id`, `org_id`, `name` (1–80), `handle` (`^[a-z0-9_]{2,32}$`, único por org), `instructions` (texto),
`brain` (`claude_code`), `model` (texto, nulo = padrão do CLI), `machine_id` (nulo → `machines.id`),
`avatar` (jsonb, nulo), `created_at`.

### `machines`

`id`, `org_id`, `name`, `token_hash` (SHA-256 hex, **único**), `online` (bool), `protocol_version` (int, nulo),
`last_seen_at` (nulo), `created_at`.

### `messages`

`id`, `org_id`, `channel_id`, `author_kind` (`member|agent|system`), `author_member_id` (nulo),
`author_agent_id` (nulo), `client_id` (nulo, texto ≤ 64: correlação da mensagem otimista do navegador),
`body` (texto, 1–20000, não só espaços), `hop` (int ≥ 0), `run_id` (nulo), `created_at`.
Check condicional ao autor: `member` ⇒ só `author_member_id`; `agent` ⇒ só `author_agent_id`;
`system` ⇒ ambos nulos. Índice `(channel_id, created_at, id)`. Único `(channel_id, client_id)` quando `client_id` não é nulo.

### `agent_runs`

`id`, `org_id`, `agent_id`, `channel_id`, `trigger_message_id`, `status`, `hop`, `attempts` (int, 0),
`transcript` (jsonb, ver §4), `brain_session_id` (nulo), `error_code` (nulo), `error_message` (nulo),
`heartbeat_at` (nulo), `started_at` (nulo), `finished_at` (nulo), `created_at`.
**Único `(trigger_message_id, agent_id)`.** `status ∈ queued | running | done | failed | canceled`.

### `agent_run_steps`

`id`, `org_id`, `run_id`, `seq` (int ≥ 1), `kind`, `data` (jsonb), `created_at`. **Único `(run_id, seq)`.**
`kind ∈ context | model_call | message | error`.

### `usage_records`

`id`, `org_id`, `agent_id` (nulo), `run_id` (nulo), `kind` (`agent`), `source` (`plan|api`), `model`,
`input_tokens`, `output_tokens`, `cache_read_tokens`, `cache_write_tokens`, `cost_usd` (numeric,
0 para `plan`), `partial` (bool), `created_at`.

## 3. Máquina de estados da execução

```
queued ──► running ──► done
   │          ├──► failed      (erro permanente, ou esgotou tentativas)
   │          ├──► queued      (erro retentável, attempts < MAX_ATTEMPTS = 4)
   │          └──► canceled
   └──► canceled
```

- Toda transição é compare-and-set: `UPDATE agent_runs SET status = :to … WHERE id = :id AND status = :from`.
  Zero linhas = transição inválida (`InvalidTransition`).
- **O CAS vem primeiro.** Toda escrita ligada a uma transição (mensagem de resposta, passos, uso) acontece
  na **mesma transação** do CAS; se o CAS afeta zero linhas, a transação inteira é desfeita.
- `queued → running` incrementa `attempts`, grava `started_at` (só na primeira vez) e `heartbeat_at`.
- Terminais (`done`, `failed`, `canceled`) gravam `finished_at` e nunca mudam.
- `seq` do próximo passo = `COALESCE(MAX(seq), 0) + 1` da execução, calculado dentro da transação.
- **Toda transição publica `run.updated`** (§8) depois do commit.

### Códigos de erro da execução

`RunErrorCode = BrainErrorCode | 'stale'` (§5). `stale` = execução `running` sem heartbeat além do limite.

## 4. Transcript

`agent_runs.transcript` é JSON somente-anexar:

```ts
type Transcript = {
  version: 1;
  turns: Array<{
    attempt: number;
    prompt: string;
    events: BrainEvent[];
    endedAt: string /* ISO */;
  }>;
};
```
`events` guarda todos os eventos **exceto** `text_delta` (substituídos pelo texto final em `done`).
Nunca se reescreve um turno anterior; uma nova tentativa anexa um turno novo.

## 5. Cérebro

Tipos de fio (`BrainTurnWire`, `BrainEvent`, `BrainErrorCode`) vivem em **`@agents-yard/protocol`**
(gerados do JSON Schema); `@agents-yard/engine` os reexporta e define a interface `Brain`.

```ts
// @agents-yard/engine
export interface Brain {
  readonly kind: 'claude_code';
  run(turn: BrainTurn, signal: AbortSignal): AsyncIterable<BrainEvent>;
}
export type BrainTurn = BrainTurnWire & { orgId: string };

// @agents-yard/protocol
export type BrainTurnWire = {
  runId: string;
  agent: { id: string; handle: string; name: string; model: string | null };
  sessionKey: string; // `${agentId}:${channelId}`
  resumeSessionId: string | null;
  systemPrompt: string; // ESTÁVEL por agente: identidade + instruções. Nada que mude por turno.
  prompt: string; // o turno: contexto do canal + mensagem-gatilho (ver fatia 03 R3)
};

export type BrainEvent =
  | { type: 'session'; sessionId: string }
  | { type: 'text_delta'; text: string }
  | {
      type: 'usage';
      source: 'plan' | 'api';
      model: string;
      inputTokens: number;
      outputTokens: number;
      cacheReadTokens: number;
      cacheWriteTokens: number;
      costUsd: number;
      partial: boolean;
    }
  | { type: 'limit'; resetsAt: string | null }
  | { type: 'done'; text: string; sessionId: string | null }
  | {
      type: 'error';
      code: BrainErrorCode;
      message: string;
      retryable: boolean;
    };

export type BrainErrorCode =
  | 'machine_offline' // retentável
  | 'cli_missing' // permanente
  | 'cli_not_logged_in' // permanente
  | 'plan_limit' // retentável
  | 'session_lost' // retentável; o motor retenta SEM resumeSessionId
  | 'timeout' // retentável
  | 'crashed' // retentável
  | 'canceled' // permanente
  | 'protocol' // permanente
  | 'empty_reply' // permanente
  | 'unknown'; // permanente
```

Regras: um cérebro **nunca** toca o banco. Todo stream termina com exatamente um `done` ou um `error`;
stream que acaba sem nenhum dos dois é tratado pelo motor como `error crashed` retentável.
`done.text` vazio (após `trim`) é `error empty_reply`.

## 6. Protocolo servidor ↔ runner (versão 2)

JSON sobre WebSocket, um frame por mensagem de texto. `PROTOCOL_VERSION = 2`. Fonte da verdade:
`packages/protocol/schema/frames.schema.json`; tipos TS e Go gerados. O campo `version` da v1 **deixa de
existir**; frames v1 não são aceitos.

| Frame           | Direção           | Campos                                                                                                                              |
| --------------- | ----------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `hello`         | runner → servidor | `token`, `protocolVersion`, `os`, `arch`, `runnerVersion`, `executors: { claude: { available: boolean, version: string \| null } }` |
| `welcome`       | servidor → runner | `protocolVersion`, `machineId`                                                                                                      |
| `ping` / `pong` | ambos             | `ts` (número, epoch ms)                                                                                                             |
| `request`       | servidor → runner | `id`, `op: "brain.turn"`, `turn: BrainTurnWire`                                                                                     |
| `event`         | runner → servidor | `id`, `event: BrainEvent` (só `session`, `text_delta`, `usage`, `limit`)                                                            |
| `result`        | runner → servidor | `id`, `ok: true, text, sessionId: string \| null` \| `ok: false, error: { code, message, retryable }`                               |
| `cancel`        | servidor → runner | `id`                                                                                                                                |

Regras:

- O runner **ignora sem responder** `op` e `type` desconhecidos.
- O servidor só envia `brain.turn` a runner com `protocolVersion ≥ 2`.
- Hello inválido ou ausente em 10 s fecha o socket (1008).
- Frame maior que 1 MiB fecha o socket (1009). O runner trunca `result.text` em 512 KiB (marcando
  `…[truncado]`) para nunca exceder.
- O runner manda `ping` a cada 20 s; o servidor considera o socket morto após **60 s sem nenhum frame**.
- `cancel` de um `id` desconhecido é ignorado.

## 7. API HTTP (servidor)

Base `/api`. Sessão do Better Auth (cookie). Erros: `{ error: { code, message } }`.

Autorização: rota com `:orgId` exige membro da org (`403 not_member`); rota com `:channelId` exige que o
canal exista na org (`404 not_found`) **e** que o usuário seja membro do canal (`403 not_member`).

| Método | Rota                                                                  | Resposta                                                        |
| ------ | --------------------------------------------------------------------- | --------------------------------------------------------------- |
| GET    | `/api/me`                                                             | `{ user: {id,name,email}, orgs: [{id,name,slug}] }`             |
| GET    | `/api/orgs/:orgId/channels`                                           | `{ channels: [{id,name}] }` (só canais onde o usuário é membro) |
| GET    | `/api/orgs/:orgId/channels/:channelId/members`                        | `{ members: [{id,name}], agents: [{id,name,handle,avatar}] }`   |
| GET    | `/api/orgs/:orgId/channels/:channelId/messages?before=<id>&limit=50`  | `{ messages: MessageDTO[], runs: RunDTO[] }`                    |
| POST   | `/api/orgs/:orgId/channels/:channelId/messages` `{ body, clientId? }` | `201 { message: MessageDTO, runs: RunDTO[] }`                   |

- `messages` em ordem cronológica. `limit` 1–100 (padrão 50; fora disso `400 invalid_query`). `before`
  inexistente no canal → `400 invalid_query`.
- `runs` no GET: execuções cujo `trigger_message_id` está na página **e** que estão `queued`/`running`,
  ou `failed` há menos de 24 h.
- `POST` com o mesmo `clientId` no mesmo canal é idempotente: devolve a mensagem existente (200).

```ts
type MessageDTO = {
  id: string;
  channelId: string;
  body: string;
  hop: number;
  createdAt: string;
  clientId: string | null;
  author:
    | { kind: 'member'; id: string; name: string }
    | {
        kind: 'agent';
        id: string;
        name: string;
        handle: string;
        avatar: unknown | null;
      }
    | { kind: 'system' };
  runId: string | null;
};
type RunDTO = {
  id: string;
  agentId: string;
  channelId: string;
  triggerMessageId: string;
  status: 'queued' | 'running' | 'done' | 'failed' | 'canceled';
  errorCode: RunErrorCode | null;
};
```

## 8. Tempo real (navegador)

WebSocket `/api/ws?orgId=…`, autenticado pelo cookie de sessão (sem sessão ou sem ser membro da org: fecha 1008).
Servidor → cliente, um JSON por frame:

| Evento            | Campos                                                    |
| ----------------- | --------------------------------------------------------- |
| `message.created` | `message: MessageDTO`                                     |
| `run.updated`     | `run: RunDTO`                                             |
| `run.delta`       | `runId`, `channelId`, `text` (pedaço do texto em geração) |

- O cliente só recebe eventos de canais dos quais é membro.
- Eventos de banco chegam **após o commit**.
- Entre processos, o motor publica por `NOTIFY agents_yard_events` **só referências**
  (`{type, orgId, channelId, messageId | runId}`); quem entrega ao navegador busca o DTO no banco.
  `run.delta` não passa pelo banco: vai em memória no processo que executa o turno (no passo 1, o mesmo processo).
