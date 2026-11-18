# Pedidos de produto/modelo ao agente principal

> Origem: conversa de design (branch `design-telas`), 2026-11-18. São regras **novas** que o desenho de telas assume
> e que **ainda não existem** no desenvolvimento principal. Decididas pelo dono do produto.

## 1. Tarefas não pertencem a um canal

Hoje a tarefa tem `channel_id` e o quadro filtra por canal. Nova regra:

- Uma tarefa é **atribuída a um agente, a um time ou a uma pessoa** (responsável). Não é "do canal".
- Pode guardar a **origem** (conversa/canal/mensagem onde nasceu) apenas como link informativo opcional
  ("Criada a partir de uma conversa em #geral · Ver conversa"). Origem não restringe visibilidade nem filtro.
- Filtros e agrupamentos da tela Tarefas passam a ser por **responsável** (agente/time/pessoa), status e "minhas pendências" — não por canal.
- "Nova tarefa" deixa de pedir canal; pede **Atribuir a** (agentes, times, pessoas) e **Verificador**.

Impacto provável: migração (`channel_id` → `origem_channel_id`/`origem_message_id` nulos, `assignee` polimórfico),
API de listagem/filtros, eventos de tempo real da tarefa, regras de quem é acionado quando a tarefa é de um time.

## 2. Times (entidade nova)

- **Time** = grupo nomeado de agentes (ex.: "Time Dev", "Time Conteúdo"), com avatar próprio (quadrado arredondado, para diferir dos agentes).
- **Decidido:** tarefa atribuída a um time é recebida pelo **líder do time**, que **distribui** (cria/atribui subtarefas a membros do time ou a outros).
  O time precisa, portanto, de um campo `leader_agent_id`.
- Aparece na lateral (seção Agentes → Times), no seletor "Atribuir a" e como coluna na visão por responsável.

## 3. Subtarefas

- **Decidido:** uma subtarefa **tem a mesma estrutura de uma tarefa** (título, descrição, responsável, verificador, critérios de aceite,
  estado, impedimento, origem). Modelo: tarefa com `parent_id`. O painel de detalhes é o mesmo; a subtarefa abre com trilha "← tarefa-mãe".
- Como é uma tarefa completa, **pode ter subtarefas próprias** (aninhamento; a UI mostra a árvore e aceita pelo menos 3 níveis).
- Progresso da mãe mostra `filhas concluídas/total` além dos critérios.
- **Decidido:** a tarefa-mãe **pode ir para "Em revisão" a qualquer momento**, e o **status das filhas acompanha** a mãe (propagação da mudança de
  status da mãe para as filhas). *Interpretação a confirmar:* ao mover a mãe para "Em revisão", as filhas abertas também vão para "Em revisão";
  filhas já concluídas permanecem concluídas. Impedida/Concluída seguem a mesma ideia a definir.
- Subtarefa impedida deve sinalizar a mãe com "impedimento em subtarefa".
- No quadro, subtarefas ficam ocultas por padrão e aparecem como cartões ao ligar "↳ Subtarefas" (cada uma com o selo "↳ nome da mãe").

## 4. Visões do quadro de tarefas (front, sem mudança de modelo além dos itens acima)

- **Por status** (4 colunas) e **Por responsável** (uma coluna por agente/time/pessoa) — alternável.
- Painel lateral direito com Detalhes e Atividade; clicar no cartão **não altera** o cartão do quadro.
