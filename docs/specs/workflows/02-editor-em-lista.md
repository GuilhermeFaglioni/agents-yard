# Workflows · 02 · Editor em lista, linha do tempo e rotinas como workflows de um passo (GUI-51)

## Objetivo

Montar e editar um workflow pela web, sem JSON, como uma lista vertical de passos que funciona no celular;
publicar cria versão nova; cada execução mostra a linha do tempo por nó (entrada, saída, estado) com
"reexecutar a partir deste passo". As rotinas existentes aparecem como workflows de um passo.

## Fora de escopo

Canvas (GUI-60), nós avançados e workflow de erro (GUI-52), gatilhos webhook e de evento em workflows
(as rotinas continuam cobrindo esses gatilhos), realtime (a tela recarrega por intervalo enquanto há execução aberta).

## Decisões

- **Rotinas continuam como tela própria e simples** (pergunta aberta do roteiro). Mover os dados das rotinas
  para as tabelas de workflow trocaria o motor que dispara webhook, evento, horário e acompanhamento, e o risco
  de uma rotina deixar de disparar é maior que o ganho. A tela de workflows lista cada rotina como um workflow
  de um nó Agente (gatilho, agente e título), com link para a rotina. O histórico fica onde está. Assim "toda
  rotina continua disparando igual" vale por construção.
- **Lista como forma canônica do editor**: a lista é uma sequência de passos; um passo Condição tem dois ramos
  (sim/não), cada um com sua própria lista. O modelo converte lista ↔ definição (`nodes` + `edges`) sem perder
  nada que a lista sabe representar. Uma definição que a lista não representa (grafo com junção, vinda do canvas
  da GUI-60) abre só para leitura com aviso.
- **Entrada do passo gravada**: coluna `input` em `workflow_run_steps` (migração 0049). Entrada do primeiro nó é
  a entrada da execução; dos demais, a saída do passo anterior.
- **Reexecutar a partir de um passo**: só em execução terminada (sucesso ou falha). Reabre a mesma execução
  (status `running`), cria um passo novo para o nó com a mesma entrada do passo escolhido e segue o grafo dali.
  O limite de passos conta também os passos novos.

## Contratos

- `POST /api/orgs/:orgId/workflow-runs/:runId/steps/:stepId/retry` (owner) → 202 `{ run }`;
  409 `run_active` se a execução ainda roda; 404 se não existe.
- `GET /workflow-runs/:runId` devolve `input` em cada passo.
- Web: rotas `/workflows` e `/workflows/$workflowId`; item "Workflows" na barra lateral (seção de trabalho).

## Requisitos

- R1 O modelo de lista adiciona, remove, reordena e configura passos (Agente, Esperar, Condição) e ramos de Condição.
- R2 Lista → definição gera ids estáveis, arestas sequenciais e arestas `branch` true/false da Condição; definição
  → lista é o inverso para tudo que a lista gera.
- R3 Publicar envia a definição; a tela mostra a versão ativa.
- R4 A execução mostra cada passo com estado, entrada e saída, em ordem.
- R5 Reexecutar a partir de um passo reabre a execução e roda o nó de novo com a mesma entrada.
- R6 Rotinas aparecem na lista de workflows como um passo Agente, com link para a rotina.
- R7 A tela funciona em 375 px de largura sem rolagem horizontal (lista vertical, campos em coluna).

## Critérios de aceite

- A1 (R1, R2) Montar Agente → Condição (sim: Agente; não: Esperar) e converter para definição válida pelo
  `validateWorkflowDefinition`; converter de volta dá a mesma lista.
- A2 (R1) Mover um passo para cima e para baixo e remover; os ramos acompanham a Condição.
- A3 (R2) Definição com junção (dois nós apontando para o mesmo) é marcada como não representável.
- A4 (R4) Passos gravam `input`: o primeiro recebe a entrada da execução, o seguinte a saída do anterior.
- A5 (R5) Reexecutar um passo de execução que falhou reabre a execução, roda o nó com a mesma entrada e a
  execução termina com sucesso; em execução ativa responde 409 `run_active`.
- A6 (R3, R4) A tela cria pela web o workflow de exemplo de três nós, publica, dispara e mostra a linha do tempo.
- A7 (R6) Rotinas aparecem como workflows de um passo com link para a rotina.
- A8 (R7) A lista do editor usa uma coluna e não tem largura fixa acima de 375 px.
