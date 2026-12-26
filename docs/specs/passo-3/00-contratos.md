# Passo 3 — Contratos

Fonte única das fatias. Mudou algo aqui → atualizar este arquivo no mesmo commit.

## §1 Dados (migração `0003_passo3_time`)

- `agents`:
  - `description text not null default ''` (≤ 280);
  - `effort text null` com check `in ('low','medium','high','xhigh','max')`;
  - `role text not null default 'agent'` com check `in ('agent','workspace_bot')`;
  - `deleted_at timestamptz null` (soft delete);
  - índice único parcial `(org_id) where role = 'workspace_bot'`.
- `channels`:
  - `chief_agent_id text null references agents(id)`;
  - `agents_always_reply boolean not null default false`;
  - `topic text not null default ''` (≤ 280).
- `messages`:
  - `root_message_id text null references messages(id)` aponta para a mensagem de pessoa que iniciou a
    cadeia (`null` na própria raiz);
  - `author_kind 'system'` já existe e é usado para avisos.
- `agent_runs`: `reason text not null default 'mention'`, com check `in ('mention','chief','handoff')`;
  `parent_run_id text null references agent_runs(id)`, `task text null`; status inclui `waiting_agents`.
- `agent_run_steps.kind` inclui `delegate` para registrar cada chamada explícita de delegação.
- Seed e migração de dados: o agente mais antigo de cada org vira `workspace_bot` (o Yardie); `description`
  do Yardie = "Bot do workspace: conhece o Agents Yard, responde quando ninguém foi chamado e repassa ao
  agente certo". `SEED_AGENT_MODEL` continua; acrescentar `SEED_AGENT_EFFORT` (default `low`).

## §2 Roteamento (motor, na mesma transação da mensagem)

Para a **mensagem de pessoa** M no canal C:

1. Menções `@handle` de agentes **membros de C** → uma execução para cada (`reason:'mention'`).
2. Nenhuma menção a agente **e** `C.agents_always_reply` → uma execução do **chefe**
   (`reason:'chief'`): `C.chief_agent_id` se for membro de C; senão o `workspace_bot` da org (que pode
   responder em qualquer canal da org mesmo sem ser membro).
3. Senão, ninguém.

Corpos de **mensagens de agente** nunca roteiam por menção. Para delegar, o agente chama a ferramenta

> **Atualização (2026-12-21, passo 12 · 20–25, conversas entre agentes):** Fora de conversa, @menção no texto final de agente continua inerte. Conversas de vários turnos entre agentes usam `start_conversation` com orquestrador no servidor (turnos em `agent_runs.reason = 'conversation'`, `hop` 0, teto por `max_rounds`), `conversation_control`, camada de inferência opcional (`INFERENCE_PROVIDER` etc.), cartão no canal e encerramento pela UI. Ver `docs/specs/passo-12/20-conversas-entre-agentes.md` a `25-conversas-ui.md`.

`delegate`; D1/D2 em `07-delegacao.md` definem validação, execução filha e retorno ao delegante.

`root_message_id` das mensagens de agente = raiz da mensagem-gatilho (ou a própria, se for raiz).

## §3 Prompt do agente (motor)

O system prompt permanece estável. Cada prompt de turno segue a ordem definida em D3 de
`07-delegacao.md`: contexto recente do canal, `---`, mensagem atual (ou `@mãe pediu: <task>` na filha),
elenco dos outros agentes quando houver e regras do turno. A regra geral direciona pedidos a outros agentes
para `delegate` e esclarece que uma menção escrita não os chama. O chefe usa `stay_silent` em conversa entre
pessoas que não peça ação.

## §4 Ferramenta `stay_silent` (gateway)

`listTools` devolve `ask_user`, `stay_silent` e `delegate`. `stay_silent` grava passo `silent`; ao concluir o
turno com essa ferramenta registrada, termina `done` sem mensagem nem erro `empty_reply`, e descarta texto
final e deltas. Execuções silenciosas não persistem a sessão nova nem contam como `doneBefore` sem mensagem;
passos de silêncio nunca são exibidos. `delegate` segue D1/D2 em `07-delegacao.md`.

## §5 Protocolo v5

`PROTOCOL_VERSION = 5`. `turn.agent` mantém `effort: 'low'|'medium'|'high'|'xhigh'|'max'|null` e o turno
ganha `tools?: string[]`, lista opcional de ferramentas nativas liberadas no CLI. Ausente, mantém o conjunto
padrão `Read,Edit,Write,Glob,Grep,Bash`; presente, o runner passa `--tools <lista>`. A ponte MCP continua
habilitada independentemente da lista nativa. Paridade Go↔TS testada. Runner v4 é recusado no `hello`.

## §6 API (servidor; todas sob sessão; escrita só para `owner` salvo indicação)

DTOs:

```ts
AgentDTO = {
  id,
  handle,
  name,
  description,
  instructions,
  model: string | null,
  effort: Effort | null,
  role: 'agent' | 'workspace_bot',
  avatar,
  machineId,
  createdAt,
};
ChannelDTO = {
  id,
  name,
  topic,
  chiefAgentId: string | null,
  agentsAlwaysReply: boolean,
  createdAt,
};
MemberRef =
  { kind: 'member', id, name } | { kind: 'agent', id, handle, name, role };
RunDTO += {
  reason: 'mention' | 'chief' | 'handoff',
  parentRunId: string | null,
  task: string | null,
};
RunDTO.status += 'waiting_agents';
MessageDTO += { rootMessageId: string | null }; // author.kind 'system' já previsto
StepDTO.kind += 'delegate'; // agent (handle), task; resumo "Delegou a @x: <task>"
```
Rotas:

- `GET  /api/orgs/:orgId/agents` (qualquer membro) → `AgentDTO[]`
- `POST /api/orgs/:orgId/agents` → cria (`handle` único; `machineId` default = única máquina da org);
  adiciona ao canal se `channelIds` vier.
- `PATCH /api/orgs/:orgId/agents/:agentId` → edita campos (não muda `role`).
- `DELETE /api/orgs/:orgId/agents/:agentId` → 409 `workspace_bot` para o bot; 409 `agent_busy` com
  execução ativa; senão remove de canais e marca como removido (soft delete `deleted_at`, some das listas
  e das menções; histórico preservado).
- `POST /api/orgs/:orgId/channels` (qualquer membro) `{name, topic?}` → cria e adiciona o criador.
- `PATCH /api/orgs/:orgId/channels/:channelId` (membro do canal) `{topic?, chiefAgentId?, agentsAlwaysReply?}`;
  `chiefAgentId` precisa ser agente membro (400 `chief_not_member`).
- `GET  /api/orgs/:orgId/members` (qualquer membro) → `{members: {id,name}[]}` pessoas da org, para adicionar a canais.
- `POST /api/orgs/:orgId/channels/:channelId/members` (membro do canal) `{kind:'agent'|'member', id}`.
- `DELETE /api/orgs/:orgId/channels/:channelId/members/:kind/:id` — remover o agente chefe zera o chefe.
- Respostas embrulhadas como as existentes: `{agents}`, `{agent}`, `{channel}`, `{members}`; DELETE → 204.
  Eventos `channel.created` = `{channel}`.
- Validação com zod; erros no formato existente (`{error:{code,message}}`).

Eventos em tempo real (NOTIFY só com referência, servidor hidrata): `channel.updated {channel}`,
`channel.members {channelId, members}`, `agent.updated {agent}`, `agent.deleted {agentId}`;
`channel.created` vai para o criador e membros.

## §7 Web

- **Agentes** (`/agents`): lista com avatar, @handle, descrição, modelo/esforço; criar/editar em painel
  lateral (nome, handle, descrição, instruções, modelo — seletor com `claude-haiku-5-5`,
  `claude-sonnet-5-5`, `claude-opus-5-5`, padrão do CLI —, esforço). Bot do workspace com selo e sem apagar.
- **Canais:** botão "+" na barra lateral cria canal.
- **Painel do canal** (cabeçalho → "Configurar"): tópico, membros (pessoas e agentes, adicionar/remover),
  chefe (seletor entre agentes membros; vazio = "Bot do workspace"), chave "Agentes respondem sempre".
- **Conversa:** mensagem `system` centralizada e discreta; mensagem/execução `handoff` mostra
  "chamado por @x"; execução `chief` mostra "como chefe". Autocomplete de `@` no composer com agentes
  membros do canal.
- PT-BR e EN-US no i18n.

> **Atualização (fatia 07):** esta seção foi ajustada para ferramenta `delegate`, retorno ao delegante
> (`waiting_agents`), prompt de turno fixo e silêncio invisível. `07-delegacao.md` vence onde divergir.
