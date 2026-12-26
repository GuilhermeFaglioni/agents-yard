# Fatia 02 — Roteamento, chefe, repasse e anti-loop (motor)

**Dono:** back-end (GPT-6 Luna). **Depende de:** 01. **Branch:** `passo-3-02-motor`.

## Requisitos

- **R1** `postMessage` aplica contratos §2 para mensagem de pessoa (menção → `mention`; sem menção +
  opção → chefe/bot, `chief`). Agentes com `deleted_at` são ignorados.
- **R2** Ao concluir execução com mensagem final, aplica §2 para mensagem de agente na mesma transação
  (`handoff`, anti-loop por hop e por cadeia, mensagem `system` única ao barrar por hop, prioridade 1).
  Grava `root_message_id`. Publica `message.created`/`run.updated` após o commit (padrão existente).

> **Atualização (2026-12-21, passo 12 · 20–25, conversas entre agentes):** O teto de cadeia agora é `CONVERSATION_MAX_HOPS = 10` (era 4). O bloqueio "agente que já participou da cadeia" foi removido: um agente pode ser delegado de novo na mesma cadeia; só se recusa duplicata para a mesma mensagem-gatilho. Conversas de vários turnos entre agentes usam `start_conversation` com orquestrador no servidor (turnos em `agent_runs.reason = 'conversation'`, `hop` 0, teto por `max_rounds`), `conversation_control`, camada de inferência opcional (`INFERENCE_PROVIDER` etc.), cartão no canal e encerramento pela UI. Ver `docs/specs/passo-12/20-conversas-entre-agentes.md` a `25-conversas-ui.md`.

- **R3** Prompt (§3): elenco e regra do papel no prompt do turno; system prompt estável inalterado.
- **R4** `stay_silent` (§4) no gateway, passo `silent`, conclusão `done` sem mensagem e sem `empty_reply`.
- **R5** Concorrência: duas execuções terminando ao mesmo tempo mencionando o mesmo agente na mesma
  cadeia → no máximo uma execução nova (trave a raiz da cadeia, ex.: `FOR UPDATE` na mensagem raiz).

## Critérios de aceite

- **A1** Pessoa sem menção, opção desligada → 0 execuções; ligada sem chefe → 1 do bot (`chief`), mesmo
  sem o bot ser membro; ligada com chefe membro → 1 do chefe; chefe que deixou de ser membro → bot.
- **A2** Pessoa com `@a @b` → 2 execuções `mention`; menção a agente não membro ou apagado → nada.
- **A3** Resposta do chefe com `@revisor` → execução `handoff` do revisor, gatilho = mensagem do chefe,
  `root_message_id` = mensagem da pessoa.
- **A4** Agente mencionando a si mesmo → nada. Ciclo a↔b para pela regra de cadeia; com cadeia longa de
  agentes distintos, hop 4 bloqueia e posta uma única mensagem `system`.
- **A5** `stay_silent` sem texto → `done`, sem mensagem, sem `empty_reply`; com texto → posta.
- **A6** Prompt do turno contém elenco (sem o próprio) e a regra do papel; system prompt igual entre turnos.
- **A7** R5 com duas transações concorrentes (PGlite ou Postgres de teste).

## Verificação

`bun run typecheck && bun run lint && bun run test`.
