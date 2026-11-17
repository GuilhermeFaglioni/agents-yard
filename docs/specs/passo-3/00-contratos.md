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
- `agent_runs`: `reason text not null default 'mention'`, com check `in ('mention','chief','handoff')`.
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

Para a **mensagem de agente** A (resultado final de uma execução, `hop = trigger.hop + 1`):
1. Menções a agentes membros de C, **exceto o próprio A** → execução `reason:'handoff'`, gatilho = a
   mensagem de A, `hop` = `A.hop`.
2. **Anti-loop**: não aciona se `A.hop ≥ 4` (MAX_HOPS), nem um agente que já teve execução na mesma
   cadeia (`root_message_id`). Quando alguma menção for barrada pelo limite de hop, posta **uma**
   mensagem `system`: "Limite de repasses atingido nesta conversa (4). Mencione o agente de novo para
   continuar." (barrado por já ter participado da cadeia: só ignora, sem aviso).
3. Execuções criadas e enfileiradas na mesma transação que insere a mensagem de A (prioridade 1).

`root_message_id` das mensagens de agente = raiz da mensagem-gatilho (ou a própria, se for raiz).

## §3 Prompt do agente (motor)

O system prompt estável ganha, após as instruções:
- **Elenco do canal:** `Agentes neste canal: @h — nome: descrição` (um por linha, sem o próprio agente).
- **Chefe** (quando a execução é `reason:'chief'`): "Você foi chamado como chefe porque ninguém foi
  mencionado. Se a mensagem é conversa entre pessoas e não pede nada, chame `stay_silent`. Se outro agente
  do elenco é mais adequado, responda curto mencionando-o com @handle e o pedido. Senão, faça você mesmo."
- **Repasse** (`reason:'handoff'`): "Você foi chamado por @x. Ao terminar, responda; só mencione outro
  agente se precisar dele."
- Elenco e regras de papel entram no prompt do **turno**, não no system prompt congelado, para não quebrar
  sessões retomadas (o elenco pode mudar).

## §4 Ferramenta `stay_silent` (gateway)

`listTools` passa a devolver `ask_user` e `stay_silent` (`{}` → `{content:"Ok, ficarei em silêncio. Termine agora sem escrever nada.", isError:false}`).
Grava passo `silent` na execução. Ao concluir o turno com `stay_silent` registrado e sem texto final, a
execução termina `done` sem mensagem e **sem** erro `empty_reply`. Se houver texto final, o **silêncio vence**
(texto descartado; modelos tendem a narrar depois de chamar a ferramenta — visto no teste real).

## §5 Protocolo v4

`PROTOCOL_VERSION = 4`. `turn.agent` ganha `effort: 'low'|'medium'|'high'|'xhigh'|'max'|null`. Runner
passa `--effort <v>` quando não nulo; remove a leitura de `CLAUDE_EFFORT`. Paridade Go↔TS testada.
Runner v3 é recusado no `hello` (já existe a checagem de versão).

## §6 API (servidor; todas sob sessão; escrita só para `owner` salvo indicação)

DTOs:
```ts
AgentDTO  = { id, handle, name, description, instructions, model: string|null,
              effort: Effort|null, role: 'agent'|'workspace_bot', avatar, machineId, createdAt }
ChannelDTO = { id, name, topic, chiefAgentId: string|null, agentsAlwaysReply: boolean, createdAt }
MemberRef  = { kind:'member', id, name } | { kind:'agent', id, handle, name, role }
RunDTO    += { reason: 'mention'|'chief'|'handoff' }
MessageDTO += { rootMessageId: string|null }   // author.kind 'system' já previsto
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

> **Atualização (fatia 07):** repasse por @menção em texto de agente foi substituído pela ferramenta `delegate`, com retorno ao delegante (`waiting_agents`), novo prompt do turno e silêncio invisível. Ver `07-delegacao.md`, que vence onde divergir.
