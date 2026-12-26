# WhatsApp · Caixa de atendimento (GUI-62)

Base: `claude/conversas-entre-agentes` (21/12/2026). Migrações reservadas: 0069 a 0072 (GUI-53 usa 0061–0064,
GUI-61 usa 0065–0068). Esta fatia usa `0069_whatsapp_inbox`.

## Problema

Com a tela de conversas e o dono por conversa (GUI-54), uma pessoa dá conta. Quando houver clientes e mais de uma
pessoa ou agente atendendo, falta uma fila: em que pé está cada conversa, quem responde, até quando, o que o time
anotou e quanto tempo leva para responder.

## Fora de escopo

- E-mail e outros canais (`docs/produto.md`).
- Resumo com modelo: o resumo ao resolver é montado por regra, sem modelo (como o resumo do dia da GUI-55).
- Ferramenta do agente para resolver a conversa sozinho. O agente responde; quem resolve é uma pessoa.
- Pareamento e envio reais: tudo testado com o provedor falso.

## Conceitos

- **Atendimento (ciclo)**: vai da primeira mensagem do contato até a conversa ser resolvida. Uma mensagem nova do
  contato numa conversa resolvida abre outro ciclo. Ciclos ficam em `whatsapp_inbox_cycles` e alimentam as métricas.
- **Responsável**: uma pessoa da org (membro) ou um agente. Agente responsável é o mesmo dono da GUI-54
  (`owner_kind = agent`), então ele responde pela fila de envio de sempre. Pessoa responsável marca
  `owner_kind = me` e grava `assignee_member_id`.
- **Prazo de resposta**: minutos definidos por org (`whatsapp_instances.response_sla_minutes`, padrão 30).

## Requisitos

- **R1 · Entrada na fila.** Mensagem ao vivo do contato, em conversa individual e não privada, põe a conversa na
  caixa como `open`. Se a conversa nunca esteve na caixa ou estava `resolved`, abre um ciclo novo. Se estava
  `waiting`, volta para `open` no mesmo ciclo. Grupos, conversas privadas e histórico importado não entram.
- **R2 · Estados.** `open` (aberta), `waiting` (esperando cliente) e `resolved` (resolvida). Quem atende muda o
  estado à mão. `waiting` e `resolved` param o prazo.
- **R3 · Atribuição.** O dono da org atribui a conversa a um membro da org ou a um agente (não apagado), ou tira o
  responsável. Atribuir a agente segue as regras da GUI-54 (conversa privada recusa; agente ganha acesso com
  aprovação). Atribuir a pessoa tira a conversa do agente e cancela os envios pendentes dele.
- **R4 · Prazo e alerta.** Ao entrar mensagem do contato sem prazo correndo, o prazo vira `agora + SLA`. A primeira
  resposta (pela tela, pelo agente ou pelo celular) limpa o prazo. O ciclo do servidor acha conversas `open` com
  prazo vencido e sem alerta, marca o alerta e publica `whatsapp.inbox_overdue`. O push vai ao responsável quando é
  pessoa; quando é agente ou ninguém, vai aos donos da org. Um alerta por prazo.
- **R5 · Notas internas.** Notas ficam em `whatsapp_inbox_notes`, separadas das mensagens. Nunca entram na fila de
  envio, nunca são enviadas ao contato e não entram no histórico que o agente lê. Até 2000 caracteres. Quem
  escreveu, ou o dono da org, apaga.
- **R6 · Etiquetas.** Até 10 etiquetas por conversa, 1 a 32 caracteres cada, sem repetir (ignora maiúsculas).
- **R7 · Resumo ao resolver.** Resolver fecha o ciclo e grava um resumo por regra: o que o contato pediu (primeira
  mensagem do ciclo), a última resposta, número de mensagens, tempo da primeira resposta e quem resolveu.
- **R8 · Métricas.** Para um período (padrão 7 dias): tempo médio e mediano da primeira resposta, ciclos resolvidos,
  ciclos resolvidos só pelo agente (o agente respondeu e nenhuma pessoa respondeu) e a taxa, além dos totais atuais
  de abertas, esperando e atrasadas.
- **R9 · Acesso.** O dono da org vê e mexe em tudo. Um membro que não é dono vê só as conversas atribuídas a ele:
  lê as mensagens, responde, muda estado e etiquetas e escreve notas. Só o dono atribui e muda o SLA.
- **R10 · Tela.** Página "Atendimento" (`/atendimento`) com a fila (filtros: abertas, esperando, resolvidas,
  minhas, atrasadas), painel de métricas, conversa com responsável, estado, prazo, etiquetas, notas e resumo.
  PT-BR e EN-US, claro e escuro, desktop e celular.

## Critérios de aceite

- **A1** (R1): mensagem ao vivo do contato cria o ciclo e deixa a conversa `open` com prazo; grupo, privada e
  histórico não entram.
- **A2** (R1, R2): conversa `waiting` volta a `open` no mesmo ciclo; `resolved` abre ciclo novo.
- **A3** (R3): atribuir a membro grava o responsável e tira o agente (envios pendentes do agente cancelados);
  atribuir a agente usa o dono da GUI-54; membro de outra org ou agente apagado é recusado.
- **A4** (R4): a primeira resposta enviada limpa o prazo e grava a primeira resposta no ciclo (pessoa ou agente);
  resposta pelo celular conta como pessoa.
- **A5** (R4): prazo vencido gera um alerta só, para o responsável certo; conversa `waiting` não gera alerta.
- **A6** (R5): nota interna nunca vira envio (fila vazia, provedor sem chamadas) e não aparece no histórico do agente.
- **A7** (R6): etiquetas inválidas, repetidas ou demais são recusadas.
- **A8** (R7): resolver grava o resumo e fecha o ciclo; quem resolveu fica registrado.
- **A9** (R8): métricas calculam tempo da primeira resposta e taxa de resolução pelo agente.
- **A10** (R9): membro não dono só vê e mexe nas conversas atribuídas a ele; não atribui nem muda o SLA.
- **A11** (R10): a tela mostra a fila com filtros, métricas, prazo atrasado, notas e resumo, e chama as rotas
  certas ao atribuir, mudar estado, etiquetar e anotar.

## Dados (migração 0069)

- `whatsapp_conversations`: `inbox_status` (`open`/`waiting`/`resolved`, nulo = fora da caixa),
  `inbox_cycle_id`, `assignee_member_id` (FK `members`, `set null`), `response_due_at`, `sla_alerted_at`,
  `tags` (jsonb, lista).
- `whatsapp_inbox_cycles`: `opened_at`, `first_response_at`, `first_response_by` (`member`/`agent`),
  `member_replied`, `agent_replied`, `resolved_at`, `resolved_by_member_id`, `resolved_by_agent_only`, `summary`.
- `whatsapp_inbox_notes`: `conversation_id`, `member_id`, `body`, `created_at`.
- `whatsapp_instances.response_sla_minutes` (1 a 10080, padrão 30).

## Rotas

- `GET /api/orgs/:orgId/whatsapp/inbox?filter=open|waiting|resolved|mine|overdue`
- `GET /api/orgs/:orgId/whatsapp/inbox/metrics?days=7`
- `GET /api/orgs/:orgId/whatsapp/inbox/members` (dono; quem pode receber conversa)
- `PATCH /api/orgs/:orgId/whatsapp/inbox/:conversationId` (`status`, `assignee`, `tags`)
- `GET|POST /api/orgs/:orgId/whatsapp/inbox/:conversationId/notes`, `DELETE …/notes/:noteId`
- `PATCH /api/orgs/:orgId/whatsapp/settings` aceita `responseSlaMinutes` (dono).
- Leitura de mensagens, envio de texto e mídia, mídia e fila da conversa passam a aceitar o membro responsável.
