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
- Tarefa atribuída a um time: definir a regra de quem executa (ex.: o agente líder do time distribui; ou o primeiro disponível).
  **Decisão pendente do produto**: quem pega a tarefa de um time?
- Aparece na lateral (seção Agentes → Times), no seletor "Atribuir a" e como coluna na visão por responsável.

## 3. Subtarefas

- Uma tarefa pode ter **subtarefas** (lista ordenada). Cada subtarefa é **uma tarefa** com `parent_id`, com título, responsável
  próprio (pode ser outro agente) e estado.
- Profundidade: **1 nível** por ora (subtarefa não tem subtarefa).
- Progresso da tarefa-mãe mostra `feitas/total` de subtarefas além dos critérios de aceite.
- Regra de conclusão (a definir): a tarefa-mãe só pode ir a "Em revisão" quando todas as subtarefas estiverem concluídas? (sugestão: sim, com exceção manual).
- Subtarefa impedida deve sinalizar a mãe como impedida ou "com impedimento filho".

## 4. Visões do quadro de tarefas (front, sem mudança de modelo além dos itens acima)

- **Por status** (4 colunas) e **Por responsável** (uma coluna por agente/time/pessoa) — alternável.
- Painel lateral direito com Detalhes e Atividade; clicar no cartão **não altera** o cartão do quadro.
