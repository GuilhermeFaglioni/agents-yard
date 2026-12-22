# Passo 12 · Fatia 6 — Realtime dos objetivos e da interface após reexecução (GUI-29)

## Objetivo

Hoje a aba Objetivos só se atualiza depois da ação da própria pessoa: outro navegador aberto não vê o
objetivo novo, e ninguém vê o progresso que o agente grava com `update_goal`. Depois de "Tentar de
novo", a interface também espera o worker publicar o próximo evento para sair do estado de falha.
Esta fatia cria um evento próprio de objetivos e publica a mudança da run assim que ela é reenfileirada.

## Decisões

- Evento novo `agent.goal.updated` com só ids: `{ orgId, agentId, goalId }`. Mesmo formato de
  `agent.rule.updated`: o navegador recebe `{ type, agentId, goalId }` e revalida a lista de objetivos
  daquele agente. Nenhum texto de objetivo trafega pelo NOTIFY.
- As rotas de objetivo (criar, editar, apagar) passam a publicar `agent.goal.updated` no lugar de
  `agent.updated`. O `agent.updated` recarregava o agente inteiro e não revalidava a lista de objetivos.
- `update_goal` (ferramenta do agente) publica `agent.goal.updated` depois de gravar com sucesso.
  Com erro, nada é publicado.
- `retryRun` publica `run.updated` da run depois que a transação confirma. O servidor já transforma
  `run.updated` em DTO da run para os navegadores do canal, então o cartão de falha some sem esperar o worker.
- O evento de objetivo vai para todos os navegadores da org: quem não gerencia o agente também lê os
  objetivos (a rota GET exige só ser da org).

## Requisitos

- R1 (engine): `EngineEvent` ganha `agent.goal.updated`. `update_goal` com sucesso publica o evento;
  com erro não publica.
- R2 (engine): `retryRun` com sucesso publica `run.updated` (`orgId`, `channelId`, `runId`) depois do commit.
- R3 (servidor): `EventReference` ganha `agent.goal.updated`; o barramento Postgres aceita o tipo; o
  realtime do navegador repassa só ids para toda a org; os eventos do engine chegam ao barramento.
- R4 (servidor): POST, PATCH e DELETE de objetivo publicam `agent.goal.updated` com o id do objetivo.
- R5 (web): `agent.goal.updated` invalida só a consulta `agentGoals` do agente citado; não passa pelo
  cache de time nem pelo canal; ao reconectar, `agentGoals` é revalidada.

## Aceite

- A1 (R1): `update_goal` válido publica `{ type: 'agent.goal.updated', orgId, agentId, goalId }`; inválido não publica.
- A2 (R2): `retryRun` de run de canal falha publica `run.updated` com o id da run.
- A3 (R3): `createPgEventBus` entrega `agent.goal.updated` vindo do NOTIFY.
- A4 (R3): o realtime do navegador envia `{ type: 'agent.goal.updated', agentId, goalId }` a um membro da org.
- A5 (R4): criar, editar e apagar objetivo publicam `agent.goal.updated` com o `goalId`.
- A6 (R5): a aba Objetivos aberta mostra o progresso novo depois do evento, sem ação da pessoa.
- A7 (R5): `isTeamEvent` e o canal ignoram `agent.goal.updated`.

## Fora

- Ligar o cartão de falha a eventos novos: `run.updated` já existe e basta.
- Reexecução de runs de tarefa (GUI-33, PR #4): quando aquele PR entrar, o `run.updated` daqui vale para
  todos os caminhos do `retryRun`.
