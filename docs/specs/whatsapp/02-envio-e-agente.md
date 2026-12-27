# WhatsApp local · fatia 2 — envio pela tela e agente respondendo com aprovação (GUI-54)

## Objetivo

O dono responde pela tela `/whatsapp` (agora ou agendado) e pode entregar uma conversa a um agente.
Numa conversa de agente, as mensagens do contato viram uma tarefa para o agente, que responde por
ferramentas do gateway com política própria. O padrão continua rígido: nenhuma conversa fala com
agente até o dono liberar, uma por uma.

## Fora de escopo

- Mídia (GUI-56), resumos e avisos (GUI-55).
- Envio real nos testes: tudo usa o provedor fake e mocks do HTTP do whatsmiau.

## Modelo de dados

**R1 — Migração aditiva `0054_whatsapp_agents`.**

- `whatsapp_conversations` ganha `owner_kind` (`none | me | agent`, padrão `none`),
  `owner_agent_id` (agente da org, obrigatório só quando `owner_kind = agent`), `agent_access`
  (`none | approval | auto`, padrão `none`), `reply_due_at` (fim da janela de agrupamento) e
  `replied_through` (última mensagem do contato já entregue ao agente).
- `whatsapp_contacts` ganha `notes` (memória do contato, até 2000 caracteres, editada pelo dono).
- Tabela nova `whatsapp_outbox`: `conversation_id`, `kind` (`text | read`), `body` (até 4096),
  `status` (`pending_approval | scheduled | sending | sent | failed | canceled`), `origin`
  (`member | agent`), `member_id`, `agent_id`, `run_id`, `approval_id`, `scheduled_at`, `sent_at`,
  `provider_message_id`, `error_code`, `created_at`.

## Lista permitida e limites

**R2 — Lista permitida.** Um agente só alcança conversas com `agent_access` diferente de `none`.
Fora disso, as ferramentas recusam com `not_allowed`. Conversas de grupo nunca têm envio automático.

**R3 — Limites.** Todo envio de texto (do dono ou de agente) conta para um limite por minuto e por
dia da org. Padrões: 6 por minuto e 200 por dia (`WHATSAPP_SEND_PER_MINUTE`,
`WHATSAPP_SEND_PER_DAY`). Acima do limite, o envio do dono responde `429` e o do agente é recusado.
Na fila, um envio que estoura o minuto espera; um que estoura o dia falha com `daily_limit`.

## Envio

**R4 — Provedor.** `WhatsappProvider` ganha `sendText(instance, { jid, text, delayMs })`, que
devolve o id da mensagem, e `markRead(instance, { jid, ids })`. No whatsmiau:
`POST /v1/message/sendText/{instance}` com `{ number, text, delay }` e
`POST /v1/chat/markMessageAsRead/{instance}` com `{ readMessages: [{ remoteJid, fromMe, id }] }`,
ambos com o cabeçalho `apikey`. O formato segue o da Evolution API v2, que o whatsmiau imita; vale
conferir com a instância real.

**R5 — Fila.** `processWhatsappOutbox` pega os envios vencidos (`scheduled` com `scheduled_at` no
passado), confere a conexão e os limites, chama o provedor e grava a mensagem enviada como
`from_me` com o id do provedor (o eco do webhook não duplica). Envios `pending_approval` viram
`scheduled` quando a aprovação é aprovada e `canceled` quando é negada ou vence. O servidor roda a
fila a cada 3 s.

**R6 — Atraso de digitação.** O envio de agente leva `delay` proporcional ao texto (40 ms por
caractere, entre 1 e 8 s), para o contato ver "digitando".

## Dono da conversa

**R7 — Dono.** `PATCH /api/orgs/:orgId/whatsapp/conversations/:id` (só o dono da org) troca
`ownerKind`, `ownerAgentId`, `agentAccess` e `contactNotes`. Entregar a um agente sem acesso liga
`approval`. Assumir (`ownerKind = me`) ou soltar (`none`) cancela os envios de agente pendentes da
conversa e limpa a janela de agrupamento.

**R8 — Mensagem do contato vira tarefa.** Numa conversa de agente, cada mensagem nova do contato
(ao vivo, não histórico) empurra `reply_due_at` para 8 s depois. Quando a janela fecha,
`processWhatsappAgentReplies` cria uma tarefa para o agente dono com o histórico recente (até 20
mensagens, marcadas como conteúdo de terceiros), a memória do contato e as instruções de resposta.
A tarefa nasce com origem `app_event` e some do canal (`hidden`).
Uma resposta por vez (27/12/2026): com o agente ainda trabalhando numa resposta desta conversa, a janela é adiada; se a
resposta anterior espera aprovação de envio, a tarefa dela é cancelada (e o pedido vence) e a nova responde tudo junto.

## Ferramentas no gateway

**R9 — Ferramentas.** Disponíveis em runs que não são de verificação, quando a org tem alguma
conversa liberada: `whatsapp_send_text` (`conversationId` ou `contact`, `text`),
`whatsapp_mark_read` e `whatsapp_read_conversation` (`since`, `until`, `limit`).
`contact` procura pelo nome; mais de um resultado devolve a lista para o agente escolher.

**R10 — Política de envio** (`whatsappSendPolicy`, pura):

1. conversa fora da lista → recusa `not_allowed`;
2. acima do limite → recusa `rate_limited`;
3. grupo → aprovação;
4. contato sem nenhuma mensagem nossa → aprovação, risco alto (`first_contact`), menos quando a conversa é deste
   agente com acesso automático: o dono já liberou esse contato (27/12/2026);
5. assunto sensível (dinheiro, pagamento, Pix, senha, contrato, saúde, jurídico, endereço, dados
   pessoais) → aprovação, risco alto (`sensitive`);
6. acesso `approval`, ou conversa que não é deste agente → aprovação;
7. senão, envio direto.

A aprovação usa o cartão existente, decidido só pelo dono da org (`decider_scope = owner`). Aprovado, quem envia é a
fila: a retomada diz isso ao agente, e repetir o mesmo envio na mesma execução não gera outro envio nem outro pedido,
mesmo em chamadas simultâneas.

**R11 — Dúvida vira pergunta.** As instruções da tarefa mandam o agente usar `ask_user` quando
estiver em dúvida ou o assunto for sensível, em vez de responder ao contato.

## Tela

**R12 — Caixa de envio.** A conversa ganha caixa de texto com Enviar e Agendar (data e hora), a
lista de envios agendados ou aguardando aprovação com Cancelar, e no cabeçalho o dono (Ninguém,
Eu, agentes) e o acesso dos agentes (Bloqueado, Com aprovação, Automático), com Assumir e Devolver.

## Critérios de aceite

- **A1** (R4): o adaptador whatsmiau manda `sendText` e `markMessageAsRead` no formato acima e lê
  o id devolvido.
- **A2** (R3, R5): enviar pela rota grava na fila, a fila chama o provedor e a mensagem aparece como
  enviada; o eco do webhook não duplica.
- **A3** (R3): acima do limite por minuto ou por dia, a rota responde `429` e a ferramenta recusa.
- **A4** (R10): política: fora da lista recusa; primeiro contato, grupo, sensível e acesso com
  aprovação pedem aprovação; acesso automático em conversa do agente envia direto.
- **A5** (R5, R10): a aprovação aprovada libera o envio; negada cancela.
- **A6** (R8): mensagens seguidas do contato numa conversa de agente geram uma tarefa só, depois da
  janela; numa conversa que não é de agente, nenhuma.
- **A7** (R7): assumir a conversa cancela os envios pendentes do agente e nenhuma tarefa nova nasce.
- **A8** (R12): a tela envia, agenda, cancela e troca dono e acesso.
- **A10** (R10): no automático, a primeira resposta a um contato sai sem aprovação; assunto sensível continua pedindo.
- **A11** (R10): depois da aprovação, a retomada manda não reenviar, e repetir o envio na mesma execução não duplica.
- **A12** (R8): mensagem nova durante a resposta adia a tarefa; com envio esperando aprovação, a tarefa nova substitui a
  anterior e só um pedido fica de pé.
- **A9** (R5): envio agendado só sai depois da hora marcada.
