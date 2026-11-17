# Fatia 04 — Execução com ferramentas, espera e retomada

**Dono:** back-end (GPT-6 Luna). **Depende de:** 01, 02 (tipos v3), 03. **Branch:** `passo-2-04-execucao`.

## Objetivo
Ligar o executor (`execute-run.ts`) aos eventos de ferramenta e aos estados de espera, e o servidor ao
gateway (relé `mcp.call`, rotas, eventos, worker de expiração).

## Requisitos (motor)
- **R1** `tool_call`/`tool_result` do cérebro viram passos (`seq` sequencial, input/output truncados a
  4.000), anexados ao transcript e publicados como `run.step` (em memória, com `StepDTO` §7).
- **R2** No fim do turno (`done`): se a execução tem aprovação ou pergunta `pending` criada nela, a
  transição é `running → waiting_approval` (ou `waiting_input`; aprovação tem precedência se houver as
  duas) em vez de `done`; o texto do agente, se houver, é postado como mensagem normal na mesma transação;
  publica `run.updated`.
- **R3** Retomada: execução vinda de `waiting_*` roda com `resumeSessionId = brain_session_id` da própria
  execução e `prompt` = o resultado gravado pela decisão/resposta (contratos §3), sem reconstruir contexto
  do canal; `context.data.resumedFrom = 'approval'|'input'`.
- **R4** `BrainTurn` ganha `toolToken` (aleatório, 32 bytes base64url) por turno, guardado em memória no
  processo do turno junto do `TurnCtx`.

## Requisitos (servidor)
- **R5** Hub v3: aceita `protocolVersion = 3` (recusa 2); relé `mcp.call` → valida que o `turnId` é um
  turno em andamento naquele socket e que o `toolToken` confere (senão `mcp.result ok:false
  error.code='forbidden'`); chama `gateway.listTools/permission/call` com o `TurnCtx` do turno; responde
  `mcp.result`. Erros do gateway viram `ok:false` com mensagem, nunca derrubam o socket.
- **R6** Rotas do contratos §7 (decisão, resposta) e o `GET …/messages` com `steps`, `approvals`,
  `questions`; autorização como no passo 1; erros 403/404/409.
- **R7** Eventos `approval.updated` e `question.updated` via NOTIFY (referência) + hidratação, e
  `run.step` em memória, com a mesma fila por canal do passo 1.
- **R8** Worker: `gateway.expirePending()` a cada minuto (sem sobreposição, como `recoverStaleRuns`).
- **R9** Seed: o agente `@yardie` ganha instruções mencionando que pode criar/editar arquivos na pasta dele e
  usar `ask_user` quando faltar informação que só a pessoa tem.

## Critérios de aceite
- **A1** Cérebro falso que emite `tool_call`/`tool_result` e `done`: passos gravados na ordem e `run.step`
  publicados.
- **A2** Cérebro falso cujo turno chama `gateway.permission` com ação `ask` e depois `done`: execução vai a
  `waiting_approval`, mensagem do agente postada, nenhuma mensagem de `done`.
- **A3** Decidir a aprovação retoma: novo turno com o prompt de aprovado e `resumeSessionId` da própria
  execução; no novo turno a mesma ação é `allow`.
- **A4** `ask_user` → `waiting_input`; responder retoma com a resposta no prompt.
- **A5** Hub: `mcp.call` com token errado ou de turno de outro socket → `forbidden`; válido → resposta do gateway.
- **A6** Rotas: decisão por não autorizado → 403; já decidida → 409; GET devolve steps/approvals/questions.
- **A7** Fim a fim sem rede (como o A11 do passo 1): `@yardie` com runner falso que pede permissão para
  `git push origin x` → navegador falso recebe `approval.updated` pending; POST da decisão → execução
  retoma e termina `done`.

## Verificação do orquestrador (manual)
- **M1** Com o Claude real: criar arquivo na pasta do agente com passos visíveis; um comando sensível vira
  cartão; aprovar retoma.

## Verificação
`bun run typecheck`, `bun run lint`, `bun run test`, `bun run build`.
