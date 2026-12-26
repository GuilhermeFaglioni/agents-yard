# WhatsApp local · fatia 1 — pareamento, recebimento e tela de conversas (GUI-50)

## Objetivo

O dono da org pareia o próprio número de WhatsApp pelo QR code, e as conversas chegam em tempo real
numa tela nova `/whatsapp`. O transporte é o whatsmiau, rodando local no compose. Nenhum agente
responde nada nesta fatia: ela só recebe, guarda e mostra.

## Fora de escopo

- Enviar mensagens e agentes respondendo (GUI-54).
- Resumos e alertas (GUI-55).
- Mídia, áudio transcrito e busca (GUI-56). Nesta fatia a mídia aparece só como rótulo
  (`[imagem]`, `[áudio]`…) com a legenda, quando houver.
- Grupos com tratamento próprio. Grupos são guardados e listados como conversa comum, marcados como
  grupo.

## Licença e provedor

**R1 — Provedor trocável.** O whatsmiau é Elastic License 2.0: pode rodar local e self-hosted, mas
não pode ser oferecido a terceiros como serviço hospedado. O Agents Yard não copia nem embute código
dele. O compose baixa a imagem oficial fixada por digest e o servidor fala com ela por uma interface
`WhatsappProvider` (`createInstance`, `connect`, `status`, `logout`, `remove`). Há dois
adaptadores: `whatsmiau` (HTTP, `fetch` injetável) e `fake` (memória, para testes e para o modo demo).

## Compose

**R2 — Serviços.** `docker-compose.yml` ganha `whatsmiau` (imagem
`impedr029/whatsmiau@sha256:6f90c163…` da tag v1.9.0) e `redis`. Nenhum dos dois declara `ports:`.
O Redis fica só numa rede `internal: true` compartilhada com o whatsmiau; o whatsmiau também está
na rede padrão, para falar com o servidor e com o WhatsApp. Os dados do whatsmiau (sessão) ficam num
volume próprio, em SQLite, para que um problema no banco do app não derrube a sessão pareada.

**R3 — Configuração.** Variáveis: `WHATSMIAU_URL` (no compose, `http://whatsmiau:8081`),
`WHATSMIAU_API_KEY` (a mesma nos dois contêineres) e `WHATSAPP_WEBHOOK_BASE_URL` (no compose,
`http://server:3000`). Sem `WHATSMIAU_URL`, as rotas respondem `503 whatsapp_unconfigured`.

## Modelo de dados

**R4 — Migração aditiva `0053_whatsapp`.**

- `whatsapp_instances`: uma por org (`unique org_id`). `provider`, `instance_name` (único),
  `webhook_secret` cifrado (AES-GCM, AAD com org, tabela, id e campo), `status`
  (`disconnected | connecting | connected`), `phone_jid`, `profile_name`, `connected_at`,
  `updated_at`.
- `whatsapp_contacts`: `(org_id, jid)` único, `name`, `push_name`, `updated_at`.
- `whatsapp_conversations`: `(org_id, jid)` único, `title`, `is_group`, `unread_count`,
  `last_message_at`, `last_message_preview` (até 200 caracteres), `created_at`.
- `whatsapp_messages`: `(org_id, conversation_id, provider_message_id)` único. `from_me`,
  `sender_jid`, `sender_name`, `kind` (`text | image | video | audio | document | sticker |
  location | contact | poll | reaction | other`), `body` (até 8000 caracteres), `status`
  (`pending | sent | delivered | read | failed` ou nulo), `sent_at`, `edited_at`, `deleted_at`,
  `created_at`.

## Webhook

**R5 — Normalização pura.** `normalizeWhatsappWebhook(payload)` transforma o corpo do whatsmiau em
uma lista de eventos do domínio, sem tocar no banco:
`message` (de `messages.upsert` e `messages.set`, com `history: true` para o segundo), `status`
(`messages.update`), `edit` (`messages.edited`), `delete` (`messages.delete`), `contact`
(`contacts.upsert`) e `connection` (`connection.update`). Payload desconhecido ou malformado vira
lista vazia, nunca erro. Mensagens de `status@broadcast` e `@newsletter` são ignoradas.
Quando a mensagem traz o JID de telefone e o `@lid`, vale o de telefone.

**R6 — Rota pública com token.** `POST /whatsapp/webhook/:instanceId/:token`, fora de `/api/*`.
O whatsmiau recusa cabeçalho customizado em URL http, então o segredo vai na URL. O token é
comparado em tempo constante com o segredo cifrado da instância. Token errado ou instância
desconhecida: `404` igual nos dois casos. Corpo acima de 1 MB: `413`. Mais de 600 chamadas por
minuto por instância: `429`.

**R7 — Gravação idempotente.** Cada evento é aplicado numa transação:

- `message`: cria a conversa se faltar e grava a mensagem com `on conflict do nothing`. Repetir o
  mesmo webhook não duplica nada. Mensagem recebida (`from_me = false`) e ao vivo soma 1 em
  `unread_count`. Histórico não soma. A prévia e `last_message_at` só avançam quando a mensagem é
  mais nova que a última.
- `status`: atualiza o status só para a frente (`sent → delivered → read`).
- `edit`: troca o corpo e marca `edited_at`. `delete`: marca `deleted_at` e apaga o corpo.
- `contact`: grava o nome e atualiza o título das conversas sem título próprio.
- `connection`: `open` → `connected` (com `phone_jid` e `profile_name`), `connecting`,
  `close` → `disconnected`.

**R8 — Evento para rotinas.** Uma mensagem recebida, ao vivo e nova grava
`whatsapp.message.received` em `routine_event_outbox` (profundidade 0) com `conversationId`,
`messageId`, `jid`, `senderName`, `isGroup` e `body`. Como é o número pessoal do dono, o evento só é
gravado se houver rotina ativa que liste `whatsapp.message.received` explicitamente, e uma rotina
com a lista de eventos vazia ("qualquer evento") nunca casa com ele. O filtro `keyword` vale para
esse evento.

## Rotas do dono

**R9 — API.** Todas exigem dono da org (`requireOwner`):

- `GET /api/whatsapp`: estado (`unconfigured | none | disconnected | connecting | connected`),
  número e nome do perfil.
- `POST /api/whatsapp/connect`: cria a instância se faltar (com webhook para os eventos do R5,
  `readMessages`, `alwaysOnline` e `syncFullHistory` desligados) e devolve o QR code em
  `data:image/png;base64` e o código de pareamento, ou `connected: true`.
- `POST /api/whatsapp/logout`: desconecta a sessão no provedor e marca `disconnected`.
- `GET /api/whatsapp/conversations`: lista por `last_message_at` desc, até 200.
- `GET /api/whatsapp/conversations/:id/messages?before=`: até 100 mensagens, mais antigas antes.
- `POST /api/whatsapp/conversations/:id/read`: zera `unread_count`. Só local: nenhuma confirmação
  de leitura vai para o WhatsApp.

**R10 — Tempo real.** Cada gravação publica `whatsapp.updated` (`orgId`, `conversationId?`) só para
os donos, pelo WebSocket existente. A tela invalida as consultas de WhatsApp ao receber.

## Tela

**R11 — `/whatsapp`.** Item novo na navegação. Sem instância conectada, mostra o pareamento: botão
"Conectar", QR code, código de pareamento e o estado, atualizado sozinho. Conectado: lista de
conversas (título, prévia, hora, contador de não lidas, marca de grupo) e o histórico da conversa
aberta, com status de entrega, "editada" e "apagada". No celular, lista e conversa ficam em telas
separadas, com voltar. Abrir uma conversa zera o contador. Textos em PT-BR e EN-US.

## Critérios de aceite

- **A1** (R2): o compose fixa o whatsmiau por digest e nenhum serviço do WhatsApp declara `ports`;
  o Redis só está na rede interna.
- **A2** (R4): a migração cria as quatro tabelas com as restrições de unicidade e de valores.
- **A3** (R5): cada tipo de webhook do whatsmiau vira o evento certo; payload ruim vira lista vazia;
  `status@broadcast` é ignorado; JID de telefone vence `@lid`.
- **A4** (R1): o adaptador whatsmiau manda `apikey`, cria a instância com os eventos e as opções
  do R9 e traduz QR, estado e logout; o provedor falso segue o mesmo contrato.
- **A5** (R7): mensagem recebida cria conversa, soma não lida e repetir não duplica; histórico não
  soma; status só avança; edição e exclusão aparecem.
- **A6** (R8): mensagem recebida dispara uma rotina que escuta `whatsapp.message.received`, e não
  dispara rotina de "qualquer evento" nem quando ninguém escuta.
- **A7** (R6): token errado e instância desconhecida dão 404; token certo grava; corpo grande dá 413.
- **A8** (R9, R10): só o dono acessa; conectar cria a instância uma vez e devolve o QR; gravar
  publica `whatsapp.updated`.
- **A9** (R11): a tela mostra o pareamento, a lista e o histórico com status, e no celular separa
  lista e conversa.

## Correções (2026-12-21)

- Mensagem sem conteúdo (`message: {}`, `messageType: "unknown"`, só `protocolMessage`,
  `senderKeyDistributionMessage` ou `messageContextInfo`) é descartada pelo normalizador e não cria
  conversa; `deviceSentMessage`, `ephemeralMessage`, `viewOnce*` e `editedMessage` são desembrulhados.
  A migração `0060_whatsapp_drop_empty` apaga as mensagens `other` vazias já gravadas e as conversas
  que ficaram sem mensagem, sem fila de envio, sem dono e sem acesso de agente.
- `@g.us` sempre vence em `pickJid` (remoteJid ou remoteLid); o remetente de grupo prefere o JID de
  telefone (`participant`, `participantAlt`, `participantLid`).
- Nome de grupo: `fetchGroups` (`GET /v1/group/fetchAllGroups/{instance}`) ao conectar e `groupInfo`
  (`GET /v1/group/findGroupInfos/{instance}?groupJid=`) quando nasce um grupo sem título; falha só vai
  para o log. O whatsmiau não tem endpoint de lista de contatos.
- `contacts.upsert` aceita `name`/`fullName`/`verifiedName`/`firstName`/`pushName`/`notify` e
  `id`/`jid`/`remoteJid`; nome salvo sobrescreve o título, nome público só preenche título vazio.
  `pushName` de mensagem minha (dono) nunca vira título.
