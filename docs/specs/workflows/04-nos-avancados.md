# Workflows · 04 · Para cada, Juntar, Subworkflow e tratamento de erro (GUI-52)

## Objetivo

Os nós que tornam o motor "hardcore" e o tratamento de erro no estilo do n8n: repetir um trecho para cada item
com concorrência, abrir ramos e juntar (todos ou o primeiro), chamar outro workflow com limite de profundidade,
tentar de novo por nó, seguir por uma porta de erro e disparar um workflow de erro.

## Fora de escopo

Decidir com IA, Ferramenta, Aprovação humana e Mensagem: viram issue própria (cada um mexe em outra parte do
produto: gateway de ferramentas, cartões de aprovação, canais). Cancelar uma execução pela tela.

## Decisões

- **Paralelo = qualquer nó com mais de uma seta de saída** (o motor já roda todas, GUI-49). O nó novo é o
  **Juntar** (`join`), com `mode: 'all' | 'first'`. Ele tem um passo só por execução (`dedupe_key`
  `<run>:join:<nó>`); cada chegada grava `input.arrivals[<nó de origem>]`.
  - `all`: segue quando chegaram todas as setas de entrada, ou quando nada mais está aberto na execução (ramo
    que uma Condição não tomou não trava o Juntar). Saída: `{ arrivals }`.
  - `first`: segue na primeira chegada e cancela os outros ramos (passos abertos viram `skipped`; tarefas de
    agente abertas são canceladas). Saída: `{ from, value }`.
- **Subworkflow** (`subworkflow`, `workflowId`, `input?` expressão): cria uma execução filha
  (`workflow_runs.parent_step_id`, `depth = pai + 1`) da versão publicada do outro workflow e espera.
  Profundidade máxima 5: além disso o passo falha com `max_depth`. Saída: a saída do último passo concluído da
  filha. Filha que falha faz o passo falhar com `subworkflow_failed`.
- **Para cada** (`forEach`, `items` expressão que dá uma lista, `workflowId`, `concurrency` 1–20): cada item roda
  como execução filha do workflow indicado, com entrada `{ item, index }`, no máximo `concurrency` ao mesmo tempo
  (índice único `(parent_step_id, item_index)` impede filha duplicada). Até 200 itens. Saída
  `{ results }` na ordem dos itens. Item que falha faz o passo falhar com `item_failed`.
- **Tentar de novo por nó**: `retry: { max: 1–5, delaySeconds: 1–86400 }` em qualquer nó. Um passo que falha cria
  um passo novo do mesmo nó com a mesma entrada, `attempt + 1` e `wait_until = agora + intervalo`.
- **Continuar em falha**: `onError: 'continue'` faz a falha esgotada seguir pelas setas `branch: 'error'` do nó,
  com entrada `{ errorCode, output }`; sem seta de erro, aquele ramo só termina. A execução não falha por ele.
- **Workflow de erro**: `errorWorkflowId` na definição. Quando uma execução de topo falha, o motor inicia uma
  execução do workflow de erro (`trigger_kind = 'error'`) com `{ workflowId, runId, nodeId, errorCode }`.
  Execução de erro não dispara outro workflow de erro.
- Migração `0050`: `workflow_runs.parent_step_id`, `depth`, `item_index` (+ índice único parcial) e
  `workflow_run_steps.attempt`.

## Contratos

- Protocolo: nós `join`, `subworkflow`, `forEach`; campos `retry` e `onError` em qualquer nó; aresta
  `branch: 'error'` só de nó com `onError: 'continue'`; `errorWorkflowId` na definição.
  Constantes `WORKFLOW_MAX_DEPTH = 5`, `WORKFLOW_FOREACH_MAX_ITEMS = 200`.
- Web: os nós novos no canvas (paleta e painel), campos de tentativa e de falha no painel, saída de erro no nó e
  o workflow de erro no editor.

## Requisitos

- R1 Para cada respeita a concorrência e junta os resultados na ordem.
- R2 Juntar `first` segue na primeira chegada e cancela os outros ramos; `all` espera todas as chegadas possíveis.
- R3 Falha tenta de novo conforme configurado; esgotada, segue pela porta de erro ou falha a execução e dispara o
  workflow de erro.
- R4 Subworkflow espera a filha e devolve a saída dela; além da profundidade máxima falha com mensagem clara.
- R5 O protocolo valida os nós e campos novos.
- R6 O canvas cria e configura os nós novos.

## Critérios de aceite

- A1 (R5) Definição com os nós novos válida passa; concorrência fora de 1–20, `retry.max` fora de 1–5, seta de
  erro sem `onError: 'continue'` e Juntar com modo desconhecido são recusados.
- A2 (R1) Para cada sobre 20 itens com concorrência 3 nunca tem mais de 3 filhas rodando e junta 20 resultados
  na ordem.
- A3 (R2) Juntar `first` com dois ramos (Esperar 1 min e Esperar 1 dia) segue com o primeiro e o outro fica `skipped`.
- A4 (R2) Juntar `all` espera os dois ramos; com um ramo cortado por Condição, segue quando nada mais está aberto.
- A5 (R3) Nó com `retry.max = 2` que falha roda três vezes e, esgotado com `onError: 'continue'`, segue pela porta
  de erro com o código; a execução termina `succeeded`.
- A6 (R3) Sem `onError`, a falha esgotada falha a execução e inicia o workflow de erro com o contexto.
- A7 (R4) Subworkflow devolve a saída da filha; um workflow que chama a si mesmo falha no sexto nível com
  `max_depth`.
- A8 (R6) No canvas, adicionar Para cada, Juntar e Subworkflow e configurar tentativa e falha gera definição válida.
