# Passo 12 · 20 — Orçamento que bloqueia (GUI-45)

Issue: GUI-45. Base: passo 12 · 14 (`14-custo-e-orcamento.md`), que criou o orçamento mensal por agente e o painel
de Custos, mas só avisa. Esta fatia faz o motor parar antes de gastar, como a arquitetura promete
("orçamento reservado antes, uso real depois").

## Conceitos

- **Chamada de modelo**: um turno do cérebro (`brainFor(agent).run(turn)` em `execute-run.ts`). É a unidade que o
  motor controla; os eventos `usage` chegam durante o turno.
- **Reserva**: valor em USD gravado em `budget_reservations` antes do turno, por run. Conta como gasto enquanto o
  turno roda, para que turnos em paralelo do mesmo agente não estourem juntos.
- **Acerto**: no commit do turno (sucesso ou falha) a reserva é apagada na mesma transação que grava o uso real em
  `usage_records`. Reservas com mais de 1 hora não contam (turno morto sem acerto).
- **Valor da reserva**: média do custo por run do agente no mês (até 20 runs), ou US$ 0,50 sem histórico.
- **Limites**: mensal do agente (`agents.monthly_budget_usd`, já existe), por execução (`agents.run_budget_usd`,
  soma do uso de todos os turnos da run) e mensal da org (`organizations.monthly_budget_usd`). O mês segue o fuso
  da org, como no painel.
- **Modo ao estourar** (`agents.budget_mode`): `warn` (só avisar, padrão, igual a hoje), `pause` (pausar e escalar)
  ou `switch_model` (trocar para `agents.budget_fallback_model`). A pergunta "qual o padrão ao estourar" segue aberta
  no roadmap; o padrão continua `warn` para não mudar o comportamento de ninguém sem escolha do dono.
- **Pausa**: `agents.budget_paused_at`. Vale até alguém retomar ou até o mês da org virar.

## Requisitos

- R1. Antes de cada turno, o motor grava a reserva da run e checa os três limites somando gasto do mês, reservas
  ativas de outras runs e a reserva nova (para o limite por execução: uso já gravado da run mais a reserva).
- R2. Modo `pause`: se algum limite estoura antes do turno, ou o agente já está pausado, o cérebro não é chamado; a
  run falha com `budget_exceeded` (não reexecutável), o agente fica pausado e o motor publica `agent.updated` e
  `agent.budget_paused` (com `scope`: `agent` | `run` | `org`).
- R3. Modo `pause`, estouro no meio do turno: a cada evento `usage`, o motor soma o custo do turno ao gasto anterior;
  se passar de um limite, aborta o turno, grava o uso já recebido, pausa o agente e publica os mesmos eventos.
- R4. Modo `switch_model`: com limite estourado antes do turno, o turno sai com `budget_fallback_model` no lugar de
  `agents.model`; o uso é gravado com o modelo informado pelo cérebro. O modo exige modelo de reserva.
- R5. Modo `warn`: o turno roda como hoje; só o painel avisa.
- R6. Acerto: a reserva some no commit do turno, com sucesso, falha ou aborto.
- R7. Push: `agent.budget_paused` vira notificação push para o dono da org e o dono do agente que aceitam avisos
  de bloqueio (`notify_blocked`).
- R8. API: `PATCH /agents/:id/budget` aceita `mode`, `fallbackModel` e `runBudgetUsd`;
  `POST /agents/:id/budget/resume` tira a pausa (quem gerencia o agente); `PATCH /orgs/:id/budget` define o
  orçamento mensal da org (só owner). O relatório de custos devolve modo, pausa e o orçamento da org.
- R9. Web: em Custos, cada agente mostra o modo e, quando pausado, o selo "Pausado" com "Retomar"; o formulário de
  orçamento ganha modo, modelo de reserva e limite por execução; o topo mostra o orçamento da org.

## Critérios de aceite

- A1. Modo `pause` com orçamento estourado: nenhuma chamada nova ao cérebro, run `failed` com `budget_exceeded`,
  agente pausado, eventos `agent.updated` e `agent.budget_paused` publicados.
- A2. Modo `pause`, estouro no meio da run: o turno é abortado depois do evento `usage` que estoura, o uso recebido
  é gravado e o agente fica pausado.
- A3. Modo `switch_model` estourado: o turno seguinte recebe `budget_fallback_model` e o custo é gravado.
- A4. Modo `warn` estourado: o turno roda com o modelo do agente, sem pausa.
- A5. Reserva gravada antes do turno e apagada no acerto (sucesso e falha); reservas ativas de outra run contam.
- A6. Limite por execução e limite da org disparam o modo do agente.
- A7. Agente pausado volta a rodar depois de `resume`; a pausa de um mês anterior não vale.
- A8. Push enviado ao pausar, respeitando `notify_blocked`.
- A9. API valida modo, modelo de reserva (obrigatório em `switch_model`) e limites; resume e orçamento da org
  respeitam permissões.
- A10. Web mostra modo, selo de pausa com "Retomar" e orçamento da org.

## Fora desta fatia

- Orçamento por execução de workflow: workflows ainda não existem (GUI-49+). O limite por execução de run é o
  gancho; quando o workflow existir, a soma das runs dele usa a mesma checagem.
- Cérebros de assinatura sem custo no fluxo: limitar por tempo de turno fica para depois (hoje o CLI informa
  `costUsd`).

## Notas de implementação (R1–R8)

- `budget_exceeded` não entra no protocolo do runner (o runner nunca o emite): o motor usa
  `RunFailureCode = BrainErrorCode | 'budget_exceeded'` (`packages/engine/src/types.ts`).
- Eventos `usage` são incrementais (cada um vira uma linha em `usage_records`); no modo `pause` o motor soma o
  `costUsd` do turno ao gasto lido antes do turno (uso do mês + reservas ativas de outras runs).
- Agente já pausado no mês: a run falha com `budget_exceeded` sem nova pausa e sem novos eventos. Pausa de mês
  anterior é limpa no próximo turno (publica `agent.updated`).
- Push: o texto sai do service worker por tipo; enquanto não houver tipo próprio, a pausa vai como `blocked`, com
  `title` "@handle estourou o orçamento e foi pausado." / "@handle went over budget and was paused." e destino
  `/costs`. Uma vez por pausa (chave `budget:<agente>:<budget_paused_at>`).
- API: `PATCH /agents/:id/budget` segue exigindo `monthlyBudgetUsd`; `mode`, `fallbackModel` e `runBudgetUsd`
  omitidos mantêm o valor gravado. Erros de valor respondem `invalid_budget`. `POST …/budget/resume` responde 204.
