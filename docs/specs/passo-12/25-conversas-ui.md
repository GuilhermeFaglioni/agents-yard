# Passo 12 · 25: conversas entre agentes (fatia 4: bloco no canal)

## Objetivo

Mostrar no canal a conversa entre agentes (fatia 1, spec 20) como um cartão compacto e deixar a pessoa
encerrá-la. A conversa ativa fica sempre visível e interrompível.

## Referências de design seguidas

- `docs/design/README.md` §6 (selo `Tag`, botão `Button` com `loading`, uma ação por cartão) e §4 (a região
  de mensagens é a única que rola; o banner é uma faixa fixa acima dela, sem rolar a janela).
- Não há wireframe de conversa entre agentes em `docs/design/wireframes/`. Divergência registrada:
  o cartão é novo e reaproveita os tokens e componentes existentes (`.ay-card`, `Tag`, `Button`,
  `AgentAvatar`, `--ay-info`, `--ay-fg-muted`), no padrão do `CheckupCard` (cartão de sistema com
  borda lateral). Precisa de revisão de design do dono.

## Contrato consumido (fatia 3, backend)

- `GET /api/orgs/:orgId/channels/:channelId/conversations` → `{ conversations: ConversationDTO[] }`.
- `POST /api/orgs/:orgId/conversations/:conversationId/stop` → `{ conversation }`; 409 se não ativa.
- Evento `conversation.updated { orgId, channelId, conversationId }`: refaz a busca do canal.
- `ConversationDTO` espelhado em `apps/web/src/conversations/types.ts`.

## Requisitos

- **R1** A mensagem de sistema cujo `id` é `openingMessageId` é renderizada como cartão no lugar da linha
  de sistema: tema, objetivo (se houver), participantes (avatar + `@handle`), "Rodada X de N" (X limitado
  a N), chip de estado (Em andamento / Concluída / Interrompida).
- **R2** Conversa ativa mostra "Vez de @handle" (de `nextAgentId`) e o botão "Encerrar conversa"
  (rótulo acessível com o tema). O botão fica desabilitado e com spinner durante o pedido.
- **R3** Conversa encerrada mostra o motivo em português (`max_rounds` "Limite de rodadas atingido",
  `agreed` "Os agentes encerraram", `objective_met` "Objetivo cumprido", `no_reply` "Um agente não
  respondeu", `stopped_by_member` "Interrompida por um membro", `turn_failed` "Falha em um turno",
  `turn_canceled` "Turno cancelado", `no_participants` "Sem participantes"). Motivo desconhecido não
  mostra texto.
- **R4** Conversa ativa sem `openingMessageId`, ou cuja mensagem não está carregada, aparece num banner
  enxuto no topo do canal, com o mesmo botão de encerrar. Encerradas sem mensagem não aparecem.
- **R5** Falha ao encerrar (inclui 409) mostra o toast padrão de erro (`tone: 'bad'`) e revalida a lista.
- **R6** `conversation.updated` revalida `['conversations', orgId, channelId]` em `useTeamRealtime`; o
  `channelStore` ignora o evento (não vai ao reducer do canal). Ao reconectar, a chave é revalidada.
- **R7** Claro/escuro herdam dos tokens; sem cor fixa.

## Implementação

- `conversations/{types,model}.ts`: DTO, `conversationView` (view-model), `endedReasonKey`,
  `bannerConversations`, `conversationsKey`.
- `conversations/ConversationCard.tsx` (cartão e variante `banner`), `useConversations.ts` (query + stop).
- `ChatApi.conversations?` e `stopConversation?` (opcionais, como `tasks?`), `MessageList`
  `renderConversation`, `ChannelPage` (liga tudo), `agent9.css`, `i18n/passo12conversas.ts`.

## Testes

`conversations/passo12.conversas.test.tsx`: mapeamento de motivos, view-model, regra do banner,
cartão por estado/motivo, botão (chamada, desabilitado durante o pedido), refetch em
`conversation.updated` e toast em erro de encerrar.
