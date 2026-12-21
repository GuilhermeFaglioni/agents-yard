# WhatsApp local · fatia 3 — resumos e avisos (GUI-55)

## Objetivo

O dono fica sabendo do que foi conversado sem abrir o celular: pede o resumo de uma conversa no chat,
vê o resumo do dia no "Meu dia" no horário escolhido e recebe push na hora quando uma mensagem
precisa dele. Conversas privadas nunca vão ao modelo.

## Modelo de dados

**R1 — Migração aditiva `0055_whatsapp_digest`.**

- `whatsapp_conversations.is_private` (padrão `false`).
- `whatsapp_messages.attention` (`jsonb`, lista de motivos, padrão `[]`).
- `whatsapp_instances.digest_hour` (0 a 23, padrão 20), no fuso da org.
- `push_subscriptions.notify_whatsapp` (padrão `true`).

## Privacidade

**R2 — Conversa privada.** Marcar uma conversa como privada desliga o acesso dos agentes (`none`),
solta o agente dono (vira `me`) e cancela os envios de agente pendentes. Conversa privada fica fora
de: ferramentas do agente (nem leitura), tarefas de resposta, eventos de rotina, classificador,
push e resumo diário. Na tela, ela continua visível para o dono.

## Resumo quando o dono pede

**R3 — Leitura a pedido do dono.** `whatsapp_read_conversation` também alcança conversas não
privadas sem acesso de agente quando a execução nasceu de uma mensagem do próprio dono da org
(menção, DM ou chefe). É assim que "o que a Maria falou hoje?" funciona: o agente lê o período e
resume. Envio continua exigindo a conversa liberada.

## Classificador e push

**R4 — Classificador barato** (`classifyWhatsappAttention`, puro, sem modelo): marca mensagens
recebidas ao vivo, de conversas não privadas, com os motivos `question` (pergunta direta),
`complaint` (reclamação), `deadline` (prazo ou urgência) e `quote` (pedido de orçamento ou preço).

**R5 — Push.** Mensagem marcada de contato (não grupo) publica `whatsapp.attention` só com ids. O
despachante de push manda aos donos da org que deixaram "WhatsApp" ligado, com o nome do contato e
um trecho da mensagem só quando a pré-visualização está ligada. No máximo um push por conversa a
cada 5 minutos.

## Resumo diário

**R6 — Resumo do dia** (`buildWhatsappDigest`, sem modelo): para o dia no fuso da org, por
conversa não privada: mensagens recebidas e enviadas, se a última mensagem é do contato (sem
resposta), e as mensagens marcadas com motivo e trecho. Ordena primeiro o que precisa do dono.

**R7 — Rotas.** `GET /api/orgs/:orgId/whatsapp/digest?date=AAAA-MM-DD` (só o dono) devolve o resumo,
`digestHour` e `ready` (o horário já passou hoje, ou a data é anterior). `PATCH
/api/orgs/:orgId/whatsapp/settings` troca `digestHour`. `PATCH .../conversations/:id` aceita
`isPrivate`.

**R8 — Tela.** O "Meu dia" mostra o cartão "WhatsApp hoje" quando `ready`, só para o dono. A tela do
WhatsApp ganha o horário do resumo, o interruptor "Privada" por conversa e um selo nas mensagens
marcadas. As preferências de notificação ganham "WhatsApp".

## Critérios de aceite

- **A1** (R4): o classificador marca pergunta, reclamação, prazo e orçamento, e não marca conversa
  comum.
- **A2** (R2, R4, R5): mensagem marcada gera `whatsapp.attention`; em conversa privada, nada é
  marcado, nenhum evento de rotina nasce e nenhuma tarefa de agente é criada.
- **A3** (R5): o despachante manda push só aos donos com WhatsApp ligado e respeita a
  pré-visualização.
- **A4** (R6, R7): o resumo do dia conta por conversa, marca as sem resposta, deixa as privadas de
  fora e só fica `ready` depois do horário.
- **A5** (R3): o agente lê uma conversa sem acesso quando o dono pediu, e não lê quando a execução
  veio de outra pessoa ou a conversa é privada.
- **A6** (R8): o "Meu dia" mostra o cartão quando pronto; a tela marca conversa como privada e troca
  o horário.
