# Passo 15 · 08 — Decisões do agente visíveis onde a pessoa está

## Problema (27/12/2026)

Mensagem recebida numa conversa de WhatsApp de um agente vira tarefa **sem canal** (`processWhatsappAgentReplies`).
O pedido de aprovação dessa tarefa só tinha cartão em "Meu dia". A lateral e a tela do WhatsApp diziam "aguardando sua
aprovação", mas a conversa com o agente, o painel da tarefa (destino do push) e a tela do WhatsApp não davam como
aprovar, e `GET /approvals/pending` exigia canal. O agente ficava parado até o pedido vencer (24 h). As perguntas
(`ask_user`) dessas tarefas tinham o mesmo problema.

## Requisitos

- **R1** Na DM com o agente, os pedidos de aprovação e as perguntas pendentes dele que não são daquela DM aparecem acima
  da caixa de texto, com o mesmo cartão do chat e "Abrir tarefa" quando houver tarefa. Os da própria DM continuam só na
  conversa.
- **R2** O painel da tarefa (Detalhes e Atividade) mostra no topo os pedidos e as perguntas pendentes dela e das
  subtarefas.
- **R3** Na conversa de WhatsApp, o envio que espera aprovação mostra o texto inteiro com **Aprovar** e **Negar** no lugar
  de Cancelar (cancelar deixava o agente esperando). Decidido, os botões somem; se falhar, aparece erro e dá para tentar
  de novo. Se já foi decidido em outro lugar (409), a lista é relida. Envio de arquivo também aparece na lista.
- **R4** `GET /approvals/pending` inclui aprovações sem canal que a pessoa pode decidir, com `taskId`; a paleta leva à
  tarefa, ao canal ou a "Meu dia". `add_rule` sem canal continua fora (ninguém pode decidir).
- **R4b** `GET /decisions?agentId=|taskId=` devolve o que a pessoa pode decidir de um agente ou de uma tarefa e suas
  descendentes, com o recorte antes do limite. A tarefa exige a visibilidade de sempre. É a fonte da DM e do painel.
- **R5** Quem pode decidir não muda: o servidor segue a regra de `decideApproval`; WhatsApp só o dono da org.
- **R6** Tudo atualiza em tempo real pelos eventos que já existem (`approval.updated`, `question.updated`) e ao
  reconectar. O aviso da aprovação de WhatsApp só sai com o envio já gravado na fila.

## Aceite

- **A1** (R1) DM mostra o pedido de uma tarefa sem canal, aprova pela API e o cartão some; pedido da própria DM ou de outro
  agente não aparece ali.
- **A2** (R1) Pergunta de tarefa sem canal aparece na DM e pode ser respondida.
- **A3** (R2) Painel mostra o pedido da tarefa nas duas abas .
- **A4** (R3) WhatsApp: Aprovar e Negar chamam a decisão; Cancelar não aparece; erro permite nova tentativa.
- **A5** (R3) Envio de arquivo pendente está na lista da conversa.
- **A6** (R4, R5) Dono vê a aprovação sem canal com `taskId`; membro comum não.
- **A7** (R4) A paleta abre a tarefa quando não há canal.
- **A8** (R6) `approval.updated` relê os envios do WhatsApp e a paleta.
- **A9** (R6) No aviso da aprovação de WhatsApp o envio já está na fila.
- **A10** (R3) Falha ao ler a fila aparece com "Tentar de novo"; decidido, a linha diz que está atualizando.
- **A11** (R4b) O recorte por tarefa inclui netas e não é cortado por pedidos mais antigos de outras.

Sem wireframe novo: reaproveita os cartões do `05-estados-chat.html` e a fila do WhatsApp.
