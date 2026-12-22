# Passo 12 · Fatia 14 — Painel de custo e orçamento por agente (GUI-30)

## Objetivo

Mostrar quanto cada agente gasta: por agente, por time e por dia, num período escolhido; orçamento
mensal restante, projeção do mês e alertas antes de estourar. Gráficos acessíveis (sem depender só de
cor). Cada pessoa vê só o custo dos próprios agentes; o owner da org vê tudo.

## Constatação (o que existe hoje)

- A issue diz que o "Model Gateway já reserva orçamento antes". **Nesta base não existe reserva nem
  orçamento.** `packages/engine/src/gateway/` é o gateway de ferramentas (aprovações, políticas), não
  de modelo.
- O uso já é registrado: o cérebro emite eventos `usage` (`source` `plan|api`, `model`, quatro contagens
  de tokens, `costUsd`, `partial`), validados em `apps/server/src/machines/hub.ts`, e
  `execute-run.ts` (`insertUsage`) grava uma linha por evento em `usage_records` (`org_id`, `agent_id`,
  `run_id`, `cost_usd numeric`, `created_at timestamptz`), na mesma transação que fecha o turno.
- **Fonte única do painel: `usage_records`.** Nenhuma tabela de custo paralela. A moeda é USD (é o que
  o cérebro informa); não há conversão de câmbio.
- `source = 'plan'` é uso dentro de uma assinatura: o `costUsd` é o valor que o CLI informa (estimado).
  O painel soma tudo e mostra à parte quanto foi `api` (cobrado por uso).

## Decisões de produto

- **Orçamento mensal por agente**, opcional: `agents.monthly_budget_usd` (`numeric`, `null` = sem
  orçamento; > 0 e ≤ 1.000.000). Mês = mês civil no fuso da org (`organizations.timezone`).
  Não há orçamento por org nem por time: o painel mostra a soma dos orçamentos dos agentes visíveis.
- **Limiar de alerta por agente**: `agents.budget_alert_percent` (inteiro 1–100, padrão 80).
- **Quem edita**: quem gerencia o agente (`canManageAgent`: owner da org ou dono do agente). Como a
  visibilidade do custo é a mesma regra (abaixo), quem vê o orçamento de um agente pode editá-lo.
- **Sem bloqueio**: o orçamento não impede runs (não há reserva no caminho do modelo). Bloquear ao
  estourar fica fora (ver Fora de escopo).
- **Projeção do mês (fórmula)**: `projeção = gasto_do_mês_até_hoje ÷ dia_do_mês × dias_no_mês`, com
  `dia_do_mês` = dia de hoje no fuso da org (o dia de hoje conta inteiro; no dia 1, projeção = gasto × dias
  do mês). Linear, sem sazonalidade.
- **Estado do orçamento** (por agente com orçamento `B`, limiar `t`, gasto do mês `g`, projeção `p`),
  na ordem:
  1. `over`: `g ≥ B` (estourou);
  2. `warning`: `g ≥ t% × B` (passou do limiar);
  3. `projected`: `p ≥ B` (a projeção estoura antes do fim do mês);
  4. `ok`: nenhum dos anteriores.
     Sem orçamento: `none`. Alerta = `over`, `warning` ou `projected`.
- **Alerta só na interface** (sem evento novo nem realtime): aviso no topo da página de custos com uma
  linha por agente em alerta, e contador âmbar no item "Custos" da lateral. A página e o contador
  recarregam a cada 60 s e ao voltar o foco para a janela. Motivo: o uso entra no fim de cada turno; um
  minuto de atraso não muda a decisão e evita mais um evento nos canais de realtime.
- **Visibilidade**: membro comum vê só o uso de agentes com `owner_member_id` igual ao dele (agentes
  apagados também, pelo histórico). Owner vê tudo, inclusive uso sem agente (`agent_id` nulo, "Sem
  agente"). Times: só aparecem times com pelo menos um agente visível, e o total do time soma só os
  agentes visíveis. Um agente em dois times conta nos dois (a soma dos times pode passar do total);
  uso de agente sem time vai na linha "Sem time".
- **Períodos**: `month` (mês atual até hoje, padrão), `last_month`, `7d` e `30d` (terminando hoje),
  calculados no servidor no fuso da org; ou `from`/`to` explícitos (`AAAA-MM-DD`, inclusivos, máximo
  366 dias). O orçamento e a projeção sempre usam o mês atual, qualquer que seja o período.
- **Web**: rota nova `/costs` ("Custos") e item na seção Trabalho da lateral. Seletor de período
  (controle segmentado). Resumo em números; gráfico de gasto por dia em barras CSS com rótulos de texto
  e alternativa em tabela ("Mostrar como tabela"); barras horizontais por agente e por time com o valor
  e a porcentagem escritos; tabela de orçamento com medidor (marca do limiar), etiqueta de estado com
  ícone e texto, e botão "Orçamento" que abre um diálogo de edição. Nada depende só de cor: estado tem
  ícone + rótulo, barras têm o valor ao lado, a parte projetada do medidor é tracejada.

## Fora de escopo

- Bloquear ou pausar o agente ao estourar o orçamento; reserva de orçamento antes da chamada ao modelo.
- Orçamento por org ou por time; outros períodos de orçamento (semanal, anual).
- Custo por modelo, por canal ou por tarefa; exportar CSV.
- Período com datas livres na web (a API aceita `from`/`to`; a interface oferece só os 4 períodos).
- Evento realtime de alerta, notificação por e-mail/push.
- Conversão de moeda.

## Requisitos

- R1 (dados): migração `0045_agent_budget` adiciona `agents.monthly_budget_usd numeric` (nulo, CHECK
  `> 0 and <= 1000000`) e `agents.budget_alert_percent integer not null default 80` (CHECK 1–100).
  Journal à mão, sem snapshot.
- R2 (engine): `loadCostReport(db, { orgId, viewer, period?, from?, to?, now? })` agrega `usage_records`
  no fuso da org e devolve `CostReport` (contrato abaixo): totais, por agente, por time, por dia (todos
  os dias do intervalo, com zero), e o bloco de orçamento do mês. Respeita a visibilidade (decisões).
  Intervalo inválido → `TeamError(400, 'invalid_range')`.
- R3 (engine): `projectMonthlySpend(spent, dayOfMonth, daysInMonth)` e `budgetStatus(...)` implementam
  a fórmula e a ordem de estados acima.
- R4 (engine): `setAgentBudget(db, orgId, agentId, { monthlyBudgetUsd, alertPercent? })` grava o
  orçamento (`null` remove) e devolve o `AgentBudgetSettings`. Valor fora dos limites →
  `TeamError(400, 'invalid_budget')`; agente inexistente, apagado ou de outra org → 404.
- R5 (servidor): `GET /api/orgs/:orgId/costs?period=&from=&to=` (membro da org) devolve o `CostReport`
  do usuário. 400 `invalid_range`; 403 `not_member`.
- R6 (servidor): `PATCH /api/orgs/:orgId/agents/:agentId/budget` com `{ monthlyBudgetUsd, alertPercent? }`
  só para quem gerencia o agente (403 `not_agent_owner`), 400 `invalid_body`/`invalid_budget`, 200
  `{ budget }`.
- R7 (web): página `/costs` com seletor de período, resumo, gráfico por dia com tabela alternativa,
  barras por agente e por time, tabela de orçamento com estado e edição; moeda e números formatados
  pelo idioma da interface; estados de carregando, erro (com "Tentar de novo") e vazio.
- R8 (web): aviso de alerta no topo da página e contador âmbar no item "Custos" da lateral, com o
  número de agentes em alerta.
- R9 (web): textos em `i18n/passo12costs.ts` (PT-BR e EN-US), CSS só com tokens `--ay-*`, movimento
  reduzido respeitado, tudo operável por teclado e com nomes acessíveis.

## Contrato

```ts
type CostTotals = {
  costUsd: number;
  apiCostUsd: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  runs: number; // runs distintas com uso
};
type CostReport = {
  currency: 'USD';
  timezone: string;
  period: 'month' | 'last_month' | '7d' | '30d' | 'custom';
  from: string;
  to: string; // AAAA-MM-DD, inclusivos
  scope: 'all' | 'own'; // owner | membro comum
  totals: CostTotals;
  byAgent: Array<
    CostTotals & {
      agentId: string | null;
      name: string | null;
      handle: string | null;
      deleted: boolean;
    }
  >; // custo desc
  byTeam: Array<CostTotals & { teamId: string | null; name: string | null }>; // custo desc; null = Sem time
  byDay: Array<{ day: string; costUsd: number }>; // um por dia, em ordem
  budget: {
    month: string;
    dayOfMonth: number;
    daysInMonth: number;
    totals: {
      budgetUsd: number;
      spentUsd: number;
      projectedUsd: number;
      remainingUsd: number;
    };
    agents: Array<{
      agentId: string;
      name: string;
      handle: string;
      monthlyBudgetUsd: number | null;
      alertPercent: number;
      spentUsd: number;
      projectedUsd: number;
      remainingUsd: number | null;
      usedPercent: number | null;
      status: 'none' | 'ok' | 'projected' | 'warning' | 'over';
    }>;
  };
  alerts: number; // agentes com status over, warning ou projected
};
```
Valores em dólar arredondados a 6 casas. `budget.totals` soma só os agentes com orçamento
(`remainingUsd` pode ser negativo). `usedPercent = gasto ÷ orçamento × 100` (1 casa).

## Casos de borda

- Sem uso no período: totais zero, `byAgent`/`byTeam` vazios, `byDay` com zeros.
- Uso de agente apagado: aparece em `byAgent` com `deleted: true`, fora do bloco de orçamento.
- `from > to`, data malformada, mais de 366 dias ou `period` desconhecido → 400.
- Fuso da org: um uso às 01:00 UTC do dia 2 conta no dia 1 em `America/Sao_Paulo`.

## Critérios de aceite

- A1 (R2): uso gravado pelo caminho real (`executeRun` com cérebro falso emitindo eventos `usage`) em
  dois agentes: `totals` e `byAgent` batem com a soma dos eventos (custo, custo de API, tokens, runs).
- A2 (R2): com usos em dias diferentes, `byDay` tem um item por dia do intervalo (zeros incluídos) no
  fuso da org, o filtro de período exclui o que está fora, e `byTeam` soma por time (agente em dois
  times conta nos dois; sem time vai em "Sem time").
- A3 (R2): membro comum vê só os próprios agentes (escopo `own`, totais e times só com eles, sem o
  uso sem agente); owner vê tudo (escopo `all`).
- A4 (R3): projeção pela fórmula (incluindo dia 1) e estados `none`, `ok`, `projected`, `warning`,
  `over` na ordem definida; o bloco `budget` do relatório usa o mês atual no fuso da org e `alerts`
  conta os agentes em alerta.
- A5 (R4): `setAgentBudget` grava e remove o orçamento e o limiar; rejeita 0, negativo, acima de
  1.000.000, limiar fora de 1–100; agente de outra org → 404.
- A6 (R5): `GET /costs` devolve o relatório; membro comum recebe só o próprio agente e owner recebe
  todos; período inválido → 400 `invalid_range`; não membro → 403.
- A7 (R6): `PATCH .../budget` pelo dono do agente → 200 e o valor aparece no `GET /costs`; membro que
  não é dono → 403 `not_agent_owner`; corpo inválido → 400.
- A8 (R7): formatação de moeda e tokens por idioma (PT-BR e EN-US) e cálculo de largura das barras.
- A9 (R7): a página mostra os números do relatório (total, por agente, por time), o gráfico por dia
  com rótulos e a tabela alternativa; trocar o período refaz a consulta com o período escolhido.
- A10 (R7): "Orçamento" abre o diálogo; salvar chama a API com o valor e o limiar e atualiza a tela;
  campo vazio remove o orçamento.
- A11 (R8): agentes em alerta aparecem no aviso com texto (não só cor) e a lateral mostra o contador.
- A12 (R7): estados vazio e erro ("Tentar de novo" refaz a consulta).

## Seams

- Engine: `packages/engine/src/costs.ts` (exportado em `index.ts`); testes em `costs.test.ts` com
  `createEngineFixture` (PGlite) e cérebro falso.
- Banco: `packages/db/src/schema.ts` e `packages/db/drizzle/0045_agent_budget.sql`.
- Servidor: rotas em `apps/server/src/app.ts`; testes em `apps/server/src/costs.test.ts`.
- Web: `apps/web/src/costs/` (`types.ts`, `model.ts`, `CostsPage.tsx`), `chat/api.ts` (`costs?` e
  `setAgentBudget?` opcionais em `ChatApi`), `router.tsx`, `shell/Sidebar.tsx` (`costAlerts`),
  `pages/AppLayout.tsx`, `i18n/passo12costs.ts`, `costs.css`; testes em
  `apps/web/src/costs/passo12.costs.test.tsx`.
