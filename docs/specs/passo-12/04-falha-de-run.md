# Passo 12 · Fatia 4 — "Tentar de novo" e "Ver log" da falha de run

## Objetivo

O cartão de falha de run do canal (wireframe 05, item 6: "A execução foi interrompida", com
"↻ Tentar de novo" e "Ver log") hoje só mostra o motivo. A fatia põe os dois botões para
funcionar em runs de canal que falharam.

## Decisões

### Como "Tentar de novo" reexecuta

- Reexecuta a **mesma run** (mesmo `agent_runs.id`), com a mesma `trigger_message_id` e o mesmo agente.
  Não cria run nova: o índice único `agent_runs_trigger_message_agent_unique` (mensagem + agente, sem
  tarefa) impede uma segunda run para a mesma mensagem.
- Mudança mínima: o mesmo caminho que `execute-run.ts` já usa para retentar (CAS `failed` → `queued`,
  `turn_seq + 1`, `enqueue('agent_run.execute', jobKey 'run:<id>:<turnSeq>')`). Limpa `error_code`,
  `error_message` e `finished_at`, zera `attempts` (o cartão é uma nova rodada manual) e mantém o
  `transcript`.
- Escopo: só runs com `task_id` nulo e `parent_run_id` nulo. Runs de tarefa (`reason` task/verify) e
  filhas de delegação têm estado acoplado à árvore da tarefa e ao pai: ficam para depois (ver lacunas).
- Quem pode: membro do canal da run (`requireChannel`).

### De onde vem "Ver log"

Dados que já existem e são persistidos:

- `agent_runs.error_code` e `agent_runs.error_message` (a mensagem de falha).
- `agent_run_steps` com `kind = 'error'` (`data`: `{ code, message, retryable }`), um por tentativa falha.

Não há log de ferramentas de run falha exposto: os passos visíveis (`VISIBLE_STEP_KINDS`) não incluem
`error`. Então "Ver log" mostra só o que existe: código, mensagem e os passos de erro. Um endpoint de
log completo (transcrição, todos os passos) fica como lacuna.

## Requisitos

- R1 (engine): `retryRun(runId)` reenfileira uma run `failed` de canal, sem tarefa e sem pai. Devolve
  `{ ok: true }` ou `{ ok: false, code }` com `not_found`, `not_failed` ou `task_run`.
- R2 (servidor): `POST /api/orgs/:orgId/runs/:runId/retry` reenfileira a run. 200 com `{ run: { id, status } }`;
  409 com `run_not_failed` ou `task_run`; 404 `not_found` se a run não existe; 403 `not_member` se o usuário não é membro do canal (convenção de `requireChannel`).
- R3 (servidor): `GET /api/orgs/:orgId/runs/:runId/log` devolve `{ errorCode, errorMessage, steps }`,
  onde `steps` são os passos `error` da run (`seq`, `code`, `message`, `retryable`). Só membros do canal (403 `not_member` para os demais, como em `requireChannel`).
  Sem falha, `errorCode` e `errorMessage` vêm `null` e `steps` vazio.
- R4 (web): o cartão de run falha mostra "Tentar de novo" (dispara R2) e "Ver log" (abre R3 e mostra o texto
  em bloco de código). Enquanto a reexecução vai, o botão fica desabilitado. Run sem falha não mostra
  nenhum dos dois.

## Critérios de aceite

- A1 (R1, engine): `retryRun` numa run `failed` põe a mesma run em `queued`, incrementa `turn_seq`,
  limpa `error_code`/`error_message`, e enfileira `agent_run.execute` com a chave `run:<id>:<turnSeq>`.
- A2 (R1, engine): `retryRun` numa run `done` devolve `not_failed`; numa run com `task_id` devolve `task_run`; sem alterar a linha.
- A3 (R1, engine): depois do retry, `executeRun` conclui a mesma run (`done`), com a mesma mensagem de origem e sem criar run nova.
- A4 (R2, servidor): `POST .../retry` de um membro do canal numa run falha responde 200 e a run fica `queued`; numa run `done` responde 409 `run_not_failed`.
- A5 (R3, servidor): `GET .../log` de run falha devolve `errorCode`, `errorMessage` e os passos `error`; de um membro da org que não é do canal responde 403 `not_member`.
- A6 (R4, web): run falha mostra "Tentar de novo"; clicar chama o callback com o id da run.
- A7 (R4, web): "Ver log" chama o carregamento do log e mostra o `errorMessage` retornado.
- A8 (R4, web): run sem falha (`done`) não mostra "Tentar de novo" nem "Ver log".

## Seams

- Engine: `packages/engine/src/execute-run.ts` (função `retryRun` junto de `cancelRun`) e exposição em
  `packages/engine/src/index.ts`. Testes em `packages/engine/src/execute-run.test.ts`.
- Servidor: `apps/server/src/app.ts` (duas rotas, perto das rotas de canal) e `app.test.ts`.
- Web: `apps/web/src/chat/api.ts` (`retryRun`, `runLog` em `ChatApi`), `apps/web/src/components/MessageList.tsx`
  (botões no cartão de falha, props `onRetryRun` e `onLoadRunLog`), `apps/web/src/pages/ChannelPage.tsx`
  (liga as props), e o teste em `apps/web/src/pages/passo12.runFailure.test.tsx`.

## Lacunas (fora desta fatia)

- Runs de tarefa (`reason` task/verify) e runs filhas de delegação: reexecução exige reconciliar a árvore
  da tarefa e o pai em `waiting_agents`. Hoje devolvem `task_run` e o botão não aparece para elas.
- Log completo: transcrição, passos de ferramenta e de modelo de runs falhas não são expostos. "Ver log"
  mostra só `error_message` e os passos `error`.
- Anti-URL e falhas reais de sandbox não são validadas aqui (dependem de execução real).

## Ordem de trabalho (TDD)

Para cada critério: commit `test:` com o teste em vermelho, depois `feat:` mínimo que o torna verde.
