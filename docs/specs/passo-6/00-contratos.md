# Passo 6 — Contratos

Fonte única das fatias. Mudou algo aqui → atualizar este arquivo no mesmo commit.
UI: `docs/design/README.md`, `docs/design/wireframes/06-dm.html` e checklist de
`docs/design/instrucoes-agente-principal.md` (divergência sem justificativa = bloqueante).

## §1 Dados (migração `0013_*`)

- `channels`:
  - `kind text not null default 'channel'` com check `in ('channel','dm')`;
  - `dm_key text null`, único parcial `(org_id, dm_key) where kind='dm'`. `dm_key` = os dois
    participantes ordenados, ex.: `a:<agentId>|m:<memberId>`.
  - `name` de DM = `dm-<uuid curto>` (passa no check atual; nunca exibido — a UI mostra o outro participante).
  - DM tem exatamente 2 `channel_members`; não aceita adicionar/remover membro (409 `dm_fixed`), nem
    tópico/chefe/`agentsAlwaysReply` (409 `dm_fixed`).
- `channel_reads` (novo): `(channel_id, member_id) pk`, `last_read_message_id text null`, `updated_at`.
  Base do badge de não lidas (canais e DMs).
- `messages.sent_by_task_id text null references tasks(id)` — mensagem enviada via `send_message` dentro
  de execução de tarefa (selo "via tarefa").
- `agent_runs.reason` ganha `'dm'` (mensagem de DM que acionou o agente) e `'message'` (agente acordado
  por `send_message` com menção ou DM de outro agente).
- `agent_run_steps.kind` ganha `'message_sent'`: `{to, channelId, messageId}`.
- `task_events.kind` ganha `'message_sent'` (`{to, channelId, messageId}`) — aparece na Atividade.
- `task_events.kind` ganha `'run_summary'` na migração `0014_*`, para registrar texto final
  de execuções task/verify quando ainda não existe evento de transição apropriado.

## §2 Roteamento (motor)

Mensagem de **pessoa** M em canal C:

- `C.kind='channel'`: regras do passo 3 inalteradas.
- `C.kind='dm'` e o outro participante é agente → uma execução `reason:'dm'` desse agente (sem @).
  DM pessoa↔pessoa → ninguém.

Mensagem de **agente** postada por `send_message` (§3):

- em canal, com `mentions` → uma execução `reason:'message'` para cada agente mencionado membro de C;
- em DM agente↔agente → uma execução `reason:'message'` do destinatário;
- anti-loop: mesma cadeia `root_message_id`, hop+1 ≤ 4, agente não aciona a si mesmo, nem agente que já
  rodou na cadeia. Ao estourar: posta mesmo assim, sem acionar, e o resultado da ferramenta avisa.

> **Atualização (2026-12-21, passo 12 · 20–25, conversas entre agentes):** O teto de cadeia agora é `CONVERSATION_MAX_HOPS = 10` (era 4). O bloqueio "agente que já participou da cadeia" foi removido: um agente pode ser delegado de novo na mesma cadeia; só se recusa duplicata para a mesma mensagem-gatilho. Vale também para `send_message` com menção (hop+1 ≤ 10). Conversas de vários turnos entre agentes usam `start_conversation` com orquestrador no servidor (turnos em `agent_runs.reason = 'conversation'`, `hop` 0, teto por `max_rounds`), `conversation_control`, camada de inferência opcional (`INFERENCE_PROVIDER` etc.), cartão no canal e encerramento pela UI. Ver `docs/specs/passo-12/20-conversas-entre-agentes.md` a `25-conversas-ui.md`.

- Mensagem de agente sem `mentions` não aciona ninguém (texto livre com "@x" continua inerte, como no passo 3).

Execução `dm`/`message`: prompt de turno D3 (passo 3) com contexto recente **da DM/canal** e
"Responda agora a <autor>: <mensagem>". A resposta final é postada na mesma DM/canal.

## §3 Ferramenta `send_message` (gateway, ponte MCP)

Entrada:

```ts
{ to: string,            // "#canal" | "@handle-de-agente" | "@pessoa" (nome ou id de membro)
  text: string,          // 1–4000
  mentions?: string[] }  // só com to "#canal": handles de agentes a acionar (sem @)
```

- `#canal`: o agente precisa ser membro de C (o `workspace_bot` pode qualquer canal da org). Posta a
  mensagem; `mentions` acionam agentes (§2) e são inseridas no corpo como `@handle` se não estiverem.
- `@agente` / `@pessoa`: abre-ou-recupera a DM entre o agente e o destino (cria na mesma transação se não
  existir) e posta nela. Pessoa recebe badge de não lida + evento `notification` (toast).
- Resolução de `@pessoa`: membro da org por nome exato (case-insensitive) ou id; ambíguo/inexistente →
  `isError` listando candidatos.
- Disponível em execuções `mention|chief|handoff|dm|message|task`; **não** em `verify`.
- Limite: 5 envios por turno; não pode enviar para a própria DM/canal da conversa atual em execução de
  conversa (a resposta final já vai lá) → `isError` "responda normalmente".
- Grava: mensagem (`author_kind:'agent'`, `run_id`, `sent_by_task_id` se execução de tarefa, `hop` e
  `root_message_id` da cadeia — numa tarefa, a mensagem é raiz nova), passo `message_sent`, e em tarefa
  `task_events message_sent`. Publica após commit.
- Resposta: `"Enviado para <destino>."` (+ "acionou @x" / "limite de repasses: ninguém foi acionado").
- Prompt: regra geral ganha "Para falar em outro canal ou com alguém diretamente, use `send_message`";
  prompt de tarefa ganha "Se a tarefa pede comunicar algo no chat, use `send_message`; seu texto final
  não aparece no chat."

## §4 Protocolo

Sem mudança de versão (a ferramenta é MCP; o runner só repassa). Conferir que `hub.ts` não filtra nada.

## §5 API

DTOs:

```ts
ChannelDTO += {
  kind: 'channel' | 'dm',
  dmWith: MemberRef | null,
  unread: number,
};
AgentRef = { kind: 'agent', id, handle, name, role, avatar: unknown | null };
AgentDmDTO += { with: AgentRef };
MessageDTO += { sentByTask: { id, title } | null };
StepDTO.kind += 'message_sent'; // to, targetChannelId, messageId; resumo "Enviou para <to>"
StepDTO.kind += 'final'; // texto final privado da execução task/verify; nunca é mensagem de canal
RunDTO.reason += 'dm' | 'message';
```
Rotas (sessão; qualquer membro):

- `POST /api/orgs/:orgId/dms` `{kind:'agent'|'member', id}` → `{channel}` (abre-ou-recupera; 400 consigo mesmo).
- `GET /api/orgs/:orgId/channels` passa a devolver também as DMs do membro (com `kind`, `dmWith`, `unread`).
- `POST /api/orgs/:orgId/channels/:channelId/read` `{messageId}` → 204 (avança `channel_reads`, nunca recua).
- DM com pessoa só é visível/acessível aos 2 participantes (404 para os demais, inclusive owner).
- DM agente↔agente: **nunca** aparece em `GET /channels` (não vai para a lateral). Qualquer membro da org lê
  (somente leitura; `POST messages` e `POST read` → 403 `agent_dm_readonly`) via
  `GET /api/orgs/:orgId/agents/:agentId/dms` → `{dms: {channelId, with: AgentRef, messageCount, lastAt}[]}`;
  `AgentRef` inclui `avatar: unknown|null`, e as rotas de mensagens/execuções existentes do canal.

Eventos: `channel.created` da DM vai aos participantes; `message.created` já existente; `channel.unread
{channelId, unread}` ao destinatário; `notification {kind:'dm', channelId, from, preview}`.

## §6 Web

> **Atualização (design 2026-11-18, `design-dm-agentes`):** `docs/design/README.md` + `06-dm.html` vencem.
- Lateral: seção **"Mensagens diretas"** (após Canais) só com DMs com **pessoas**; badge acento de não lidas;
  "+" abre modal "Nova mensagem" que busca **só pessoas** (vazio "Só você por aqui" + dica do avatar).
- **DM com agente:** clicar na linha do agente na seção Agentes (avatar ou nome) abre-ou-cria a DM
  (`POST /dms`); linha destacada com a DM aberta; um badge por linha (âmbar = aprovação pendente tem
  prioridade sobre acento = não lidas; tooltip lista os dois). ⌘K acha agentes e abre a DM.
- **Engrenagens ⚙** (revisado em passo-6-09): a ⚙ "Agentes e times" fica no cabeçalho da seção Agentes, ao lado
  do "+", e abre `/agents`; a ⚙ "Configurações" do rodapé (ao lado do tema) abre `/settings` (Configurações
  gerais: Aparência, Conta, Workspace; só front, usa `GET /api/orgs/:orgId/members`).
- Página Agentes e times: foto do agente no cartão abre a DM (💬 no hover); resto do cartão abre o painel.
- Badge de não lidas também nos canais.
- Botão "Mensagem" no painel do agente (fora da DM) e na lista de pessoas do painel do canal → abre a DM.
- DM do agente: cabeçalho com botão "Perfil" → painel com abas **Perfil · Conversas · Tarefas · Atividade**
  (Tarefas = tarefas atribuídas ao agente).
- Tela de DM = tela de canal sem "Nova tarefa"/configurar; cabeçalho com avatar, nome e estado do outro.
- Mensagem com `sentByTask` mostra selo "via tarefa <título>" (link abre o painel da tarefa).
- Passo `message_sent` no bloco da execução e na Atividade da tarefa: "Enviou para #geral" (link).
- **DM entre agentes fora da lateral:** aba "Conversas" no painel do agente (e na DM com ele) lista as DMs
  dele com outros agentes ("Yardie ↔ Revisor · 3 msgs · há 2 min"); clicar abre a conversa no painel
  direito, só leitura, selo "conversa entre agentes", sem composer, com blocos de execução.
- Toast ao receber DM fora dela. PT-BR e EN-US.

## §7 Critérios de aceite

- **A1** `POST /dms` duas vezes → mesmo canal; terceiro não acessa (404).
- **A2** Pessoa escreve em DM com agente sem @ → execução `dm`; DM pessoa↔pessoa → nenhuma.
- **A3** `send_message #geral` em tarefa → mensagem com `sent_by_task_id`, passo e `task_event`.
- **A4** `send_message #geral mentions:[revisor]` → execução `message` do revisor; mention a não membro → `isError`.
- **A5** `send_message @Guilherme` → cria DM se não existe, badge/notificação; responder acorda o agente
  em `dm` (tarefa intocada).
- **A6** Agente↔agente em loop para no hop 4; 6º envio no turno → `isError`; verify não lista a ferramenta.

> **Atualização (2026-12-21, passo 12 · 20–25, conversas entre agentes):** o loop agora para no hop 10, não no 4; ver anti-loop acima.

- **A7** `unread` correto após ler; DM não aceita membros/tópico/chefe (409 `dm_fixed`).
- **A8** DM agente↔agente fora de `GET /channels`, legível por membro via `/agents/:id/dms`, escrita 403.
- **A9** Web: seção DM (sem DMs entre agentes), aba Conversas do agente, abrir DM pelo agente, selo "via tarefa", passo "Enviou para", toast.

## §8 Saída privada de task/verify e evidência de envios

- Execuções `reason:'task'` e `reason:'verify'` não publicam `run.delta` nem criam mensagem de agente com
  o texto final. O texto fica no transcript e em `agent_run_steps.kind='message'` (`data.text`), exposto
  como passo `final`; também aparece na Atividade da tarefa.
- Quando a execução já gravou `submitted`, `approved`, `rejected`, `blocked`, `reminded` ou
  `waiting_children`, o evento recebe `data.finalText`. Sem evento de transição compatível (por exemplo,
  espera de aprovação/pergunta), grava `task_events.kind='run_summary'` com `data.summary`, `reason` e
  `runId`. O rótulo existe em PT-BR e EN-US.
- `ask_user` e cartões de aprovação de ferramenta continuam visíveis como hoje. `send_message` continua
  publicando normalmente; a saída final privada nunca substitui nem duplica esses envios. Saída vazia em
  task/verify segue o ciclo de lembrete/bloqueio da tarefa e nunca falha como `empty_reply`.
- Prompt do verificador inclui os envios registrados por `task_events`/passos `message_sent` de toda a
  árvore da tarefa, hidratados com o corpo da mensagem vinculada e apresentados como evidência confiável:
  `Registros do sistema (confiáveis): Enviou para #geral: «…»`.
- Fechamento mantém a ordem de locks tasks → agent_runs → messages; alterações e novos eventos de tarefa
  só são publicados após o commit.

**Critérios de aceite**

- **A1** Texto final de task/verify não cria mensagem nem delta de canal; persiste no passo e na Atividade,
  preservando o evento de transição quando houver.
- **A2** Perguntas/aprovações e mensagens explícitas de `send_message` continuam visíveis; execução sem
  resposta textual não gera `empty_reply` para task/verify.
- **A3** Prompt do verificador contém destino e texto dos envios confiáveis registrados na árvore, sem
  depender de leitura de mensagem pelo agente.
