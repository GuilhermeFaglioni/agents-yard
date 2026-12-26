# Passo 12 · Fatia 9 — Presença viva dos agentes (GUI-24)

## Objetivo

O avatar de cada agente mostra o que ele está fazendo agora, com animação leve e um rótulo legível que
não depende só de cor: ocioso, na fila, pensando, digitando, usando uma ferramenta, esperando aprovação,
esperando resposta, esperando outros agentes, bloqueado e offline. Aparece na lateral, no cabeçalho do
canal, nas mensagens e na ficha do agente. O estado vem do servidor em tempo real (evento
`agent.activity`, sem polling). "Bloqueado" leva direto ao pedido de ajuda.

## Fora de escopo

- Novos desenhos no avatar (`packages/ui`): os estados existentes (idle, running, waiting, typing, done,
  blocked, paused) bastam.
- Prioridade entre várias runs abertas do mesmo agente: continua valendo a run aberta mais recente.
- "Digitando" fora do canal: os deltas só chegam a quem está no canal; fora dele o agente aparece como
  "pensando".
- Avatares de agentes em listas de tarefa, times e rotinas.

## Decisões

- `activity.state` continua igual (`idle | working | waiting | offline`), para clientes antigos. O detalhe
  novo é opcional: `activity.detail`, `activity.tool` e `activity.channelId`.
- Tarefa bloqueada: só conta a tarefa atribuída diretamente ao agente (não a time), e só quando ele não tem
  run aberta. Run aberta vence (o agente está trabalhando em outra coisa).
- Pedido de ajuda: `waiting_human` é o pedido de ajuda do navegador (fica no canal da run); tarefa
  bloqueada tem o `blocker.needs` no painel da tarefa. O destino é a tarefa quando há `taskId`; senão o
  canal da run.
- Sigilo: quem não vê a tarefa perde `taskId` e `tool`; quem não vê o canal perde `channelId` e `tool`. O
  estado e o detalhe (ex.: "bloqueado") seguem públicos na org, como o ponto da lateral hoje.
- Lateral: clicar num agente bloqueado abre o pedido de ajuda em vez da DM (é o que pede ação).
- Ponto da lateral ganha forma por estado (anel girando, "!", "✕", anel vazado), além da cor.
- Movimento: sem transições novas acima de 300 ms; `prefers-reduced-motion` desliga as animações novas
  (o avatar já desliga as dele).

## Requisitos

- R1 (engine): `withActivity` preenche `detail`: run `queued` → `queued`; `running` com um `tool_call` sem
  `tool_result` do mesmo `toolUseId` → `tool` + `tool` (nome); `running` sem ferramenta aberta →
  `thinking`; `waiting_approval` → `approval`; `waiting_input` → `question`; `waiting_agents` → `agents`;
  `waiting_human` → `blocked` com `channelId` da run (e `taskId` se houver). Sem run aberta e com tarefa
  atribuída ao agente em `blocked` → `state: 'waiting'`, `detail: 'blocked'`, `taskId`.
- R2 (engine): `redactActivity(activity, { task, channel })` tira `taskId`/`tool` quando a tarefa não é
  visível e `channelId`/`tool` quando o canal não é visível.
- R3 (servidor): `agent.activity` também é publicado nos passos `tool_call` e `tool_result`, nos dois
  caminhos de `run.step` (gateway e `createEngineEvents`).
- R3b (servidor): quando sai `task.updated` de uma tarefa atribuída diretamente a um agente (bloqueia,
  desbloqueia ou outra mudança), o servidor publica também `agent.activity` desse agente na org do evento,
  para o "bloqueado" não ficar velho até a próxima run. O gancho fica no barramento de eventos
  (`withTaskAgentActivity`), que cobre engine, gateway e rotas. Tarefa sem agente atribuído não publica.
- R4 (servidor): `GET /agents` e o envio por WebSocket (`sendAgentToOrg`) aplicam `redactActivity` por
  pessoa, mantendo `detail`.
- R5 (web): `liveStateOf(activity, { typing })` devolve o estado vivo, o estado do avatar, a chave do
  rótulo, o nome da ferramenta e o destino do pedido de ajuda; servidor antigo (sem `detail`) cai em
  `working → thinking`, `waiting → approval`.
- R6 (web): lateral, cabeçalho do canal (DM e pilha de agentes do canal), mensagens do agente e ficha
  (perfil e cartão) desenham o avatar com o estado vivo e mostram o rótulo em texto e/ou `aria-label`.
- R7 (web): "bloqueado" leva ao pedido de ajuda: na lateral, o clique abre o destino; no cabeçalho da DM e
  no perfil do agente há o botão "Ver pedido de ajuda".
- R8 (web): CSS novo respeita `prefers-reduced-motion`.

## Contratos

```ts
activity: {
  state: 'idle' | 'working' | 'waiting' | 'offline';
  runId?: string;
  taskId?: string;
  detail?: 'queued' | 'thinking' | 'tool' | 'approval' | 'question' | 'agents' | 'blocked';
  tool?: string;        // só com detail 'tool'
  channelId?: string;   // só com detail 'blocked' (canal da run)
}
type LiveState = 'idle' | 'queued' | 'thinking' | 'typing' | 'tool' | 'approval' | 'question'
  | 'agents' | 'blocked' | 'offline';
```
Avatar: idle → idle; queued, thinking, typing, agents → typing; tool → running; approval, question →
waiting; blocked → blocked; offline → paused.

## Critérios de aceite

- A1 (R1): run `queued` → `detail: 'queued'`; `running` sem passos → `thinking`.
- A2 (R1): `running` com `tool_call` aberto → `tool` com o nome; depois do `tool_result` → `thinking`.
- A3 (R1): `waiting_approval`, `waiting_input`, `waiting_agents` → `approval`, `question`, `agents`.
- A4 (R1): `waiting_human` → `blocked` com `channelId` da run.
- A5 (R1): sem run aberta, tarefa atribuída em `blocked` → `waiting`/`blocked` com `taskId`; com run
  aberta, vale a run.
- A6 (R2): `redactActivity` tira `taskId`/`tool` sem tarefa visível e `channelId`/`tool` sem canal visível.
- A7 (R3): `createEngineEvents` publica `agent.activity` em `tool_call` e `tool_result` (e não em outros
  passos).
- A16 (R3b): `withTaskAgentActivity` publica `agent.activity` do agente atribuído depois de `task.updated`;
  tarefa sem agente atribuído não publica; outros eventos passam sem consulta.
- A8 (R4): `GET /agents` para quem não vê a tarefa mantém `detail` e tira `taskId` e `tool`.
- A9 (R5): `liveStateOf` cobre cada estado (rótulo e estado do avatar), `typing`, ferramenta e servidor
  antigo.
- A10 (R6): a lateral desenha o avatar com o estado vivo e o rótulo no `aria-label` do ponto, com forma
  por estado.
- A11 (R6): o cabeçalho da DM mostra o rótulo vivo; a pilha de agentes do canal usa o estado vivo.
- A12 (R6): a ficha (perfil) mostra o rótulo vivo com o nome da ferramenta.
- A13 (R6): mensagem de run `waiting_human` mostra o avatar `blocked` e o rótulo "precisa de ajuda".
- A14 (R7): agente bloqueado com tarefa: o botão do perfil abre a tarefa; sem tarefa, abre o canal; na
  lateral o clique navega para o destino.
- A15 (R8): o CSS novo tem regra de `prefers-reduced-motion` que desliga as animações do ponto.

## Seams

- Engine: `packages/engine/src/agents.ts` (`withActivity`, `redactActivity`), `types.ts`; testes em
  `packages/engine/src/presenca-viva.test.ts`.
- Servidor: `apps/server/src/realtime/events.ts` (`publishStepActivity`), `index.ts`, `app.ts`,
  `realtime/browser.ts`; testes em `realtime/events.test.ts` e `app.test.ts`.
- Web: `apps/web/src/chat/liveState.ts`, `shell/Sidebar.tsx`, `pages/ChannelPage.tsx`,
  `components/AgentPanel.tsx`, `components/AgentCards.tsx`, `chat/rows.ts`, `components/MessageList.tsx`;
  testes em `apps/web/src/chat/liveState.test.ts` e `apps/web/src/pages/passo12.presencaViva.test.tsx`.
